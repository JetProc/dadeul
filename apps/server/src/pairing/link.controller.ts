import { LINK_MESSAGES } from '@dadeul/room-protocol';
import {
  All,
  Body,
  Controller,
  Delete,
  Get,
  Head,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CurrentUser, Public } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { RateLimiter } from '../mcp/rate-limiter.js';
import { AddressLock } from './address-lock.js';
import {
  LINK_ADDRESS_LOCK_SECONDS,
  LINK_FAILURES_PER_ADDRESS_PER_MINUTE,
  LINK_ISSUES_PER_MINUTE,
  linkDocument,
} from './link.config.js';
import { ConnectionLinkService, LinkNotFound, LinkRefusal } from './link.service.js';

const DecisionInput = z.strictObject({ approve: z.boolean() });

/**
 * One-time link connection (spec 035). The owner issues a /j/ link while signed in; GET/HEAD on
 * /j/ returns the same fixed description and never consumes anything. The assistant submits the
 * secret with a separate POST, the owner approves in their own signed-in session, and the
 * assistant exchanges the one-time claim key once.
 */
@Controller()
export class LinkController {
  private readonly logger = new Logger('ConnectionLinks');
  private readonly issueLimiter: RateLimiter;
  private readonly addressLock: AddressLock;

  constructor(
    @Inject(ConnectionLinkService) private readonly links: ConnectionLinkService,
    @Inject(CLOCK) clock: Clock,
  ) {
    const now = () => clock.now().getTime();
    this.issueLimiter = new RateLimiter(LINK_ISSUES_PER_MINUTE, now);
    this.addressLock = new AddressLock(
      LINK_FAILURES_PER_ADDRESS_PER_MINUTE,
      LINK_ADDRESS_LOCK_SECONDS * 1000,
      now,
    );
  }

  @Post('pair/links')
  @HttpCode(201)
  async issue(@CurrentUser() auth: AuthUser) {
    const wait = this.issueLimiter.take(auth.userId);
    if (wait > 0)
      throw new HttpException(
        { error: 'rate_limited', message: LINK_MESSAGES.rate_limited, retry_after: wait },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    return this.links.issue(auth.userId);
  }

  @Get('pair/links/current')
  async current(@CurrentUser() auth: AuthUser, @Res() res: Response): Promise<void> {
    res.status(200).json(await this.links.current(auth.userId));
  }

  @Delete('pair/links/current')
  @HttpCode(204)
  async cancel(@CurrentUser() auth: AuthUser): Promise<void> {
    await this.links.cancelForUser(auth.userId, 'cancelled');
  }

  @Post('pair/links/:id/decision')
  @HttpCode(200)
  async decide(
    @CurrentUser() auth: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(DecisionInput)) body: { approve: boolean },
  ) {
    try {
      const view = await this.links.decide(auth.userId, id, body.approve);
      return body.approve ? view : { status: 'rejected' };
    } catch (error) {
      if (error instanceof LinkNotFound) throw new NotFoundException();
      if (error instanceof LinkRefusal)
        throw new HttpException(
          { error: 'link_invalid', message: LINK_MESSAGES.link_invalid },
          HttpStatus.BAD_REQUEST,
        );
      throw error;
    }
  }

  /** Fixed install description for assistants. Public, no personal data, no side effects. */
  @Public()
  @Get('j/:secret')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'no-store, private, max-age=0')
  @Header('Pragma', 'no-cache')
  @Header('Referrer-Policy', 'no-referrer')
  @Header('Content-Security-Policy', "default-src 'none'")
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  describe(): string {
    return linkDocument();
  }

  @Public()
  @Head('j/:secret')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'no-store, private, max-age=0')
  @Header('Pragma', 'no-cache')
  @Header('Referrer-Policy', 'no-referrer')
  @Header('Content-Security-Policy', "default-src 'none'")
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  describeHead(): void {}

  /** The assistant submits the link secret and gets the shared phrase plus a one-time claim key. */
  @Public()
  @Post('pair/links/request')
  @HttpCode(200)
  request(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const body = asObject(req.body);
    return this.submitSecret(
      req,
      res,
      body.secret,
      body.provider,
      typeof body.client_name === 'string' ? body.client_name : undefined,
    );
  }

  /** Alias: POST /j/<secret> also submits the link secret (GET/HEAD stay preview only). */
  @Public()
  @Post('j/:secret')
  @HttpCode(200)
  activate(
    @Param('secret') secret: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const body = asObject(req.body);
    return this.submitSecret(
      req,
      res,
      secret,
      body.provider,
      typeof body.client_name === 'string' ? body.client_name : undefined,
    );
  }

  @Public()
  @Post('pair/links/claim')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  claim(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.exchangeClaim(req, res);
  }

  @Public()
  @Post('pair/links/exchange')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  exchange(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.exchangeClaim(req, res);
  }

  @Public()
  @All(['pair/links/request', 'pair/links/claim', 'pair/links/exchange', 'j/:secret'])
  notAllowed(@Res() res: Response): void {
    res.setHeader('Allow', 'GET, HEAD, POST');
    res.status(405).json({ error: 'method_not_allowed', message: LINK_MESSAGES.link_invalid });
  }

  private async submitSecret(
    req: Request,
    res: Response,
    secret: unknown,
    provider: unknown,
    clientName: string | undefined,
  ) {
    if (Object.keys(req.query).length > 0) return this.reject(res, 400, 'invalid_request');
    const address = req.ip ?? 'unknown';
    const wait = this.addressLock.retryAfter(address);
    if (wait > 0) return this.rateLimited(res, wait);
    if (clientName !== undefined && (clientName.length > 80 || !clientName.trim()))
      return this.reject(res, 400, 'invalid_request');
    try {
      return await this.links.request(secret, provider, clientName);
    } catch (error) {
      if (!(error instanceof LinkRefusal)) throw error;
      this.addressLock.fail(address);
      this.logger.log(
        JSON.stringify({ event: 'connection_link.request_failed', reason: error.reason }),
      );
      res.status(400);
      return { error: 'link_invalid', message: LINK_MESSAGES.link_invalid };
    }
  }

  private async exchangeClaim(req: Request, res: Response) {
    if (Object.keys(req.query).length > 0) return this.reject(res, 400, 'invalid_request');
    const address = req.ip ?? 'unknown';
    const wait = this.addressLock.retryAfter(address);
    if (wait > 0) return this.rateLimited(res, wait);
    const body = asObject(req.body);
    const key = body.claim_key ?? body.key;
    try {
      return await this.links.claim(key);
    } catch (error) {
      if (!(error instanceof LinkRefusal)) throw error;
      if (error.reason === 'approval_pending') {
        res.status(409);
        return { error: 'approval_pending', message: LINK_MESSAGES.approval_pending };
      }
      this.addressLock.fail(address);
      this.logger.log(
        JSON.stringify({ event: 'connection_link.claim_failed', reason: error.reason }),
      );
      res.status(400);
      return { error: 'link_invalid', message: LINK_MESSAGES.link_invalid };
    }
  }

  private reject(res: Response, status: number, error: string) {
    res.status(status);
    return { error, message: LINK_MESSAGES.link_invalid };
  }

  private rateLimited(res: Response, wait: number) {
    res.status(429).setHeader('Retry-After', String(wait));
    return { error: 'rate_limited', message: LINK_MESSAGES.rate_limited };
  }
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
