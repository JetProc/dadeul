import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuditService } from '../audit/audit.service.js';
import { ChatModule } from '../chat/chat.module.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { OAuthModule } from '../oauth/oauth.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MCP_RATE_LIMITER, McpController, ROOM_ACCESS } from './mcp.controller.js';
import type { RoomAccess } from './mcp-tools.js';
import { RateLimiter } from './rate-limiter.js';

/** Calls per access token per minute (US4.4). Override with `MCP_RATE_LIMIT_PER_MINUTE`. */
export const DEFAULT_MCP_RATE_LIMIT_PER_MINUTE = 120;

/** Remote MCP server for members' agents (spec 013). */
@Module({
  imports: [OAuthModule, ChatModule, AuditModule],
  controllers: [McpController],
  providers: [
    {
      provide: ROOM_ACCESS,
      inject: [PrismaService, AuditService],
      useFactory: (prisma: PrismaService, audit: AuditService): RoomAccess => ({
        listRoomsAudited: (userId) =>
          prisma.$transaction(async (tx) => {
            const rows = await tx.roomMember.findMany({
              where: { userId },
              select: { room: { select: { id: true, name: true } } },
              orderBy: { joinedAt: 'asc' },
            });
            // One read entry per room handed to the agent; `record` re-checks membership.
            for (const { room } of rows)
              await audit.record(
                {
                  kind: 'read',
                  roomId: room.id,
                  ownerId: userId,
                  answerer: 'agent',
                  messageIds: [],
                },
                tx,
              );
            return rows.map((r) => r.room);
          }),
        async isMember(userId, roomId) {
          const row = await prisma.roomMember.findUnique({
            where: { roomId_userId: { roomId, userId } },
            select: { roomId: true },
          });
          return row !== null;
        },
      }),
    },
    {
      provide: MCP_RATE_LIMITER,
      inject: [CLOCK],
      useFactory: (clock: Clock) =>
        new RateLimiter(
          Number(process.env.MCP_RATE_LIMIT_PER_MINUTE) || DEFAULT_MCP_RATE_LIMIT_PER_MINUTE,
          () => clock.now().getTime(),
        ),
    },
  ],
})
export class McpModule {}
