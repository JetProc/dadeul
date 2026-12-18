import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Logger,
  Param,
  Post,
  Query,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { webOrigins } from '../env.js';
import { csrfTokenFor } from '../pairing/join-secret.js';
import { CurrentUser, Public } from './auth.decorators.js';
import { MigrationStartInput, MigrationVerifyInput } from './auth.schemas.js';
import type { AuthUser } from './auth.types.js';
import { authCookie, csrfCookie, readCookie, SESSION_COOKIE, sessionCookie } from './cookies.js';
import { randomSecret } from './crypto.js';
import {
  CODE_TTL_MINUTES,
  EmailMigrationService,
  migrationDeadline,
} from './email-migration.service.js';
import { NativeHandoffService } from './native-handoff.service.js';
import { SESSION_TTL_SECONDS, SessionService } from './session.service.js';
import {
  MIGRATION_PROOF_COOKIE,
  SOCIAL_FLOW_SECONDS,
  SocialAuthService,
} from './social-auth.service.js';
import {
  providerConfig,
  type SocialProvider,
  SocialProviderInput,
  socialProviders,
} from './social-providers.js';

const CHALLENGE_COOKIE = 'dadeul_migration_challenge';
const flowCookie = (state: string) => `dadeul_social_${state}`;
const base64url32 = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const startInput = z.object({
  next: z.string().max(2048).optional(),
  handoff: base64url32.optional(),
});
type StartInput = z.infer<typeof startInput>;

function allowedOrigin(origin: string | undefined): string {
  if (!origin || !webOrigins().includes(origin)) throw new ForbiddenException();
  return origin;
}

export function sameOriginPath(path: string | undefined): string {
  if (!path?.startsWith('/') || path.startsWith('//') || path.includes('\\')) return '/';
  const reference = 'https://local.invalid';
  const url = new URL(path, reference);
  if (url.origin !== reference) return '/';
  // Reply confirmation return state lives in an HttpOnly intent cookie, never in login URLs.
  if (url.pathname === '/r' || url.pathname.startsWith('/r/')) return '/r';
  return url.pathname + url.search + url.hash;
}

function browserPage(origin: string, page: string, params: Record<string, string>): string {
  const url = new URL(page, origin);
  url.search = new URLSearchParams(params).toString();
  return url.href;
}

@Controller('auth')
export class SocialAuthController {
  private readonly logger = new Logger(SocialAuthController.name);

  constructor(
    @Inject(SocialAuthService) private readonly social: SocialAuthService,
    @Inject(EmailMigrationService) private readonly migration: EmailMigrationService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(NativeHandoffService) private readonly handoffs: NativeHandoffService,
  ) {}

  @Public()
  @Header('Cache-Control', 'no-store')
  @Get('public-options')
  options() {
    return {
      providers: socialProviders.filter((p) => providerConfig(p)),
      migration: !!migrationDeadline(),
    };
  }

  @Public()
  @Header('Cache-Control', 'no-store')
  @Post('migration/email/start')
  @HttpCode(204)
  async startMigration(
    @Headers('origin') origin: string | undefined,
    @Body(new ZodValidationPipe(MigrationStartInput)) body: MigrationStartInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    allowedOrigin(origin);
    const browser = randomSecret();
    await this.migration.start(body.email, browser);
    res.append('Set-Cookie', authCookie(CHALLENGE_COOKIE, browser, CODE_TTL_MINUTES * 60));
    res.append('Set-Cookie', authCookie(MIGRATION_PROOF_COOKIE, '', 0));
  }

  @Public()
  @Header('Cache-Control', 'no-store')
  @Post('migration/email/verify')
  @HttpCode(204)
  async verifyMigration(
    @Headers('origin') origin: string | undefined,
    @Headers('cookie') cookies: string | undefined,
    @Body(new ZodValidationPipe(MigrationVerifyInput)) body: MigrationVerifyInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    allowedOrigin(origin);
    const proof = await this.migration.verify(
      body.email,
      body.code,
      readCookie(cookies, CHALLENGE_COOKIE),
    );
    res.append('Set-Cookie', authCookie(MIGRATION_PROOF_COOKIE, proof, CODE_TTL_MINUTES * 60));
    res.append('Set-Cookie', authCookie(CHALLENGE_COOKIE, '', 0));
  }

  @Public()
  @Header('Cache-Control', 'no-store')
  @Post(':provider/start')
  @HttpCode(200)
  async start(
    @Param('provider', new ZodValidationPipe(SocialProviderInput)) provider: SocialProvider,
    @Headers('origin') origin: string | undefined,
    @Body(new ZodValidationPipe(startInput)) body: StartInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const start = await this.social.start(
      provider,
      allowedOrigin(origin),
      sameOriginPath(body.next),
      {
        purpose: 'login',
        challenge: body.handoff,
      },
    );
    return this.sendStart(res, start);
  }

