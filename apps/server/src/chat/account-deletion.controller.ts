import { Controller, Delete, ForbiddenException, HttpCode, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { sessionCookie } from '../auth/cookies.js';
import { isReviewer } from '../auth/review-accounts.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toChatMessage } from './chat-room.js';
import { RealtimeService } from './realtime.service.js';

@Controller('auth')
export class AccountDeletionController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Delete('me')
  @HttpCode(204)
  async withdraw(@CurrentUser() auth: AuthUser, @Res({ passthrough: true }) response: Response) {
    if (isReviewer(auth.userId)) throw new ForbiddenException();
    // The account_deletion trigger removes the name from server notices, cancels the person's open
    // polls and stores a notice for each (#335). A restored backup runs the same trigger.
    const { polls, notices } = await this.prisma.$transaction(async (tx) => {
      // Rooms first, as every other writer does. Leaving a room and the notices both lock it.
      await tx.$queryRaw`
        SELECT id FROM rooms
        WHERE id IN (SELECT room_id FROM room_members WHERE user_id = ${auth.userId})
          OR id IN (SELECT room_id FROM scheduling_requests WHERE requester_id = ${auth.userId})
        ORDER BY id FOR UPDATE`;
      const polls = await tx.schedulingRequest.findMany({
        where: { requesterId: auth.userId, status: { in: ['open', 'voting'] } },
        select: { id: true, roomId: true },
      });
      await tx.user.deleteMany({ where: { id: auth.userId } });
      const notices = await tx.message.findMany({
        where: { id: { in: polls.map((poll) => `request-cancelled-${poll.id}`) } },
      });
      return { polls, notices };
    });
    this.realtime.disconnectUser(auth.userId);
    for (const notice of notices) this.realtime.broadcast(toChatMessage(notice));
    for (const poll of polls)
      this.realtime.emitEvent(poll.roomId, {
        type: 'request.updated',
        room_id: poll.roomId,
        occurred_at: this.clock.now().toISOString(),
        request_id: poll.id,
        status: 'cancelled',
      });
    response.setHeader('Set-Cookie', sessionCookie('', 0));
  }
}
