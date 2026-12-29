import {
  buildJoinMarkdown,
  buildLlmsTxt,
  JOIN_MESSAGES,
  serviceHintFrom,
} from '@dadeul/room-protocol';
import {
  All,
  Body,
  Controller,
  Delete,
  Get,
  Head,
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
import { authCookie, readCookie } from '../auth/cookies.js';
import { sha256 } from '../auth/crypto.js';
import { assertSessionWrite } from '../auth/csrf.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { RateLimiter } from '../mcp/rate-limiter.js';
import { extractSignals } from './anomaly.js';
import { officialJoinOrigin } from './join-secret.js';
import {
  LINK_CLAIM_PER_MINUTE,
  LINK_DECISION_PER_MINUTE,
  LINK_EXCHANGE_PER_MINUTE,
  LINK_ISSUES_PER_MINUTE,
  LINK_SUMMARY_PER_MINUTE,
} from './link.config.js';
import {
  ConnectionLinkService,
  LinkFailure,
  type LinkFailureReason,
  LinkNotFound,
} from './link.service.js';
import { ReadOnlyFailure, ReadonlyService, ReplyNotFound } from './readonly.service.js';
import {
  REPLY_INTENT_COOKIE,
  REPLY_INTENT_TTL_SECONDS,
  ReplyIntentService,
} from './reply-intent.service.js';

const linkIdentifier = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const cancelBody = z.strictObject({ expected_owner_id: linkIdentifier });

interface ErrorBody {
  error: string;
  message?: string;
}

function failureResponse(error: unknown): { status: number; body: ErrorBody } | null {
  if (error instanceof LinkNotFound || error instanceof ReplyNotFound)
    return { status: 404, body: { error: 'not_found' } };
  if (error instanceof LinkFailure) {
    const reason = error.reason;
    if (reason === 'approval_pending')
      return {
        status: 409,
        body: { error: 'approval_pending', message: JOIN_MESSAGES.approval_pending },
      };
    if (reason === 'rate_limited')
      return { status: 429, body: { error: 'rate_limited', message: JOIN_MESSAGES.rate_limited } };
    if (reason === 'code_mismatch')
      return { status: 400, body: { error: 'code_mismatch', message: JOIN_MESSAGES.mismatch } };
    if (reason === 'anomaly')
      return { status: 403, body: { error: 'connection_revoked', message: JOIN_MESSAGES.anomaly } };
    if (reason === 'link_locked')
      return { status: 400, body: { error: 'link_invalid', message: JOIN_MESSAGES.link_invalid } };
    return { status: 400, body: { error: 'link_invalid', message: JOIN_MESSAGES.link_invalid } };
  }
  if (error instanceof ReadOnlyFailure) {
    if (error.reason === 'include_required')
      return {
        status: 400,
        body: { error: 'include_required', message: JOIN_MESSAGES.link_invalid },
      };
    if (error.reason === 'rate_limited' || error.reason === 'reply_prepare_limited')
      return { status: 429, body: { error: error.errorCode, message: JOIN_MESSAGES.rate_limited } };
    if (error.reason === 'code_mismatch')
      return { status: 400, body: { error: 'code_mismatch', message: JOIN_MESSAGES.mismatch } };
    if (error.reason === 'pass_required')
      return {
        status: 403,
        body: { error: 'pass_required', message: JOIN_MESSAGES.summary_key_guide },
      };
    if (error.reason === 'summary_invalid' || error.reason === 'read_only_ended')
      return {
        status: 404,
        body: { error: 'summary_invalid', message: JOIN_MESSAGES.read_only_ended },
      };
    if (error.reason === 'reply_owner_only')
      return {
        status: 403,
        body: { error: 'reply_owner_only', message: JOIN_MESSAGES.reply_owner_only },
      };
    if (error.reason === 'reply_used')
      return { status: 409, body: { error: 'reply_used', message: JOIN_MESSAGES.reply_used } };
    if (error.reason === 'reply_expired')
      return {
        status: 410,
        body: { error: 'reply_expired', message: JOIN_MESSAGES.read_only_ended },
      };
    if (error.reason === 'reply_required' || error.reason === 'reply_invalid')
      return {
        status: error.status || 400,
        body: { error: 'reply_invalid', message: JOIN_MESSAGES.reply_guide },
      };
    if (error.reason === 'anomaly')
      return { status: 403, body: { error: 'connection_revoked', message: JOIN_MESSAGES.anomaly } };
    return { status: 400, body: { error: 'link_invalid', message: JOIN_MESSAGES.link_invalid } };
  }
  return null;
}

function setCommonHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, private, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('X-Frame-Options', 'DENY');
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Reject unknown JSON fields. */
function strictKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(obj).every((key) => allowed.includes(key));
}

