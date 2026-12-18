import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuditService } from '../audit/audit.service.js';
import { CardsService } from '../cards/cards.service.js';
import { ChatModule } from '../chat/chat.module.js';
import { MessagesService } from '../chat/messages.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { OAuthModule } from '../oauth/oauth.module.js';
import { PairingModule } from '../pairing/pairing.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AgentRoomReader } from '../privacy/agent-room-reader.js';
import { SchedulingService } from '../scheduling/scheduling.service.js';
import { AgentRestController } from './agent-rest.controller.js';
import { MCP_RATE_LIMITER, McpController, ROOM_ACCESS } from './mcp.controller.js';
import { ROOM_READ_WINDOW, type RoomAccess } from './mcp-tools.js';
import { PoppySessionVerifier } from './poppy-session.js';
import { RateLimiter } from './rate-limiter.js';

/** Calls per access token per minute (US4.4). Override with `MCP_RATE_LIMIT_PER_MINUTE`. */
export const DEFAULT_MCP_RATE_LIMIT_PER_MINUTE = 120;

/** Remote MCP server for members' agents (spec 013), and the same tools over REST (spec 023). */
@Module({
  imports: [OAuthModule, ChatModule, AuditModule, PairingModule],
  controllers: [McpController, AgentRestController],
  providers: [
    PoppySessionVerifier,
    {
      provide: ROOM_ACCESS,
      inject: [
        PrismaService,
        AuditService,
        AgentRoomReader,
        MessagesService,
        CardsService,
        SchedulingService,
      ],
      useFactory: (
        prisma: PrismaService,
        audit: AuditService,
        reader: AgentRoomReader,
        messages: MessagesService,
        cards: CardsService,
        scheduling: SchedulingService,
      ): RoomAccess => ({
        async displayName(userId) {
          const user = await prisma.user.findUnique({
            where: { id: userId },
            select: { displayName: true },
          });
          return user?.displayName ?? null;
        },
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
        // The agent is mentioned by its owner's id in M1 (spec 019 FR-002).
        updateCard: (userId, input) => cards.update(userId, input),
        listRequests: (userId, input) =>
          scheduling.listForAgent(userId, {
            ...(input.room_id ? { roomId: input.room_id } : {}),
            ...(input.status ? { status: input.status } : {}),
          }),
        respondRequest: (userId, input) => scheduling.respond(userId, input.id, input.answer),
        askApproval: (userId, input) => scheduling.askApprovalForAgent(userId, input),
        voteRequest: (userId, input, provider) =>
          scheduling.agentVote(userId, input.request_id, input.candidate_id, provider),
        readRoom: (userId, roomId, cursor) =>
          reader.read({ ownerId: userId, agentId: userId, roomId }, roomId, {
            limit: ROOM_READ_WINDOW,
            ...cursor,
          }),
        async post(userId, roomId, text, replyTo, provider) {
          let mentionReply = false;
          let bundleId: string | undefined;
          if (replyTo !== undefined) {
            const target = await prisma.message.findFirst({
              where: { id: replyTo, roomId },
              select: { authorKind: true, mentions: true, mentionAll: true },
            });
            if (!target) return null;
            if (target.mentionAll) {
              // A separate @모두 bundle reference (spec 036): never a personal mention reply.
              bundleId = replyTo;
            } else {
              // A person's message that mentioned the owner or their agent (owner id in M1).
              mentionReply = target.authorKind === 'human' && target.mentions.includes(userId);
            }
          }
          const result = await messages.post({
            roomId,
            userId,
            authorKind: 'agent',
            agentProvider: provider,
            text,
            ...(mentionReply ? { replyToId: replyTo } : {}),
            ...(bundleId ? { bundleId } : {}),
          });
          if (result.status === 'posted')
            return { status: 'posted', message_id: result.message.id };
          // Agents are never discarded; only proxies are (spec 015 P-06).
          if (result.status === 'held' || result.status === 'discarded') return { status: 'held' };
          if (result.reason === 'rate_limit' && 'retryAfter' in result)
            return {
              status: 'denied',
              rule: 'rate_limit',
              retry_after: result.retryAfter.toISOString(),
            };
          // card_expired is for proxies only; an agent post never gets it.
          return {
            status: 'denied',
            rule: result.reason === 'consecutive_bot' ? 'consecutive_bot' : 'empty',
          };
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
