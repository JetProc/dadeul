import { scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  Inject,
  Logger,
  NotFoundException,
  Post,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { RateLimiter } from '../mcp/rate-limiter.js';
import { csrfTokenFor } from '../pairing/join-secret.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Public } from './auth.decorators.js';
import { csrfCookie, sessionCookie } from './cookies.js';
import { reviewAccounts } from './review-accounts.js';
import { SESSION_TTL_SECONDS, SessionService } from './session.service.js';

const derive = promisify(scrypt);
const input = z.strictObject({
  id: z.string().min(1).max(128),
  password: z.string().min(1).max(256),
});

@Controller('auth/review')
export class ReviewLoginController {
  private readonly attempts = new RateLimiter(6, Date.now);
  private readonly audit = new Logger('ReviewLogin');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  @Public()
  @Post()
  @HttpCode(204)
  async login(
    @Body(new ZodValidationPipe(input)) body: z.infer<typeof input>,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (process.env.REVIEW_LOGIN_ENABLED !== '1') throw new NotFoundException();
    const [primary, secondary] = reviewAccounts();
    if (
      secondary?.userId &&
      (secondary.userId === primary?.userId ||
        secondary.roomId === primary?.roomId ||
        secondary.hash === primary?.hash)
    )
      throw new NotFoundException();
    const account = secondary?.userId === body.id ? secondary : primary;
    const userId = account?.userId;
    const roomId = account?.roomId;
    const stored = /^scrypt-16384-8-1:([0-9a-f]{32}):([0-9a-f]{64})$/.exec(account?.hash ?? '');
    if (!account || !userId || !roomId || !stored?.[1] || !stored[2]) throw new NotFoundException();
    if (this.attempts.take('review')) {
      this.audit.warn('limited');
      throw new HttpException('Too many attempts', 429);
    }
    const actual = (await derive(body.password, Buffer.from(stored[1], 'hex'), 32)) as Buffer;
    if (timingSafeEqual(actual, Buffer.from(stored[2], 'hex')) && body.id === userId) {
      const memberships = await this.prisma.roomMember.findMany({
        where: { userId },
        select: { roomId: true },
      });
      if (memberships.length === 1 && memberships[0]?.roomId === roomId) {
        const session = await this.sessions.create(userId, account.portal);
        res.append('Set-Cookie', sessionCookie(session.token, SESSION_TTL_SECONDS));
        res.append('Set-Cookie', csrfCookie(csrfTokenFor(session.token), SESSION_TTL_SECONDS));
        this.audit.log('success');
        return;
      }
    }
    this.audit.warn('denied');
    throw new UnauthorizedException();
  }
}
