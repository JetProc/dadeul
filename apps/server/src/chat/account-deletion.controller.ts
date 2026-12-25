import { Controller, Delete, ForbiddenException, HttpCode, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { sessionCookie } from '../auth/cookies.js';
import { isReviewer } from '../auth/review-accounts.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { cancelledNoticeId, deliverCancelledRequests } from './cancelled-requests.js';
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
    // The account_deletion trigger removes the name from server notices, cancels polls
    // nobody may confirm any more and stores a notice for each (#335). A restored backup runs the same trigger.
    const { notices, roomIds } = await this.prisma.$transaction(async (tx) => {
      // Rooms first, as every other writer does. Leaving a room and the notices both lock it.
      await tx.$queryRaw`
        SELECT id FROM rooms
        WHERE id IN (SELECT room_id FROM room_members WHERE user_id = ${auth.userId})
          OR id IN (SELECT room_id FROM scheduling_requests WHERE requester_id = ${auth.userId})
        ORDER BY id FOR UPDATE`;
      // Their own polls, and in rooms they own those of someone who withdrew earlier.
      const polls = await tx.schedulingRequest.findMany({
        where: {
          status: { in: ['open', 'voting'] },
          OR: [
            { requesterId: auth.userId },
            { requesterId: 'deleted', room: { ownerId: auth.userId } },
          ],
        },
        select: { id: true },
      });
      const memberships = await tx.roomMember.findMany({
        where: { userId: auth.userId },
        select: { roomId: true },
      });
      await tx.user.deleteMany({ where: { id: auth.userId } });
      const notices = await tx.message.findMany({
        where: { id: { in: polls.map((poll) => cancelledNoticeId(poll.id)) } },
      });
      return { notices, roomIds: memberships.map((m) => m.roomId) };
    });
    this.realtime.disconnectUser(auth.userId);
    for (const roomId of roomIds) this.realtime.membersChanged(roomId);
    deliverCancelledRequests(this.realtime, notices, this.clock.now());
    response.setHeader('Set-Cookie', sessionCookie('', 0));
  }
}
