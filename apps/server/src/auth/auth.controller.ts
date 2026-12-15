import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CurrentUser, Public } from './auth.decorators.js';
import {
  EmailStartInput,
  EmailVerifyInput,
  HandoffCreateInput,
  HandoffExchangeInput,
  UpdateMeInput,
} from './auth.schemas.js';
import type { AuthUser } from './auth.types.js';
import { sessionCookie } from './cookies.js';
import { EmailSignInService, normalizeEmail } from './email-sign-in.service.js';
import { DevOutboxMailer, MAILER, type Mailer } from './mailer.js';
import { NativeHandoffService } from './native-handoff.service.js';
import { SESSION_TTL_SECONDS, SessionService } from './session.service.js';

export interface MeResponse {
  id: string;
  /** Null until the user picks a name after their first sign-in. */
  displayName: string | null;
  email: string | null;
}

export interface SignInResponse {
  user: MeResponse;
  /** True when this sign-in created the account. */
  created: boolean;
  /** Only with `delivery: "token"`. */
  token?: string;
}

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EmailSignInService) private readonly emailSignIn: EmailSignInService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(NativeHandoffService) private readonly handoffs: NativeHandoffService,
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {}

  /** Email a one-time code. Always 204 for a well-formed address (no account enumeration). */
  @Public()
  @Post('email/start')
  @HttpCode(204)
  async startEmail(
    @Body(new ZodValidationPipe(EmailStartInput)) body: EmailStartInput,
  ): Promise<void> {
    await this.emailSignIn.start(body.email);
  }

  @Public()
  @Post('email/verify')
  @HttpCode(200)
  async verifyEmail(
    @Body(new ZodValidationPipe(EmailVerifyInput)) body: EmailVerifyInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SignInResponse> {
    const { userId, created } = await this.emailSignIn.verify(body.email, body.code);
    const session = await this.sessions.create(userId);
    const user = await this.me({ userId, sessionId: session.sessionId });
    if (body.delivery === 'token') return { user, created, token: session.token };
    res.setHeader('Set-Cookie', sessionCookie(session.token, SESSION_TTL_SECONDS));
    return { user, created };
  }

  @Post('sign-out')
  @HttpCode(204)
  async signOut(
    @CurrentUser() auth: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.sessions.revoke(auth.sessionId);
    res.setHeader('Set-Cookie', sessionCookie('', 0));
  }

  @Get('me')
  async me(@CurrentUser() auth: AuthUser): Promise<MeResponse> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      include: { identities: { where: { provider: 'email' }, take: 1 } },
    });
    return {
      id: user.id,
      displayName: user.displayName,
      email: user.identities[0]?.subject ?? null,
    };
  }

  @Patch('me')
  async updateMe(
    @CurrentUser() auth: AuthUser,
    @Body(new ZodValidationPipe(UpdateMeInput)) body: UpdateMeInput,
  ): Promise<MeResponse> {
    await this.prisma.user.update({
      where: { id: auth.userId },
      data: { displayName: body.displayName },
    });
    return this.me(auth);
  }

  /** Signed in in the system browser: mint a one-time code to return to the native shell. */
  @Post('native/handoff')
  @HttpCode(200)
  async createHandoff(
    @CurrentUser() auth: AuthUser,
    @Body(new ZodValidationPipe(HandoffCreateInput)) body: HandoffCreateInput,
  ): Promise<{ code: string }> {
    return { code: await this.handoffs.create(auth.userId, body.codeChallenge) };
  }

  /** The native shell trades the handoff code and its verifier for a bearer session. */
  @Public()
  @Post('native/exchange')
  @HttpCode(200)
  async exchangeHandoff(
    @Body(new ZodValidationPipe(HandoffExchangeInput)) body: HandoffExchangeInput,
  ): Promise<{ token: string; user: MeResponse }> {
    const userId = await this.handoffs.exchange(body.code, body.codeVerifier);
    const session = await this.sessions.create(userId);
    return { token: session.token, user: await this.me({ userId, sessionId: session.sessionId }) };
  }

  /** `DEV_AUTH=1` only: read the latest code "sent" to an address. */
  @Public()
  @Get('dev/outbox')
  devOutbox(@Query('email') email: string | undefined): { code: string } {
    const code =
      this.mailer instanceof DevOutboxMailer && email
        ? this.mailer.latestCode(normalizeEmail(email))
        : undefined;
    if (!code) throw new NotFoundException();
    return { code };
  }
}