  @Header('Cache-Control', 'no-store')
  @Post(':provider/link')
  @HttpCode(200)
  async startLink(
    @Param('provider', new ZodValidationPipe(SocialProviderInput)) provider: SocialProvider,
    @Headers('origin') origin: string | undefined,
    @Headers('cookie') cookies: string | undefined,
    @CurrentUser() actor: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const browserSession = await this.sessions.resolve(readCookie(cookies, SESSION_COOKIE));
    if (browserSession?.sessionId !== actor.sessionId) throw new UnauthorizedException();
    const start = await this.social.start(provider, allowedOrigin(origin), '/settings/account', {
      purpose: 'link',
      actor,
    });
    return this.sendStart(res, start);
  }

  @Public()
  @Header('Cache-Control', 'no-store')
  @Post(':provider/migrate')
  @HttpCode(200)
  async migrate(
    @Param('provider', new ZodValidationPipe(SocialProviderInput)) provider: SocialProvider,
    @Headers('origin') origin: string | undefined,
    @Headers('cookie') cookies: string | undefined,
    @Body(new ZodValidationPipe(startInput)) body: StartInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const proof = readCookie(cookies, MIGRATION_PROOF_COOKIE);
    if (!proof) throw new UnauthorizedException();
    const start = await this.social.start(
      provider,
      allowedOrigin(origin),
      sameOriginPath(body.next),
      {
        purpose: 'migrate',
        proof,
        challenge: body.handoff,
      },
    );
    // The shell's challenge is carried only for restarting social sign-in after linking.
    return this.sendStart(res, start);
  }

  @Public()
  @Get(':provider/callback')
  async callback(
    @Param('provider', new ZodValidationPipe(SocialProviderInput)) provider: SocialProvider,
    @Headers('cookie') cookies: string | undefined,
    @Query('state') rawState: unknown,
    @Query('code') rawCode: unknown,
    @Query('error') error: unknown,
    @Res() res: Response,
  ) {
    // @Res() handles the response directly, so set these here before any redirect.
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    const state = base64url32.safeParse(rawState);
    if (!state.success) throw new UnauthorizedException();
    const name = flowCookie(state.data);
    const browser = readCookie(cookies, name);
    if (!browser) throw new UnauthorizedException();
    const flow = await this.social.consume(provider, state.data, browser);
    if (!flow) throw new UnauthorizedException();
    res.append('Set-Cookie', authCookie(name, '', 0));
    const returnParams: Record<string, string> = { next: flow.nextPath };
    if (flow.challenge) returnParams.handoff = flow.challenge;
    const back = (status: string) =>
      browserPage(flow.origin, flow.purpose === 'link' ? '/settings/account' : '/sign-in', {
        ...returnParams,
        social: status,
      });
    if (
      error !== undefined ||
      typeof rawCode !== 'string' ||
      rawCode.length < 1 ||
      rawCode.length > 4096
    ) {
      res.redirect(303, back('failed'));
      return;
    }
    try {
      const actor =
        flow.purpose === 'link'
          ? await this.sessions.resolve(readCookie(cookies, SESSION_COOKIE))
          : null;
      const userId = await this.social.finish(
        flow,
        provider,
        rawCode,
        browser,
        actor,
        readCookie(cookies, MIGRATION_PROOF_COOKIE),
      );
      if (flow.purpose === 'login') {
        if (flow.challenge) {
          const code = await this.handoffs.create(userId, flow.challenge);
          res.redirect(303, `dadeul://auth?code=${encodeURIComponent(code)}`);
          return;
        }
        const session = await this.sessions.create(userId);
        res.append('Set-Cookie', sessionCookie(session.token, SESSION_TTL_SECONDS));
        res.append('Set-Cookie', csrfCookie(csrfTokenFor(session.token), SESSION_TTL_SECONDS));
      }
      if (flow.purpose === 'migrate')
        res.append('Set-Cookie', authCookie(MIGRATION_PROOF_COOKIE, '', 0));
      res.redirect(303, back(flow.purpose === 'login' ? 'signed-in' : 'linked'));
    } catch {
      this.logger.warn(JSON.stringify({ event: 'social_auth.callback_failed', provider }));
      res.redirect(303, back('failed'));
    }
  }

  private sendStart(res: Response, start: { url: string; state: string; browser: string }) {
    res.append(
      'Set-Cookie',
      authCookie(flowCookie(start.state), start.browser, SOCIAL_FLOW_SECONDS),
    );
    return { url: start.url };
  }
}
