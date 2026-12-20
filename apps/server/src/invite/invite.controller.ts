import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../auth/auth.decorators.js';
import { authCookie } from '../auth/cookies.js';
import { extractCredential } from '../auth/credentials.js';
import { SessionService } from '../auth/session.service.js';
import {
  INVITE_INTENT_COOKIE,
  InviteIntentService,
  InviteIntentUnavailable,
} from './invite-intent.service.js';

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

@Controller('invite')
export class InviteController {
  constructor(
    @Inject(InviteIntentService) private readonly intents: InviteIntentService,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  @Public()
  @Post('intents')
  @HttpCode(202)
  async create(
    @Req() req: Request,
    @Body() rawBody: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const body = objectOf(rawBody);
    const rawCode =
      typeof body.code === 'string'
        ? body.code
        : typeof body.invite_code === 'string'
          ? body.invite_code
          : '';
    const credential = extractCredential(req.headers);
    const session = credential ? await this.sessions.resolve(credential.token) : null;
    const created = await this.intents.create(rawCode, session?.userId ?? null);
    res.setHeader('Set-Cookie', created.cookie);
    res.setHeader('Cache-Control', 'no-store');
    return { status: 'received' };
  }

  @Public()
  @Post('intents/resolve')
  @HttpCode(200)
  async resolve(
    @Req() req: Request,
    @Body() rawBody: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    const credential = extractCredential(req.headers);
    const session = credential ? await this.sessions.resolve(credential.token) : null;
    if (!session) {
      res.status(404).json({ error: 'invite_intent_unavailable' });
      return;
    }
    const token = this.intents.tokenFromCookie(req.headers.cookie);
    const body = objectOf(rawBody);
    const submitted =
      typeof body.code === 'string'
        ? body.code
        : typeof body.invite_code === 'string'
          ? body.invite_code
          : undefined;
    try {
      return await this.intents.resolve(token, session.userId, submitted);
    } catch (error) {
      if (!(error instanceof InviteIntentUnavailable)) throw error;
      if (error.stale) res.setHeader('Set-Cookie', authCookie(INVITE_INTENT_COOKIE, '', 0));
      res.status(404).json({ error: 'invite_intent_unavailable' });
    }
  }
}
