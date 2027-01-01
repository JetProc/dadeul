import {
  cardFieldNames,
  coarsenCard,
  collectPrivateCardValues,
  isClosedQuestion,
  MASKED_NAME_LABEL,
  parseRoomPrivacySettings,
} from '@dadeul/privacy-guard';
import { Module } from '@nestjs/common';
import { AiGuardService } from '../ai-guard/ai-guard.service.js';
import { GuardRefusedError, type GuardVerdict } from '../ai-guard/ai-guard.types.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuditService } from '../audit/audit.service.js';
import { CardsService } from '../cards/cards.service.js';
import { ChatModule } from '../chat/chat.module.js';
import { MessagesService, type PostResult } from '../chat/messages.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { OAuthModule } from '../oauth/oauth.module.js';
import { LinkModule } from '../pairing/link.module.js';
import { PairingModule } from '../pairing/pairing.module.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AgentRoomReader } from '../privacy/agent-room-reader.js';
import { OwnerContextService } from '../privacy/owner-context.service.js';
import { lockRoomAccess, questionStart } from '../privacy/question-start.js';
import { SchedulingService } from '../scheduling/scheduling.service.js';
import { AgentRestController } from './agent-rest.controller.js';
import { MCP_RATE_LIMITER, McpController, ROOM_ACCESS } from './mcp.controller.js';
import { ROOM_READ_WINDOW, type RoomAccess } from './mcp-tools.js';
import { MentionReplyService } from './mention-reply.service.js';
import { PoppySessionVerifier } from './poppy-session.js';
import { RateLimiter } from './rate-limiter.js';

/** Calls per access token per minute (US4.4). Override with `MCP_RATE_LIMIT_PER_MINUTE`. */
export const DEFAULT_MCP_RATE_LIMIT_PER_MINUTE = 120;

/** What an agent learns when conversation order, access or the question itself refuses its post. */
function orderDenial(result: Extract<PostResult, { status: 'denied' }>) {
  if (result.reason === 'rate_limit' && 'retryAfter' in result)
    return {
      status: 'denied',
      rule: 'rate_limit',
      retry_after: result.retryAfter.toISOString(),
    } as const;
  // card_expired is for proxies only; an agent post never gets it.
  return {
    status: 'denied',
    rule: result.reason === 'consecutive_bot' ? 'consecutive_bot' : 'empty',
  } as const;
}

