import { filterForScope, parseRoomPrivacySettings, resolveScope } from '@dadeul/privacy-guard';
import {
  type MentionAllHandoff,
  MentionAllHandoffEvent,
  type ReplyProgress,
} from '@dadeul/room-protocol';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RealtimeService } from './realtime.service.js';

/** Whether an owner's current privacy scope still lets them read an @모두 question. */
export async function canViewMentionAllNow(
  db: PrismaService,
  roomId: string,
  userId: string,
): Promise<boolean> {
  const member = await db.roomMember.findUnique({
    where: { roomId_userId: { roomId, userId } },
    select: { privacy: true, room: { select: { fullRoomForbidden: true } } },
  });
  if (!member) return false;
  const settings = parseRoomPrivacySettings({
    ...member.privacy,
    fullRoomConsentAt: member.privacy?.fullRoomConsentAt?.toISOString(),
  });
  const scope = resolveScope(settings, { fullRoomForbidden: member.room.fullRoomForbidden });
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
 * Revoke any handed-off @모두 work that the owner's current scope no longer allows, and tell the
 * owner's live UI to remove it. Called when privacy scope changes (spec 036 FR-002).
 */
export async function revokeHiddenMentionAllHandoffs(
  db: PrismaService,
  realtime: RealtimeService,
  roomId: string,
  now: Date,
  userId?: string,
): Promise<void> {
  const targets = await db.mentionAllTarget.findMany({
    where: {
      ...(userId ? { ownerId: userId } : {}),
      canView: true,
      status: { in: ['immediate', 'handoff'] },
      request: { roomId, expiresAt: { gt: now } },
    },
    include: {
      request: { select: { messageId: true } },
    },
  });
  if (targets.length === 0) return;
  const visibility = new Map<string, boolean>();
  for (const target of targets) {
    let canView = visibility.get(target.ownerId);
    if (canView === undefined) {
      canView = await canViewMentionAllNow(db, roomId, target.ownerId);
      visibility.set(target.ownerId, canView);
    }
    if (canView) continue;
    const closed = await db.mentionAllTarget.updateMany({
      where: { id: target.id, status: { in: ['immediate', 'handoff'] } },
      data: { status: 'closed' },
    });
    if (closed.count !== 1) continue;
    endHandoff(realtime, roomId, target.request.messageId, target.ownerId);
  }
}
