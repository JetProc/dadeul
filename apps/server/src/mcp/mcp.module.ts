import { Module } from '@nestjs/common';
import { ChatModule } from '../chat/chat.module.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { OAuthModule } from '../oauth/oauth.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AGENT_AUDIT_LOG, PendingAgentAuditLog } from './agent-audit.js';
import { MCP_RATE_LIMITER, McpController, ROOM_ACCESS } from './mcp.controller.js';
import type { RoomAccess } from './mcp-tools.js';
import { RateLimiter } from './rate-limiter.js';

/** Calls per access token per minute (US4.4). Override with `MCP_RATE_LIMIT_PER_MINUTE`. */
export const DEFAULT_MCP_RATE_LIMIT_PER_MINUTE = 120;

/** Remote MCP server for members' agents (spec 013). */
@Module({
  imports: [OAuthModule, ChatModule],
  controllers: [McpController],
  providers: [
    {
      provide: ROOM_ACCESS,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService): RoomAccess => ({
        async listRooms(userId) {
          const rows = await prisma.roomMember.findMany({
            where: { userId },
            select: { room: { select: { id: true, name: true } } },
            orderBy: { joinedAt: 'asc' },
          });
          return rows.map((r) => r.room);
        },
        async isMember(userId, roomId) {
          const row = await prisma.roomMember.findUnique({
            where: { roomId_userId: { roomId, userId } },
            select: { roomId: true },
          });
          return row !== null;
        },
      }),
    },
    { provide: AGENT_AUDIT_LOG, useClass: PendingAgentAuditLog },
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