/** Remote MCP server for members' agents (spec 013), and the same tools over REST (spec 023). */
@Module({
  imports: [OAuthModule, ChatModule, AuditModule, PairingModule, LinkModule],
  controllers: [McpController, AgentRestController],
  providers: [
    MentionReplyService,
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
        AiGuardService,
        PersonalAiGateService,
        OwnerContextService,
        CLOCK,
      ],
      useFactory: (
        prisma: PrismaService,
        audit: AuditService,
        reader: AgentRoomReader,
        messages: MessagesService,
        cards: CardsService,
        scheduling: SchedulingService,
        guard: AiGuardService,
        gate: PersonalAiGateService,
        ownContext: OwnerContextService,
        clock: Clock,
      ): RoomAccess => {
        const names = async (userId: string, roomId: string) => {
          const [room, user] = await Promise.all([
            prisma.room.findUnique({ where: { id: roomId }, select: { name: true } }),
            prisma.user.findUnique({ where: { id: userId }, select: { displayName: true } }),
          ]);
          return { roomName: room?.name ?? '', ownerName: user?.displayName ?? '' };
        };
        const boundRoomIds = async (userId: string, grantId?: string) => {
          const active = await gate.activeGrantIds(prisma, userId, clock.now());
          const grants = grantId ? active.filter((id) => id === grantId) : active;
          if (grants.length === 0) return [] as string[];
          const rows = await prisma.agentRoomBinding.findMany({
            where: { userId, grantId: { in: grants }, revokedAt: null },
            select: { roomId: true },
            distinct: ['roomId'],
          });
          return rows.map((row) => row.roomId);
        };
        const hasAccess = (userId: string, roomId: string) =>
          gate.canAccessAgentRoom(prisma, userId, roomId, clock.now());
        const permissionVersion = async (userId: string, roomId: string) => {
          const [card, privacy, room] = await Promise.all([
            prisma.delegationCard.findUnique({
              where: { roomId_userId: { roomId, userId } },
              select: { updatedAt: true },
            }),
            prisma.roomPrivacySetting.findUnique({
              where: { roomId_userId: { roomId, userId } },
              select: { levels: true, scope: true, fullRoomConsentAt: true },
            }),
            prisma.room.findUnique({
              where: { id: roomId },
              select: { ownerId: true, fullRoomForbidden: true, forbiddenById: true },
            }),
          ]);
          return JSON.stringify({
            card: card?.updatedAt.toISOString() ?? null,
            levels: privacy?.levels ?? null,
            scope: privacy?.scope ?? null,
            consent: privacy?.fullRoomConsentAt?.toISOString() ?? null,
            room: room ?? null,
          });
        };
        const refuseTool = async (
          userId: string,
          roomId: string,
          verdict: GuardVerdict,
          sourceId?: string,
        ): Promise<never> => {
          const result = await messages.refuseGuard(
            { roomId, userId, authorKind: 'agent' },
            verdict,
            sourceId,
          );
          throw new GuardRefusedError(
            result.reason === 'guard_blocked'
              ? 'blocked'
              : result.reason === 'guard_limit'
                ? 'limit'
                : 'unavailable',
          );
        };
        const refusedCode = ({ verdict }: GuardVerdict) =>
          verdict === 'block' ? 'blocked' : verdict === 'limit' ? 'limit' : 'unavailable';
        /** A refused read is the owner's business only (spec 039 FR-020). */
        const refuseRead = async (
          userId: string,
          roomId: string,
          verdict: GuardVerdict,
        ): Promise<never> => {
          await messages.refuseRead(roomId, userId, verdict);
          throw new GuardRefusedError(refusedCode(verdict));
        };
        const guardRule = (reason: string) =>
          reason === 'guard_blocked'
            ? 'blocked'
            : reason === 'guard_limit'
              ? 'limit'
              : 'unavailable';
        return {
          async displayName(userId) {
            const user = await prisma.user.findUnique({
              where: { id: userId },
              select: { displayName: true },
            });
            if (!user?.displayName) return null;
            const verdict = await guard.checkOutput({
              path: 'whoami',
              ownerId: userId,
              text: user.displayName,
            });
            if (verdict.verdict !== 'allow') throw new GuardRefusedError(refusedCode(verdict));
            return user.displayName;
          },
          async listRoomsAudited(userId, grantId) {
            const roomIds = await boundRoomIds(userId, grantId);
            if (roomIds.length === 0) return [];
            const rows = await prisma.roomMember.findMany({
              where: { userId, roomId: { in: roomIds } },
              select: { room: { select: { id: true, name: true } } },
              orderBy: { joinedAt: 'asc' },
            });
            const rooms: { id: string; name: string }[] = [];
            for (const { room } of rows) {
              const pv = await permissionVersion(userId, room.id);
              const verdict = await guard.checkOutput({
                path: 'rooms_list',
                roomId: room.id,
                ownerId: userId,
                requesterId: userId,
                permissionVersion: pv,
                text: room.name,
              });
              if (verdict.verdict !== 'allow') await refuseRead(userId, room.id, verdict);
              rooms.push({ id: room.id, name: room.name });
            }
            return prisma.$transaction(async (tx) => {
              // Rooms, then the user, then the connection: a replacement locks the user before its old
              // connection, and the audit entry refers to the user, so another order can deadlock.
              for (const id of rooms.map((room) => room.id).sort()) await lockRoomAccess(tx, id);
              await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR KEY SHARE`;
              const delivered: typeof rooms = [];
              // One read entry per room handed to the agent.
              for (const room of rooms) {
                // The connection that asked may have lost the room during the checks (046 FR-011).
                const now = clock.now();
                if (!(await gate.canAccessAgentRoom(tx, userId, room.id, now, { grantId })))
                  continue;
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
                delivered.push(room);
              }
              return delivered;
            });
          },
          async isMember(userId, roomId) {
            const row = await prisma.roomMember.findUnique({
              where: { roomId_userId: { roomId, userId } },
              select: { roomId: true },
            });
            return row !== null;
          },
          async hasRoomAccess(userId, roomId, grantId) {
            return gate.canAccessAgentRoom(prisma, userId, roomId, clock.now(), { grantId });
          },
          // The agent is mentioned by its owner's id in M1 (spec 019 FR-002).
          async updateCard(userId, input, grantId) {
            if (!(await hasAccess(userId, input.room_id)))
              return { ok: false as const, code: 'not_found' };
            const [privacy, { roomName, ownerName }] = await Promise.all([
              prisma.roomPrivacySetting.findUnique({
                where: { roomId_userId: { roomId: input.room_id, userId } },
                select: { levels: true },
              }),
              names(userId, input.room_id),
            ]);
            const levels = parseRoomPrivacySettings({ levels: privacy?.levels }).levels;
            const parts = coarsenCard(input.card, levels);
            const fieldNames = cardFieldNames(parts);
            const newPrivateValues = collectPrivateCardValues([parts.private]);
            const pv = await permissionVersion(userId, input.room_id);
            const verdict = await guard.checkInput({
              path: 'card_update',
              roomId: input.room_id,
              ownerId: userId,
              requesterId: userId,
              permissionVersion: pv,
              skipHiddenValueBlock: true,
              hiddenValues: newPrivateValues,
              fields: [
                { source: 'room_name', text: roomName },
                { source: 'owner_name', text: ownerName },
                { source: 'card', text: JSON.stringify(input.card) },
              ],
              // Only the server-separated public part and field names leave the server.
              providerFields: [
                { source: 'room_name', text: roomName },
                { source: 'owner_name', text: ownerName },
                { source: 'public_card', text: JSON.stringify(parts.public) },
                { source: 'public_fields', text: JSON.stringify(fieldNames.public) },
                { source: 'private_field_names', text: JSON.stringify(fieldNames.private) },
              ],
            });
            if (verdict.verdict !== 'allow') await refuseTool(userId, input.room_id, verdict);
            return cards.update(userId, input, grantId);
          },
          async listRequests(userId, input) {
            const roomIds = await boundRoomIds(userId);
            if (roomIds.length === 0) return [];
            if (input.room_id && !roomIds.includes(input.room_id)) return [];
            const list = await scheduling.listForAgent(userId, {
              ...(input.room_id ? { roomId: input.room_id } : { roomIds }),
              ...(input.status ? { status: input.status } : {}),
            });
            const byRoom = new Map<string, typeof list>();
            for (const request of list) {
              const group = byRoom.get(request.room_id) ?? [];
              group.push(request);
              byRoom.set(request.room_id, group);
            }
            for (const [roomId, requests] of byRoom) {
              const pv = await permissionVersion(userId, roomId);
              const verdict = await guard.checkOutput({
                path: 'request_list',
                roomId,
                ownerId: userId,
                requesterId: userId,
                permissionVersion: pv,
                text: JSON.stringify(requests),
              });
              if (verdict.verdict !== 'allow') await refuseTool(userId, roomId, verdict);
            }
            return list;
          },
          async respondRequest(userId, input, grantId) {
            const request = await prisma.schedulingRequest.findUnique({
              where: { id: input.id },
              select: { roomId: true, title: true, requesterId: true },
            });
            if (!request) return false;
            if (!(await hasAccess(userId, request.roomId))) return false;
            const { roomName, ownerName } = await names(userId, request.roomId);
            const pv = await permissionVersion(userId, request.roomId);
            const verdict = await guard.checkInput({
              path: 'request_respond',
              roomId: request.roomId,
              ownerId: userId,
              requesterId: request.requesterId,
              permissionVersion: pv,
              sourceId: input.id,
              fields: [
                { source: 'room_name', text: roomName },
                { source: 'owner_name', text: ownerName },
                { source: 'request_title', text: request.title },
                { source: 'answer', text: JSON.stringify(input.answer) },
              ],
            });
            if (verdict.verdict !== 'allow')
              await refuseTool(userId, request.roomId, verdict, input.id);
            const outputVerdict = await guard.checkOutput({
              path: 'request_respond',
              roomId: request.roomId,
              ownerId: userId,
              requesterId: request.requesterId,
              permissionVersion: pv,
              sourceId: input.id,
              text: JSON.stringify(input.answer),
            });
            if (outputVerdict.verdict !== 'allow')
              await refuseTool(userId, request.roomId, outputVerdict, input.id);
            return scheduling.respond(userId, input.id, input.answer, grantId);
          },
          async askApproval(userId, input, grantId) {
            const roomId = input.action.room_id;
            if (!(await hasAccess(userId, roomId))) return null;
            const { roomName, ownerName } = await names(userId, roomId);
            const pv = await permissionVersion(userId, roomId);
            const verdict = await guard.checkInput({
              path: 'approval_ask',
              roomId,
              ownerId: userId,
              requesterId: userId,
              permissionVersion: pv,
              ...(input.action.request_id ? { sourceId: input.action.request_id } : {}),
              fields: [
                { source: 'room_name', text: roomName },
                { source: 'owner_name', text: ownerName },
                { source: 'approval_summary', text: input.action.summary },
              ],
            });
            if (verdict.verdict !== 'allow')
              await refuseTool(userId, roomId, verdict, input.action.request_id);
            return scheduling.askApprovalForAgent(userId, input, grantId);
          },
          async voteRequest(userId, input, provider, grantId) {
            const request = await prisma.schedulingRequest.findUnique({
              where: { id: input.request_id },
              select: { roomId: true, title: true, requesterId: true },
            });
            if (!request) return null;
            if (!(await hasAccess(userId, request.roomId))) return null;
            const candidate = await prisma.requestCandidate.findFirst({
              where: { id: input.candidate_id, requestId: input.request_id },
              select: { start: true, end: true },
            });
            if (!candidate) return null;
            const { roomName, ownerName } = await names(userId, request.roomId);
            const pv = await permissionVersion(userId, request.roomId);
            const verdict = await guard.checkInput({
              path: 'request_vote',
              roomId: request.roomId,
              ownerId: userId,
              requesterId: request.requesterId,
              permissionVersion: pv,
              sourceId: input.request_id,
              fields: [
                { source: 'room_name', text: roomName },
                { source: 'owner_name', text: ownerName },
                { source: 'request_title', text: request.title },
                { source: 'candidate', text: JSON.stringify(candidate) },
              ],
            });
            if (verdict.verdict !== 'allow')
              await refuseTool(userId, request.roomId, verdict, input.request_id);
            const outputVerdict = await guard.checkOutput({
              path: 'request_vote',
              roomId: request.roomId,
              ownerId: userId,
              requesterId: request.requesterId,
              permissionVersion: pv,
              sourceId: input.request_id,
              text: JSON.stringify({ title: request.title, candidate }),
            });
            if (outputVerdict.verdict !== 'allow')
              await refuseTool(userId, request.roomId, outputVerdict, input.request_id);
            return scheduling.agentVote(
              userId,
              input.request_id,
              input.candidate_id,
              provider,
              grantId,
            );
          },
          async createRequest(userId, input, provider, grantId) {
            const roomId = input.room_id;
            const { roomName, ownerName } = await names(userId, roomId);
            return scheduling.agentCreate(userId, input, {
              provider,
              ...(grantId ? { grantId } : {}),
              // Runs after permission, duplicate and conversation-order checks (012 US5.1).
              checkInput: async () => {
                const verdict = await guard.checkInput({
                  path: 'mcp_room_post',
                  roomId,
                  ownerId: userId,
                  requesterId: userId,
                  permissionVersion: await permissionVersion(userId, roomId),
                  ...(input.source_message_id ? { sourceId: input.source_message_id } : {}),
                  fields: [
                    { source: 'room_name', text: roomName },
                    { source: 'owner_name', text: ownerName },
                    // Written by the AI, so hidden values are judged before any provider sees it.
                    { source: 'candidate_message', text: input.title },
                  ],
                });
                if (verdict.verdict !== 'allow')
                  await refuseTool(userId, roomId, verdict, input.source_message_id);
              },
            });
          },
          readContext(userId, roomId, grantId) {
            return ownContext.readForAgent(userId, roomId, grantId);
          },
          async readRoom(userId, roomId, cursor, grantId) {
            if (!(await gate.canAccessAgentRoom(prisma, userId, roomId, clock.now(), { grantId })))
              return null;
            const { roomName, ownerName } = await names(userId, roomId);
            const nameFields = [
              { source: 'room_name', text: roomName },
              { source: 'owner_name', text: ownerName },
            ];
            const inputVerdict = await guard.checkInput({
              path: 'room_read',
              roomId,
              ownerId: userId,
              // The cursor only picks a place in the room, and the read below requires it to be a
              // message there: local rules see it, external checks do not (spec 039 FR-021).
              fields: [...nameFields, { source: 'cursor', text: JSON.stringify(cursor) }],
              providerFields: nameFields,
            });
            if (inputVerdict.verdict !== 'allow') await refuseRead(userId, roomId, inputVerdict);
            const grant = { ownerId: userId, agentId: userId, roomId, grantId };
            const reading = await reader.read(grant, roomId, {
              limit: ROOM_READ_WINDOW,
              ...cursor,
            });
            if (!reading) return null;
            const { window } = reading;
            const { verdict, texts, usedMemberNames } = await guard.checkRoomRead({
              roomId,
              ownerId: userId,
              serialized: JSON.stringify(window),
              texts: window.messages.map((m) => m.text),
              memberNames: reading.memberNames,
            });
            if (!texts) return refuseRead(userId, roomId, verdict);
            if (!(await reader.deliver(grant, reading, usedMemberNames === true)))
              return refuseRead(userId, roomId, {
                verdict: 'unavailable',
                phase: 'output',
                stage: 'rules',
                code: 'unavailable',
              });
            return {
              ...window,
              messages: window.messages.map((message, i) => {
                const text = texts[i] ?? '';
                if (text === message.text) return message;
                const labels = [...(message.protection_labels ?? []), MASKED_NAME_LABEL];
                return { ...message, text, protection_labels: labels };
              }),
            };
          },
          async post(userId, roomId, text, replyTo, provider, grantId) {
            if (!(await hasAccess(userId, roomId))) return null;
            let mentionReply = false;
            let bundleId: string | undefined;
            let targetText = '';
            let targetAuthorId: string | null | undefined;
            if (replyTo !== undefined) {
              const target = await prisma.message.findFirst({
                // An AI cannot read confirmed sentences, so it cannot answer one (spec 055 FR-012).
                where: { id: replyTo, roomId, ownerConfirmed: false },
                select: {
                  authorKind: true,
                  mentions: true,
                  text: true,
                  mentionAll: true,
                  userId: true,
                  createdAt: true,
                },
              });
              if (!target) return null;
              // Closed by turning access off and on; no paid check for it (spec 063 FR-004).
              const owner = { userId, agentId: userId };
              if (
                !target.mentionAll &&
                isClosedQuestion(target, owner, await questionStart(prisma, roomId, userId))
              )
                return null;
              targetText = target.text;
              targetAuthorId = target.userId;
              if (target.mentionAll) {
                // A separate @모두 bundle reference (spec 036): never a personal mention reply.
                bundleId = replyTo;
                const refused = await messages.refuseByOrder({
                  roomId,
                  userId,
                  authorKind: 'agent',
                  agentProvider: provider,
                  text,
                  bundleId,
                  ...(grantId ? { grantId } : {}),
                });
                if (refused) return orderDenial(refused);
              } else {
                // A person's message that mentioned the owner or their agent (owner id in M1).
                mentionReply = target.authorKind === 'human' && target.mentions.includes(userId);
              }
            }
            const { roomName, ownerName } = await names(userId, roomId);
            const pv = await permissionVersion(userId, roomId);
            const requesterId = replyTo !== undefined ? targetAuthorId : userId;
            const cacheProps = requesterId ? { requesterId, permissionVersion: pv } : {};
            const inputVerdict = await guard.checkInput({
              path: 'mcp_room_post',
              roomId,
              ownerId: userId,
              ...cacheProps,
              ...(replyTo ? { sourceId: replyTo } : {}),
              allowMemberNames: true,
              fields: [
                { source: 'room_name', text: roomName },
                { source: 'owner_name', text: ownerName },
                { source: 'quoted_message', text: targetText },
                { source: 'candidate_message', text },
              ],
            });
            if (inputVerdict.verdict !== 'allow') {
              const refused = await messages.refuseGuard(
                { roomId, userId, authorKind: 'agent' },
                inputVerdict,
                replyTo,
              );
              return { status: 'denied', rule: guardRule(refused.reason) };
            }
            const result = await messages.post({
              roomId,
              userId,
              authorKind: 'agent',
              agentProvider: provider,
              text,
              ...(grantId ? { grantId } : {}),
              ...(mentionReply ? { replyToId: replyTo } : {}),
              ...(bundleId ? { bundleId } : {}),
              guard: {
                path: 'mcp_room_post',
                inputChecked: true,
                ...(replyTo ? { sourceId: replyTo } : {}),
              },
            });
            if (result.status === 'posted')
              return { status: 'posted', message_id: result.message.id };
            // Agents are never discarded; only proxies are (spec 015 P-06).
            if (result.status === 'held' || result.status === 'discarded')
              return { status: 'held' };
            if (
              result.reason === 'guard_blocked' ||
              result.reason === 'guard_unavailable' ||
              result.reason === 'guard_limit'
            )
              return { status: 'denied', rule: guardRule(result.reason) };
            if (result.reason === 'bundle_changed')
              return { status: 'denied', rule: 'bundle_changed' };
            return orderDenial(result);
          },
        };
      },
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