/**
 * Link prompt connection (spec 035): public Markdown guide, exchange/claim/summary, owner
 * session approvals, read-only pass, reply confirmation and anomaly enforcement.
 */
@Controller()
export class LinkController {
  private readonly logger = new Logger('ConnectionLinks');
  private readonly issueLimiter: RateLimiter;
  private readonly exchangeLimiter: RateLimiter;
  private readonly claimLimiter: RateLimiter;
  private readonly decisionLimiter: RateLimiter;
  private readonly summaryLimiter: RateLimiter;

  constructor(
    @Inject(ConnectionLinkService) private readonly links: ConnectionLinkService,
    @Inject(ReadonlyService) private readonly readonly: ReadonlyService,
    @Inject(ReplyIntentService) private readonly replyIntents: ReplyIntentService,
    @Inject(CLOCK) clock: Clock,
  ) {
    const now = () => clock.now().getTime();
    this.issueLimiter = new RateLimiter(LINK_ISSUES_PER_MINUTE, now);
    this.exchangeLimiter = new RateLimiter(LINK_EXCHANGE_PER_MINUTE, now);
    this.claimLimiter = new RateLimiter(LINK_CLAIM_PER_MINUTE, now);
    this.decisionLimiter = new RateLimiter(LINK_DECISION_PER_MINUTE, now);
    this.summaryLimiter = new RateLimiter(LINK_SUMMARY_PER_MINUTE, now);
  }

  // ---- public Markdown guide ----

  @Public()
  @Get('llms.txt')
  llms(@Req() req: Request, @Res() res: Response): void {
    if (Object.keys(req.query).length > 0) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Frame-Options', 'DENY');
    res.status(200).send(buildLlmsTxt(officialJoinOrigin()));
  }

  @Public()
  @Get('join')
  async joinPage(@Req() req: Request, @Res() res: Response): Promise<void> {
    setCommonHeaders(res);
    const keys = Object.keys(req.query);
    if (keys.some((key) => key !== 'token' && key !== 'as')) {
      res.status(400).json({ error: 'invalid_request', message: JOIN_MESSAGES.link_invalid });
      return;
    }
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    if (!token) {
      res.status(404).json({ error: 'link_invalid', message: JOIN_MESSAGES.link_invalid });
      return;
    }
    const info = await this.links.inspect(token);
    if (!info) {
      if (String(req.headers.accept ?? '').includes('text/markdown')) {
        res
          .status(404)
          .type('text/markdown; charset=utf-8')
          .send(`# ${JOIN_MESSAGES.link_invalid}\n`);
      } else {
        res.status(404).json({ error: 'link_invalid', message: JOIN_MESSAGES.link_invalid });
      }
      return;
    }
    const hint = serviceHintFrom(req.query.as, req.headers['user-agent']);
    const markdown = buildJoinMarkdown({
      token,
      userCode: info.user_code,
      serviceHint: hint,
      baseUrl: officialJoinOrigin(),
    });
    res.status(200).type('text/markdown; charset=utf-8').send(markdown);
  }

