import { AiProfile, type RoomDetail, type RoomSummary } from '@dadeul/room-protocol';
import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { randomSecret } from '../auth/crypto.js';
import { isReviewer, reviewAccounts } from '../auth/review-accounts.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { InviteIntentService, InviteIntentUnavailable } from '../invite/invite-intent.service.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom } from '../privacy/privacy-settings.service.js';
import {
  closeQuestions,
  lockRoomAccess,
  ownerQuestionsFrom,
  reopenQuestions,
} from '../privacy/question-start.js';
import { cancelUnconfirmableRequests, deliverCancelledRequests } from './cancelled-requests.js';
import { toChatMessage } from './chat-room.js';
import { closeRoomHandoffs, endHandoff } from './mention-all-scope.js';
import { RealtimeService } from './realtime.service.js';

@Injectable()
export class RoomsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
    @Inject(InviteIntentService) private readonly invites: InviteIntentService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async create(userId: string, name: string): Promise<RoomDetail> {
    if (isReviewer(userId)) throw new ForbiddenException();
    const room = await this.prisma.$transaction(async (tx) => {
      await this.gate.assertAccountGate(tx, userId);
      return tx.room.create({
        data: {
          ownerId: userId,
          name,
          inviteCode: newInviteCode(),
          members: { create: { userId } },
        },
      });
    });
    this.realtime.addMember(userId, room.id);
    return this.detail(userId, room.id);
  }

  /** The caller's rooms, most recently active first. */
  async listForUser(userId: string): Promise<RoomSummary[]> {
    const rooms = await this.prisma.room.findMany({
      where: { members: { some: { userId } } },
      include: {
        _count: { select: { members: true } },
        members: {
          where: { userId: { not: userId } },
          orderBy: [{ joinedAt: 'asc' }, { userId: 'asc' }],
          take: 4,
          select: {
            userId: true,
            user: {
              select: { displayName: true, avatarColor: true, photo: { select: { id: true } } },
            },
          },
        },
        messages: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
      },
    });
    const summaries = rooms.map((room) => ({
      id: room.id,
      name: room.name,
      member_count: room._count.members,
      preview_members: room.members.map((m) => ({
        user_id: m.userId,
        display_name: m.user.displayName,
        ...(m.user.photo ? { photo_id: m.user.photo.id } : {}),
        ...(m.user.avatarColor ? { avatar_color: m.user.avatarColor } : {}),
      })),
      last_message: room.messages[0] ? toChatMessage(room.messages[0]) : null,
      activeAt: (room.messages[0]?.createdAt ?? room.createdAt).getTime(),
    }));
    summaries.sort((a, b) => b.activeAt - a.activeAt);
    return summaries.map(({ activeAt: _activeAt, ...summary }) => summary);
  }

  async detail(userId: string, roomId: string): Promise<RoomDetail> {
    await this.assertMember(userId, roomId);
    const room = await this.prisma.room.findUniqueOrThrow({
      where: { id: roomId },
      include: {
        members: {
          include: {
            user: {
              select: {
                displayName: true,
                avatarColor: true,
                photo: { select: { id: true } },
                agentGrants: { select: { profile: true } },
              },
            },
          },
          orderBy: { joinedAt: 'asc' },
        },
      },
    });
    // Spec 046 hides the connection state and the per-room permission from other members, so their
    // rows carry only a saved profile (spec 033). Only the caller's own row may add `null`: their
    // AI is connected and allowed here without a customized look.
    const ownAiHere =
      (await this.gate.activeGrantIdForRoom(this.prisma, userId, roomId, this.clock.now())) !==
      null;
    return {
      id: room.id,
      name: room.name,
      invite_code: room.inviteCode,
      created_at: room.createdAt.toISOString(),
      members: room.members.map((m) => {
        const profile = AiProfile.nullable().parse(m.user.agentGrants[0]?.profile ?? null);
        return {
          user_id: m.userId,
          display_name: m.user.displayName,
          ...(m.user.photo ? { photo_id: m.user.photo.id } : {}),
          ...(m.user.avatarColor ? { avatar_color: m.user.avatarColor } : {}),
          ...(profile || (m.userId === userId && ownAiHere) ? { ai_profile: profile } : {}),
        };
      }),
    };
  }

  /** Join with an invite code. Joining a room you are already in is a no-op. */
  async join(
    userId: string,
    inviteCode: string,
    options: { intentToken?: string } = {},
  ): Promise<RoomDetail> {
    if (isReviewer(userId)) throw new ForbiddenException();
    const token = options.intentToken;
    // Gate and intent checks happen before any room lookup, so a disconnected or unauthorized
    // caller learns nothing about whether the invite code exists.
    await this.gate.assertAccountGate(this.prisma, userId);
    const intent = token
      ? await this.invites.assertIntentForJoin(this.prisma, token, userId, inviteCode)
      : 'none';
    const room = await this.prisma.room.findUnique({ where: { inviteCode } });
    if (!room || reviewAccounts().some((account) => account.roomId === room.id)) {
      if (token) throw new InviteIntentUnavailable();
      throw new NotFoundException('Invite code not found');
    }
    await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, room.id);
      await this.gate.assertAccountGate(tx, userId);
      await tx.roomMember.upsert({
        where: { roomId_userId: { roomId: room.id, userId } },
        create: { roomId: room.id, userId },
        update: {},
      });
      if (intent === 'consume') await this.invites.consumeForJoin(tx, token, userId, inviteCode);
    });
    this.realtime.addMember(userId, room.id);
    this.realtime.membersChanged(room.id);
    return this.detail(userId, room.id);
  }

  async leave(userId: string, roomId: string, successorId?: string): Promise<void> {
    if (isReviewer(userId)) throw new ForbiddenException();
    await this.assertMember(userId, roomId);
    const now = this.clock.now();
    const cancelled = await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      const room = await tx.room.findUniqueOrThrow({ where: { id: roomId } });
      if (
        successorId &&
        (room.ownerId !== userId ||
          successorId === userId ||
          !(await tx.roomMember.findUnique({
            where: { roomId_userId: { roomId, userId: successorId } },
          })))
      )
        throw new ForbiddenException();
      if (room.ownerId === userId || room.forbiddenById === userId) {
        await tx.room.update({
          where: { id: roomId },
          data: {
            ...(room.ownerId === userId ? { ownerId: successorId ?? null } : {}),
            ...(room.forbiddenById === userId ? { forbiddenById: null } : {}),
          },
        });
      }
      // The leaver's delegation card goes at once (spec 014 FR-005).
      await tx.delegationCard.deleteMany({ where: { roomId, userId } });
      await tx.roomMember.delete({ where: { roomId_userId: { roomId, userId } } });
      await this.audit.deleteRoomIn(tx, userId, roomId);
      // Spec 046 FR-013: only this room's pending links and binding go; the account-level
      // grant and tokens stay. Pre-approved but unclaimed links are pending and are cancelled.
      const links = await tx.connectionLink.findMany({
        where: {
          userId,
          roomId,
          status: { in: ['issued', 'full_pending', 'full_approved', 'read_only_approved'] },
        },
        select: { id: true, status: true, provider: true },
      });
      for (const link of links) {
        await tx.connectionLink.updateMany({
          where: { id: link.id, status: { notIn: ['revoked', 'locked'] } },
          data: {
            status: 'revoked',
            revokedAt: now,
            claimKeyHash: null,
            requestCodeNonce: null,
            replyRefHash: null,
            replyExpiresAt: null,
          },
        });
        await tx.agentConnectionEvent.create({
          data: {
            ownerId: userId,
            kind: link.status === 'read_only_approved' ? 'read_only_revoked' : 'link_cancelled',
            reason: 'room_left',
            requestId: link.id,
            roomId,
            ...(link.provider ? { provider: link.provider } : {}),
            transport: 'connection_link',
          },
        });
      }
      // Memories shared here become owner only and stay so after joining again (spec 040 US11.5).
      await tx.memoryItem.updateMany({
        where: { ownerId: userId, visibilityRoomId: roomId },
        data: { visibility: 'owner_only', visibilityRoomId: null, version: { increment: 1 } },
      });
      await closeRoomHandoffs(tx, roomId, userId);
      await tx.agentRoomBinding.deleteMany({ where: { userId, roomId } });
      await tx.agentGrant.updateMany({ where: { userId, roomId }, data: { roomId: null } });
      // Without an owner, nobody may confirm the polls of someone who withdrew (#335).
      return room.ownerId === userId && !successorId ? cancelUnconfirmableRequests(tx) : [];
    });
    this.audit.logRoomDeleted(userId, roomId);
    this.realtime.removeMember(userId, roomId);
    deliverCancelledRequests(this.realtime, cancelled, now);
    this.realtime.membersChanged(roomId);
  }

  /** A room member's own room-scoped AI permission (spec 046 FR-012). */
  async getAiAccess(
    userId: string,
    roomId: string,
  ): Promise<{ room_id: string; allowed: boolean; questions_from: string | null }> {
    await this.assertMember(userId, roomId);
    const binding = await this.prisma.agentRoomBinding.findFirst({
      where: { userId, roomId, revokedAt: null },
      select: { id: true },
    });
    const from = await ownerQuestionsFrom(this.prisma, roomId, userId);
    return {
      room_id: roomId,
      allowed: binding !== null,
      questions_from: from?.toISOString() ?? null,
    };
  }

  async setAiAccess(
    userId: string,
    roomId: string,
    allowed: boolean,
    auth?: import('../auth/auth.types.js').AuthUser,
  ): Promise<{ room_id: string; allowed: boolean; questions_from: string | null }> {
    const closed = await this.prisma.$transaction(async (tx) => {
      await lockRoomAccess(tx, roomId);
      const member = await tx.roomMember.findUnique({
        where: { roomId_userId: { roomId, userId } },
        select: { roomId: true },
      });
      if (!member) throw new ForbiddenException('Not a member of this room');
      if (allowed) {
        const now = this.clock.now();
        await this.gate.assertAccountGate(tx, userId, now, {
          ...(auth ? { auth } : {}),
          roomId,
        });
        const active = await this.gate.activeGrantIds(tx, userId, now);
        const grantId = active[0];
        if (!grantId) {
          if (
            auth &&
            (await this.gate.hasAccountGate(tx, userId, now, { ...(auth ? { auth } : {}), roomId }))
          )
            return;
          throw new ForbiddenException('No active AI connection');
        }
        await reopenQuestions(tx, roomId, userId, now);
        await tx.agentRoomBinding.upsert({
          where: { grantId_roomId: { grantId, roomId } },
          create: { grantId, userId, roomId },
          update: { revokedAt: null },
        });
      } else {
        const wasOn = await tx.agentRoomBinding.count({
          where: { userId, roomId, revokedAt: null },
        });
        await tx.agentRoomBinding.deleteMany({ where: { userId, roomId } });
        if (wasOn > 0) await closeQuestions(tx, roomId, userId, this.clock.now());
        await tx.agentGrant.updateMany({ where: { userId, roomId }, data: { roomId: null } });
        return closeRoomHandoffs(tx, roomId, userId);
      }
    });
    for (const id of closed ?? []) endHandoff(this.realtime, roomId, id, userId);
    const from = await ownerQuestionsFrom(this.prisma, roomId, userId);
    return { room_id: roomId, allowed, questions_from: from?.toISOString() ?? null };
  }

  async retrySource(roomId: string, userId: string, requestId: string, ownerId: string) {
    if (!(await this.isMember(userId, roomId))) return null;
    const room = await this.detail(userId, roomId);
    if (!room.members.some((m) => m.user_id === ownerId && m.ai_profile !== undefined)) return null;
    const original = await this.prisma.message.findFirst({
      where: {
        roomId,
        id: requestId,
        userId,
        authorKind: 'human',
        mentions: { has: ownerId },
        mentionAll: false,
      },
    });
    if (
      !original ||
      (await this.prisma.message.findFirst({
        where: { roomId, userId: ownerId, replyToId: requestId },
        select: { id: true },
      }))
    )
      return null;
    return toChatMessage(original);
  }

  async isMember(userId: string, roomId: string): Promise<boolean> {
    const member = await this.prisma.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId } },
    });
    return member !== null;
  }

  /**
   * 403 for rooms the caller is not in. Unknown room ids also get 403, so ids cannot be probed.
   */
  async assertMember(userId: string, roomId: string): Promise<void> {
    if (!(await this.isMember(userId, roomId)))
      throw new ForbiddenException('Not a member of this room');
  }

  /** The subset of `userIds` that are members of `roomId`, deduplicated, in input order. */
  async filterMembers(roomId: string, userIds: string[]): Promise<string[]> {
    if (userIds.length === 0) return [];
    const members = await this.prisma.roomMember.findMany({
      where: { roomId, userId: { in: userIds } },
      select: { userId: true },
    });
    const ids = new Set(members.map((m) => m.userId));
    return [...new Set(userIds)].filter((id) => ids.has(id));
  }

  async roomIdsForUser(userId: string): Promise<string[]> {
    const memberships = await this.prisma.roomMember.findMany({
      where: { userId },
      select: { roomId: true },
    });
    return memberships.map((m) => m.roomId);
  }
}

function newInviteCode(): string {
  return randomSecret(9);
}
