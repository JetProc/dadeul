import { AiProfile, type RoomDetail, type RoomSummary } from '@dadeul/room-protocol';
import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { randomSecret } from '../auth/crypto.js';
import { isReviewer, reviewAccounts } from '../auth/review-accounts.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom } from '../privacy/privacy-settings.service.js';
import { toChatMessage } from './chat-room.js';
import { RealtimeService } from './realtime.service.js';

@Injectable()
export class RoomsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async create(userId: string, name: string): Promise<RoomDetail> {
    if (isReviewer(userId)) throw new ForbiddenException();
    const room = await this.prisma.room.create({
      data: { ownerId: userId, name, inviteCode: newInviteCode(), members: { create: { userId } } },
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
                agentGrants: {
                  where: { tokens: { some: { revokedAt: null, expiresAt: { gt: new Date() } } } },
                  select: { profile: true },
                },
              },
            },
          },
          orderBy: { joinedAt: 'asc' },
        },
      },
    });
    return {
      id: room.id,
      name: room.name,
      invite_code: room.inviteCode,
      created_at: room.createdAt.toISOString(),
      members: room.members.map((m) => ({
        user_id: m.userId,
        display_name: m.user.displayName,
        ...(m.user.photo ? { photo_id: m.user.photo.id } : {}),
        ...(m.user.avatarColor ? { avatar_color: m.user.avatarColor } : {}),
        ...(m.user.agentGrants[0]
          ? { ai_profile: AiProfile.nullable().parse(m.user.agentGrants[0].profile) }
          : {}),
      })),
    };
  }

  /** Join with an invite code. Joining a room you are already in is a no-op. */
  async join(userId: string, inviteCode: string): Promise<RoomDetail> {
    if (isReviewer(userId)) throw new ForbiddenException();
    const room = await this.prisma.room.findUnique({ where: { inviteCode } });
    if (!room || reviewAccounts().some((account) => account.roomId === room.id))
      throw new NotFoundException('Invite code not found');
    await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, room.id);
      await tx.roomMember.upsert({
        where: { roomId_userId: { roomId: room.id, userId } },
        create: { roomId: room.id, userId },
        update: {},
      });
    });
    this.realtime.addMember(userId, room.id);
    return this.detail(userId, room.id);
  }

  async leave(userId: string, roomId: string, successorId?: string): Promise<void> {
    if (isReviewer(userId)) throw new ForbiddenException();
    await this.assertMember(userId, roomId);
    // Leaving deletes the owner's audit entries for this room at once (spec 018 A-03).
    await this.prisma.$transaction(async (tx) => {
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
    });
    // Spec 035: leaving a room immediately ends links and credentials bound to that room.
    const now = new Date();
    const boundLinks = await this.prisma.connectionLink.findMany({
      where: {
        userId,
        roomId,
        status: {
          in: ['issued', 'full_pending', 'full_approved', 'read_only_approved', 'full_claimed'],
        },
      },
      select: { id: true, grantId: true },
    });
    if (boundLinks.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        await tx.connectionLink.updateMany({
          where: { id: { in: boundLinks.map((l) => l.id) } },
          data: {
            status: 'revoked',
            revokedAt: now,
            claimKeyHash: null,
            requestCodeNonce: null,
            replyRefHash: null,
            replyExpiresAt: null,
          },
        });
        for (const link of boundLinks)
          if (link.grantId) await tx.agentGrant.deleteMany({ where: { id: link.grantId, userId } });
      });
    }
    this.audit.logRoomDeleted(userId, roomId);
    this.realtime.removeMember(userId, roomId);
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