  @Public()
  @Head('join')
  async joinHead(@Req() req: Request, @Res() res: Response): Promise<void> {
    setCommonHeaders(res);
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const info = token ? await this.links.inspect(token) : null;
    res.status(info ? 200 : 404);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.end();
  }

  // ---- full connection (A) public APIs ----

  @Public()
  @Post('join/exchange')
  @HttpCode(200)
  async exchange(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    setCommonHeaders(res);
    if (Object.keys(req.query).length > 0)
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    const body = asObject(req.body) ?? {};
    if (!strictKeys(body, ['token', 'provider']))
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    if (
      typeof body.token !== 'string' ||
      (body.provider !== undefined && typeof body.provider !== 'string')
    )
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    const key = `exchange:${sha256(String(body.token ?? ''))}:${req.ip ?? ''}`;
    const wait = this.exchangeLimiter.take(key);
    if (wait > 0)
      throw new HttpException(
        { error: 'rate_limited', message: JOIN_MESSAGES.rate_limited, retry_after: wait },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    try {
      return await this.links.exchange(body.token, body.provider, extractSignals(req));
    } catch (error) {
      const mapped = failureResponse(error);
      if (!mapped) throw error;
      this.logger.log(
        JSON.stringify({ event: 'connection_link.exchange', reason: mapped.body.error }),
      );
      throw new HttpException(mapped.body, mapped.status);
    }
  }

  @Public()
  @Post(['join/claim', 'pair/links/claim', 'pair/links/exchange'])
  @HttpCode(200)
  async claim(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    setCommonHeaders(res);
    if (Object.keys(req.query).length > 0)
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    const body = asObject(req.body) ?? {};
    if (!strictKeys(body, ['claim_key']) || typeof body.claim_key !== 'string')
      throw new HttpException(
        { error: 'link_invalid', message: JOIN_MESSAGES.link_invalid },
        HttpStatus.BAD_REQUEST,
      );
    const key = `claim:${sha256(body.claim_key)}:${req.ip ?? ''}`;
    const wait = this.claimLimiter.take(key);
    if (wait > 0)
      throw new HttpException(
        { error: 'rate_limited', message: JOIN_MESSAGES.rate_limited, retry_after: wait },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    try {
      return await this.links.claim(body.claim_key, extractSignals(req));
    } catch (error) {
      const mapped = failureResponse(error);
      if (!mapped) throw error;
      this.logger.log(
        JSON.stringify({ event: 'connection_link.claim', reason: mapped.body.error }),
      );
      throw new HttpException(mapped.body, mapped.status);
    }
  }

  // ---- summary (B) ----

  @Public()
  @Get('join/summary')
  async summary(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    setCommonHeaders(res);
    const keys = Object.keys(req.query);
    if (keys.some((key) => key !== 'pass' && key !== 'token'))
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    if (req.query.pass !== undefined && req.query.token !== undefined)
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    if (typeof req.query.pass !== 'string' || !req.query.pass) {
      // Original link token never yields a summary, before or after approval.
      return this.summaryFailure(res, {
        status: 403,
        body: { error: 'pass_required', message: JOIN_MESSAGES.summary_key_guide },
      });
    }
    const pass = req.query.pass;
    const wait = this.summaryLimiter.take(`summary:${sha256(pass)}`);
    if (wait > 0) {
      res.setHeader('Retry-After', String(wait));
      throw new HttpException(
        { error: 'rate_limited', message: JOIN_MESSAGES.rate_limited, retry_after: wait },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    try {
      return await this.readonly.summary(pass, extractSignals(req));
    } catch (error) {
      const mapped = failureResponse(error);
      if (!mapped) throw error;
      return this.summaryFailure(res, mapped);
    }
  }

  private summaryFailure(res: Response, mapped: { status: number; body: ErrorBody }) {
    res.status(mapped.status).json(mapped.body);
    return undefined;
  }

  /** Public signed-out reply intent: stores the reference server-side behind an opaque cookie. */
  @Public()
  @Post('auth/reply-intent')
  @HttpCode(204)
  rememberReplyIntent(
    @Req() req: Request,
    @Body() rawBody: unknown,
    @Res({ passthrough: true }) res: Response,
  ): void {
    setCommonHeaders(res);
    if (Object.keys(req.query).length > 0)
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    const body = asObject(rawBody) ?? {};
    if (!strictKeys(body, ['reply_ref']) || typeof body.reply_ref !== 'string')
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    const id = this.replyIntents.create(body.reply_ref);
    if (!id) throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    res.setHeader('Set-Cookie', authCookie(REPLY_INTENT_COOKIE, id, REPLY_INTENT_TTL_SECONDS));
  }

  // ---- owner session endpoints ----

  @Post('pair/links')
  @HttpCode(201)
  async issue(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Body() rawBody: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    setCommonHeaders(res);
    assertSessionWrite(req, auth);
    this.checkSimpleQuery(req);
    const body = asObject(rawBody) ?? {};
    if (
      !strictKeys(body, ['room_id']) ||
      (body.room_id !== undefined &&
        body.room_id !== null &&
        (typeof body.room_id !== 'string' || !body.room_id.trim()))
    )
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    const roomId = typeof body.room_id === 'string' ? body.room_id : null;
    const wait = this.issueLimiter.take(auth.userId);
    if (wait > 0)
      throw new HttpException(
        { error: 'rate_limited', message: JOIN_MESSAGES.rate_limited, retry_after: wait },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    try {
      return await this.links.issue(auth.userId, roomId, extractSignals(req));
    } catch (error) {
      if (error instanceof LinkNotFound) throw new NotFoundException();
      const mapped = failureResponse(error);
      if (mapped) throw new HttpException(mapped.body, mapped.status);
      throw error;
    }
  }

  @Get('pair/links/current')
  @HttpCode(200)
  async current(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    setCommonHeaders(res);
    this.checkSimpleQuery(req);
    res.status(200).json((await this.links.current(auth.userId)) ?? null);
  }

  // Both direct and proxy-retired legacy requests must fail closed (060 US4).
  @Delete(['pair/links/current', 'pair/links/current/retired'])
  @HttpCode(410)
  retiredCancel(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    setCommonHeaders(res);
    assertSessionWrite(req, auth);
    return {
      error: 'client_update_required',
      message: '링크를 취소하지 못했어요. 새로고침한 뒤 다시 시도해 주세요.',
    };
  }

  @Post('pair/links/:id/cancel')
  @HttpCode(204)
  async cancel(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Param('id') id: string,
    @Body() rawBody: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    setCommonHeaders(res);
    assertSessionWrite(req, auth);
    this.checkSimpleQuery(req);
    const body = cancelBody.safeParse(rawBody);
    if (!req.is('application/json') || !linkIdentifier.safeParse(id).success || !body.success)
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    if (body.data.expected_owner_id !== auth.userId || !(await this.links.cancel(auth.userId, id)))
      throw new NotFoundException({ error: 'not_found' });
  }

  @Post('pair/links/:id/decision')
  @HttpCode(200)
  async decide(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Param('id') id: string,
    @Body() rawBody: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    setCommonHeaders(res);
    assertSessionWrite(req, auth);
    this.checkSimpleQuery(req);
    const body = asObject(rawBody) ?? {};
    if (!strictKeys(body, ['approve', 'user_code']) || typeof body.approve !== 'boolean')
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    if (body.user_code !== undefined && typeof body.user_code !== 'string')
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    const wait = this.decisionLimiter.take(`decide:${auth.userId}`);
    if (wait > 0)
      throw new HttpException(
        { error: 'rate_limited', message: JOIN_MESSAGES.rate_limited, retry_after: wait },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    try {
      const result = await this.links.decide(
        auth.userId,
        id,
        body.approve,
        body.user_code,
        extractSignals(req),
      );
      if (result.status === 'rejected') return result;
      const { status: _state, ...view } = result.view;
      return { status: 'approved', ...view };
    } catch (error) {
      const mapped = failureResponse(error);
      if (!mapped) throw error;
      throw new HttpException(mapped.body, mapped.status);
    }
  }

  @Post('pair/links/:id/read-only')
  @HttpCode(200)
  async readOnly(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Param('id') id: string,
    @Body() rawBody: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    setCommonHeaders(res);
    assertSessionWrite(req, auth);
    this.checkSimpleQuery(req);
    const body = asObject(rawBody) ?? {};
    if (!strictKeys(body, ['approve', 'user_code', 'include']) || typeof body.approve !== 'boolean')
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    if (body.user_code !== undefined && typeof body.user_code !== 'string')
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    if (body.include !== undefined && !Array.isArray(body.include))
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    const include = Array.isArray(body.include)
      ? body.include.map((v) => (typeof v === 'string' ? v : ''))
      : undefined;
    const wait = this.decisionLimiter.take(`readonly:${auth.userId}`);
    if (wait > 0)
      throw new HttpException(
        { error: 'rate_limited', message: JOIN_MESSAGES.rate_limited, retry_after: wait },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    try {
      return await this.readonly.readOnlyDecision(
        auth.userId,
        id,
        body.approve,
        body.user_code,
        include,
        extractSignals(req),
      );
    } catch (error) {
      const mapped = failureResponse(error);
      if (!mapped) throw error;
      throw new HttpException(mapped.body, mapped.status);
    }
  }

  @Delete('pair/links/:id/read-only')
  @HttpCode(204)
  async revokeReadOnly(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    setCommonHeaders(res);
    assertSessionWrite(req, auth);
    this.checkSimpleQuery(req);
    try {
      await this.readonly.revokeReadOnly(auth.userId, id);
    } catch (error) {
      const mapped = failureResponse(error);
      if (!mapped) throw error;
      throw new HttpException(mapped.body, mapped.status);
    }
  }

  // ---- reply links ----

  @Get('r')
  async replyViewPending(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    setCommonHeaders(res);
    this.checkSimpleQuery(req);
    const replyRef = this.pendingReplyRef(req);
    return this.replyViewOrFail(auth.userId, replyRef);
  }

  @Post('r/prepare')
  @HttpCode(200)
  async replyPreparePending(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Body() rawBody: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    setCommonHeaders(res);
    assertSessionWrite(req, auth);
    this.checkSimpleQuery(req);
    const replyRef = this.pendingReplyRef(req);
    return this.replyPrepareOrFail(auth, req, replyRef, rawBody);
  }

  @Post('r/confirm')
  @HttpCode(200)
  async replyConfirmPending(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Body() rawBody: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    setCommonHeaders(res);
    assertSessionWrite(req, auth);
    this.checkSimpleQuery(req);
    const replyRef = this.pendingReplyRef(req);
    return this.replyConfirmOrFail(auth, req, replyRef, rawBody);
  }

  @Get('r/:replyRef')
  async replyView(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Param('replyRef') replyRef: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    setCommonHeaders(res);
    this.checkSimpleQuery(req);
    try {
      return await this.readonly.viewReply(auth.userId, replyRef);
    } catch (error) {
      const mapped = failureResponse(error);
      if (!mapped) throw error;
      throw new HttpException(mapped.body, mapped.status);
    }
  }

  @Post('r/:replyRef/prepare')
  @HttpCode(200)
  async replyPrepare(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Param('replyRef') replyRef: string,
    @Body() rawBody: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    setCommonHeaders(res);
    assertSessionWrite(req, auth);
    this.checkSimpleQuery(req);
    const body = asObject(rawBody) ?? {};
    if (!strictKeys(body, ['draft']) || typeof body.draft !== 'string')
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    try {
      return await this.readonly.prepare(
        auth.userId,
        auth.sessionId,
        replyRef,
        body.draft,
        extractSignals(req),
      );
    } catch (error) {
      const mapped = failureResponse(error);
      if (!mapped) throw error;
      throw new HttpException(mapped.body, mapped.status);
    }
  }

  @Post('r/:replyRef/confirm')
  @HttpCode(200)
  async replyConfirm(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Param('replyRef') replyRef: string,
    @Body() rawBody: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    setCommonHeaders(res);
    assertSessionWrite(req, auth);
    this.checkSimpleQuery(req);
    const body = asObject(rawBody) ?? {};
    if (
      !strictKeys(body, ['draft', 'display_hash', 'confirm_nonce']) ||
      typeof body.draft !== 'string' ||
      typeof body.display_hash !== 'string' ||
      typeof body.confirm_nonce !== 'string'
    )
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    try {
      return await this.readonly.confirm(
        auth.userId,
        auth.sessionId,
        replyRef,
        body.draft,
        body.display_hash,
        body.confirm_nonce,
        extractSignals(req),
      );
    } catch (error) {
      const mapped = failureResponse(error);
      if (!mapped) throw error;
      throw new HttpException(mapped.body, mapped.status);
    }
  }

  private pendingReplyRef(req: Request): string {
    const id = readCookie(req.headers.cookie, REPLY_INTENT_COOKIE);
    const ref = this.replyIntents.resolve(id);
    if (!ref)
      throw new HttpException(
        { error: 'reply_invalid', message: JOIN_MESSAGES.reply_guide },
        HttpStatus.NOT_FOUND,
      );
    return ref;
  }

  private async replyViewOrFail(userId: string, replyRef: string) {
    try {
      return await this.readonly.viewReply(userId, replyRef);
    } catch (error) {
      const mapped = failureResponse(error);
      if (!mapped) throw error;
      throw new HttpException(mapped.body, mapped.status);
    }
  }

  private async replyPrepareOrFail(
    auth: AuthUser,
    req: Request,
    replyRef: string,
    rawBody: unknown,
  ) {
    const body = asObject(rawBody) ?? {};
    if (!strictKeys(body, ['draft']) || typeof body.draft !== 'string')
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    try {
      return await this.readonly.prepare(
        auth.userId,
        auth.sessionId,
        replyRef,
        body.draft,
        extractSignals(req),
      );
    } catch (error) {
      const mapped = failureResponse(error);
      if (!mapped) throw error;
      throw new HttpException(mapped.body, mapped.status);
    }
  }

  private async replyConfirmOrFail(
    auth: AuthUser,
    req: Request,
    replyRef: string,
    rawBody: unknown,
  ) {
    const body = asObject(rawBody) ?? {};
    if (
      !strictKeys(body, ['draft', 'display_hash', 'confirm_nonce']) ||
      typeof body.draft !== 'string' ||
      typeof body.display_hash !== 'string' ||
      typeof body.confirm_nonce !== 'string'
    )
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
    try {
      return await this.readonly.confirm(
        auth.userId,
        auth.sessionId,
        replyRef,
        body.draft,
        body.display_hash,
        body.confirm_nonce,
        extractSignals(req),
      );
    } catch (error) {
      const mapped = failureResponse(error);
      if (!mapped) throw error;
      throw new HttpException(mapped.body, mapped.status);
    }
  }

  @Public()
  @All([
    'join',
    'join/exchange',
    'join/claim',
    'join/summary',
    'pair/links/claim',
    'pair/links/exchange',
  ])
  notAllowed(@Res() res: Response): void {
    res.setHeader('Allow', 'GET, HEAD, POST');
    res.status(405).json({ error: 'method_not_allowed', message: JOIN_MESSAGES.link_invalid });
  }

  private checkSimpleQuery(req: Request): void {
    if (Object.keys(req.query).length > 0)
      throw new HttpException({ error: 'invalid_request' }, HttpStatus.BAD_REQUEST);
  }
}

// Keep the reason type referenced for type-only tooling.
export type { LinkFailureReason };
