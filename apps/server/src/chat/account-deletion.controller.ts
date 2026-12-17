import { Controller, Delete, ForbiddenException, HttpCode, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { sessionCookie } from '../auth/cookies.js';
import { isReviewer } from '../auth/review-accounts.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeService } from './realtime.service.js';

@Controller('auth')
export class AccountDeletionController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {}

  @Delete('me')
  @HttpCode(204)
  async withdraw(@CurrentUser() auth: AuthUser, @Res({ passthrough: true }) response: Response) {
    if (isReviewer(auth.userId)) throw new ForbiddenException();
    await this.prisma.user.deleteMany({ where: { id: auth.userId } });
    this.realtime.disconnectUser(auth.userId);
    response.setHeader('Set-Cookie', sessionCookie('', 0));
  }
}
