import { connectFailureMessage, JOIN_MESSAGES, PAIRING_PROVIDERS } from '@dadeul/room-protocol';
import {
  All,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentUser, Public } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { RateLimiter } from '../mcp/rate-limiter.js';
import { mcpResource } from '../oauth/oauth.config.js';
import { providerDisplayName } from '../oauth/providers.js';
import { AddressLock } from './address-lock.js';
import { extractSignals } from './anomaly.js';
import { connectDocument } from './connect-doc.js';
import {
  ASSISTANT_CHOICES,
  connectDocUrl,
  PAIRING_ADDRESS_LOCK_SECONDS,
  PAIRING_CODES_PER_MINUTE,
  PAIRING_FAILURES_PER_ADDRESS_PER_MINUTE,
  type PairingProvider,
} from './pairing.config.js';
import { CodeInvalid, PairingConflict, PairingService, RefreshInvalid } from './pairing.service.js';

/**
 * One-step AI connection (spec 023): the owner makes a one-time code, the assistant exchanges it
 * with POST only, and refreshes its tokens. Request bodies are never logged (FR-020).
 */
@Controller()
export class PairingController {
  private readonly logger = new Logger('Pairing');
  private readonly issueLimiter: RateLimiter;
  private readonly addressLock: AddressLock;

  constructor(
    @Inject(PairingService) private readonly pairing: PairingService,
    @Inject(CLOCK) clock: Clock,
  ) {
    const now = () => clock.now().getTime();
    this.issueLimiter = new RateLimiter(PAIRING_CODES_PER_MINUTE, now);
    this.addressLock = new AddressLock(
      PAIRING_FAILURES_PER_ADDRESS_PER_MINUTE,
      PAIRING_ADDRESS_LOCK_SECONDS * 1000,
      now,
    );
  }

  /** What the "내 AI 연결" screen needs: choices with server-owned names (FR-001) and addresses. */
  @Get('pair/options')
  options() {
    return {
      assistants: ASSISTANT_CHOICES.map((id) => ({
        id,
        name: providerDisplayName(id),
      })),
      mcp_url: mcpResource(),
      connect_url: connectDocUrl(),
    };
  }

  /** FR-010: signed-in owner only (US3.6). */
  @Post('pair/codes')
  @HttpCode(201)
  async issue(@CurrentUser() auth: AuthUser, @Body() body: unknown) {
    const provider = (body as { provider?: unknown } | null)?.provider;
    if (
      typeof provider !== 'string' ||
      !(PAIRING_PROVIDERS as readonly string[]).includes(provider)
    )
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    const replaceId = (body as { replace_id?: unknown }).replace_id;
    if (
      replaceId !== undefined &&
      (typeof replaceId !== 'string' || !replaceId || replaceId.length > 128)
    )
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    const wait = this.issueLimiter.take(auth.userId);
    if (wait > 0)
      throw new HttpException(
        {
          error: 'rate_limited',
          message: connectFailureMessage('rate_limited'),
          retry_after: wait,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    try {
      const issued = await this.pairing.issue(auth.userId, provider as PairingProvider, replaceId);
      return { ...issued, provider, provider_name: providerDisplayName(provider) };
    } catch (error) {
      if (error instanceof PairingConflict)
        throw new HttpException(
          {
            error: 'other_assistant_connected',
            message: connectFailureMessage(
              'other_assistant_connected',
              providerDisplayName(error.provider),
            ),
            provider_name: providerDisplayName(error.provider),
          },
          HttpStatus.CONFLICT,
        );
      throw error;
    }
  }

  /** FR-011: POST with a JSON or form body only; never GET, never a query string (US2.5). */
  @Public()
  @Post('pair/exchange')
  @HttpCode(200)
  async exchange(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (Object.keys(req.query).length > 0) return this.reject(res, 400, 'invalid_request');
    const address = req.ip ?? 'unknown';
    const wait = this.addressLock.retryAfter(address);
    if (wait > 0) return this.rateLimited(res, wait);
    const body = (req.body ?? {}) as { code?: unknown; client_name?: unknown };
    const clientName = typeof body.client_name === 'string' ? body.client_name : undefined;
    try {
      return await this.pairing.exchange(body.code, clientName);
    } catch (error) {
      if (!(error instanceof CodeInvalid)) throw error;
      this.addressLock.fail(address);
      this.logger.log(JSON.stringify({ event: 'pairing.exchange_failed', reason: error.reason }));
      res.status(400);
      return { error: 'code_invalid', message: connectFailureMessage('code_invalid') };
    }
  }

  /** FR-013: rotate a refresh token sent in the body. */
  @Public()
  @Post('pair/refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (Object.keys(req.query).length > 0) return this.reject(res, 400, 'invalid_request');
    try {
      return await this.pairing.refresh(
        (req.body as { refresh_token?: unknown })?.refresh_token,
        extractSignals(req),
      );
    } catch (error) {
      if (!(error instanceof RefreshInvalid)) throw error;
      this.logger.log(JSON.stringify({ event: 'pairing.refresh_failed', reason: error.reason }));
      if (error.reason === 'anomaly') {
        res.status(403);
        return { error: 'connection_revoked', message: JOIN_MESSAGES.anomaly };
      }
      res.status(400);
      return { error: 'invalid_grant', message: connectFailureMessage('connection_stale') };
    }
  }

  /** US2.5: any other method on the exchange and refresh endpoints. Nothing is consumed. */
  @Public()
  @All(['pair/exchange', 'pair/refresh'])
  notAllowed(@Res() res: Response): void {
    res.setHeader('Allow', 'POST');
    res.status(405).json({
      error: 'method_not_allowed',
      message: connectFailureMessage('unsupported_assistant'),
    });
  }

  /** FR-017: the install document assistants follow. Public, the same for everyone. */
  @Public()
  @Get('connect.md')
  @Header('Content-Type', 'text/markdown; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=300')
  connectDoc(): string {
    return connectDocument();
  }

  private reject(res: Response, status: number, error: string) {
    res.status(status);
    return { error, message: connectFailureMessage('unknown') };
  }

  private rateLimited(res: Response, wait: number) {
    res.status(429).setHeader('Retry-After', String(wait));
    return { error: 'rate_limited', message: connectFailureMessage('rate_limited') };
  }
}
