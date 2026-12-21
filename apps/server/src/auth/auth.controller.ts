import { Body, Controller, Get, HttpCode, Inject, Patch, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { INVITE_INTENT_COOKIE, InviteIntentService } from '../invite/invite-intent.service.js';
import { csrfTokenFor } from '../pairing/join-secret.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CurrentUser, Public } from './auth.decorators.js';
import { HandoffCreateInput, HandoffExchangeInput, UpdateMeInput } from './auth.schemas.js';
import type { AiGate, AuthUser } from './auth.types.js';
import { csrfCookie, readCookie, sessionCookie } from './cookies.js';
import { NativeHandoffService } from './native-handoff.service.js';
import { reviewExemptRoomIds } from './review-accounts.js';
import { SessionService } from './session.service.js';

export interface MeResponse {
  id: string;
  /** Null until the user picks a name after their first sign-in. */
  displayName: string | null;
  photoId?: string;
  /** Felt avatar color (1–8); absent until the user picks one. */
  avatarColor?: number;
  email: string | null;
  /** HMAC-derived CSRF token for session-changing requests (spec 035 FR-017). */
  csrf_token?: string;
  csrf?: string;
  aiGate: AiGate;
  /** Server-verified 044 designated review room IDs; always empty for ordinary sessions. */
  reviewExemptRoomIds: string[];
}

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(NativeHandoffService) private readonly handoffs: NativeHandoffService,
    @Inject(PersonalAiGateService) private readonly aiGate: PersonalAiGateService,
    @Inject(InviteIntentService) private readonly invites: InviteIntentService,
  ) {}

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
  async me(
    @CurrentUser() auth: AuthUser,
    @Req() req?: Request,
    @Res({ passthrough: true }) res?: Response,
  ): Promise<MeResponse> {
    const inviteToken = readCookie(req?.headers.cookie, INVITE_INTENT_COOKIE);
    if (inviteToken) await this.invites.bindUser(inviteToken, auth.userId);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      include: {
        photo: { select: { id: true } },
        identities: { where: { provider: 'email' }, take: 1 },
      },
    });
    const csrfToken =
      auth.csrfToken ?? (req as (Request & { csrfToken?: string }) | undefined)?.csrfToken;
    if (csrfToken && res) {
      res.setHeader('Set-Cookie', csrfCookie(csrfToken, 30 * 24 * 60 * 60));
      res.setHeader('X-CSRF-Token', csrfToken);
    }
    return {
      id: user.id,
      displayName: user.displayName,
      ...(user.photo ? { photoId: user.photo.id } : {}),
      ...(user.avatarColor ? { avatarColor: user.avatarColor } : {}),
      email: user.identities[0]?.subject ?? null,
      ...(csrfToken ? { csrf_token: csrfToken, csrf: csrfToken } : {}),
      aiGate: await this.aiGate.evaluate(this.prisma, auth.userId),
      reviewExemptRoomIds: reviewExemptRoomIds(auth),
    };
  }

  @Get('csrf')
  @HttpCode(200)
  csrf(@CurrentUser() auth: AuthUser, @Req() req: Request) {
    return { csrf_token: (req as Request & { csrfToken?: string }).csrfToken ?? auth.csrfToken };
  }

  @Patch('me')
  async updateMe(
    @CurrentUser() auth: AuthUser,
    @Body(new ZodValidationPipe(UpdateMeInput)) body: UpdateMeInput,
  ): Promise<MeResponse> {
    await this.prisma.user.update({
      where: { id: auth.userId },
      data: {
        ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
        ...(body.avatarColor !== undefined ? { avatarColor: body.avatarColor } : {}),
      },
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
  ): Promise<{ token: string; csrf_token: string; user: MeResponse }> {
    const userId = await this.handoffs.exchange(body.code, body.codeVerifier);
    const session = await this.sessions.create(userId);
    const csrf = csrfTokenFor(session.token);
    return {
      token: session.token,
      csrf_token: csrf,
      user: await this.me({
        userId,
        sessionId: session.sessionId,
        csrfToken: csrf,
        source: 'bearer',
      }),
    };
  }
}
