import {
  filterForScope,
  parseRoomPrivacySettings,
  resolveScope,
  type VisibilityScope,
} from '@dadeul/privacy-guard';
import {
  type MentionAllHandoff,
  MentionAllHandoffEvent,
  type ReplyProgress,
} from '@dadeul/room-protocol';
import type { Prisma, RoomPrivacySetting } from '../generated/prisma/client.js';
import type { RealtimeService } from './realtime.service.js';

/** The member's effective read scope, from the stored settings and the room policy. */
export function memberScope(
  privacy: RoomPrivacySetting | null,
  fullRoomForbidden: boolean,
): VisibilityScope {
  const settings = parseRoomPrivacySettings({
    ...privacy,
    fullRoomConsentAt: privacy?.fullRoomConsentAt?.toISOString(),
  });
  return resolveScope(settings, { fullRoomForbidden });
}

/** Connection version without a separate column: a replacement creates a new grant row/time. */
export function grantVersion(createdAt: Date): number {
  return Math.floor(createdAt.getTime() / 1000);
}

/** Whether the @모두 question was given to this very connection, and the owner could see it. */
export function isCurrentTarget(
  target: {
    canView: boolean;
    grantId: string | null;
    connectionVersion: number | null;
    provider: string | null;
  },
  grant: { id: string; provider: string; createdAt: Date },
): boolean {
  return (
    target.canView &&
    target.grantId === grant.id &&
    target.connectionVersion === grantVersion(grant.createdAt) &&
    target.provider === grant.provider
  );
}

/** Whether an owner's current privacy scope still lets them read an @모두 question. */
export async function canViewMentionAllNow(
  db: Prisma.TransactionClient,
  roomId: string,
  userId: string,
): Promise<boolean> {
  const member = await db.roomMember.findUnique({
    where: { roomId_userId: { roomId, userId } },
    select: { privacy: true, room: { select: { fullRoomForbidden: true } } },
  });
  if (!member) return false;
  const scope = memberScope(member.privacy, member.room.fullRoomForbidden);
  return (
    filterForScope([{ kind: 'chat' as const, mentions: [], mentionAll: true }], scope, {
      userId,
      agentId: userId,
    }).length > 0
  );
}

/** Only affect work owned by this member in this room. The caller holds the room lock. */
export async function closeRoomHandoffs(
  tx: Prisma.TransactionClient,
  roomId: string,
  ownerId: string,
): Promise<string[]> {
  const open = await tx.mentionAllTarget.findMany({
    where: { ownerId, status: { in: ['immediate', 'handoff'] }, request: { roomId } },
    select: { id: true, canView: true, request: { select: { messageId: true } } },
  });
  if (!open.length) return [];
  const closed = await tx.mentionAllTarget.updateManyAndReturn({
    where: { id: { in: open.map((t) => t.id) }, status: { in: ['immediate', 'handoff'] } },
    data: { status: 'closed' },
    select: { id: true },
  });
  const ids = new Set(closed.map((t) => t.id));
  return open.filter((t) => t.canView && ids.has(t.id)).map((t) => t.request.messageId);
}

export function endHandoff(
  realtime: RealtimeService,
  roomId: string,
  messageId: string,
  ownerId: string,
) {
  realtime.emitToUser(ownerId, 'mention.progress', {
    roomId,
    requestId: messageId,
    ownerId,
    stage: 'done',
  } satisfies ReplyProgress);
  realtime.emitToUser(ownerId, MentionAllHandoffEvent, {
    room_id: roomId,
    message_id: messageId,
    available: false,
  } satisfies MentionAllHandoff);
}

/**
 * Close any handed-off @모두 work that the owner's scope no longer allows (spec 036 FR-002). Call in
 * the transaction that changes the scope, under the room lock, and `endHandoff` each result after
 * it commits.
 */
export async function closeHiddenMentionAllHandoffs(
  tx: Prisma.TransactionClient,
  roomId: string,
  now: Date,
  userId?: string,
): Promise<{ messageId: string; ownerId: string }[]> {
  const targets = await tx.mentionAllTarget.findMany({
    where: {
      ...(userId ? { ownerId: userId } : {}),
      canView: true,
      status: { in: ['immediate', 'handoff'] },
      request: { roomId, expiresAt: { gt: now } },
    },
    select: { id: true, ownerId: true, request: { select: { messageId: true } } },
  });
  const visibility = new Map<string, boolean>();
  const ended: { messageId: string; ownerId: string }[] = [];
  for (const target of targets) {
    let canView = visibility.get(target.ownerId);
    if (canView === undefined) {
      canView = await canViewMentionAllNow(tx, roomId, target.ownerId);
      visibility.set(target.ownerId, canView);
    }
    if (canView) continue;
    const closed = await tx.mentionAllTarget.updateMany({
      where: { id: target.id, status: { in: ['immediate', 'handoff'] } },
      data: { status: 'closed' },
    });
    if (closed.count === 1)
      ended.push({ messageId: target.request.messageId, ownerId: target.ownerId });
  }
  return ended;
}
