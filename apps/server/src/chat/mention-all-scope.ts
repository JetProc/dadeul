import { filterForScope, parseRoomPrivacySettings, resolveScope } from '@dadeul/privacy-guard';
import {
  type MentionAllHandoff,
  MentionAllHandoffEvent,
  type MentionAllProgress,
  MentionAllProgressEvent,
  type ReplyProgress,
} from '@dadeul/room-protocol';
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

/**
 * Progress for the sender of an @모두 question. Only whether any AI is still being asked: the exact
 * number would let the sender work out a member's room permission (spec 046), most plainly in a
 * room of two.
 */
export function senderProgress(
  roomId: string,
  messageId: string,
  waiting: boolean,
): MentionAllProgress {
  return { room_id: roomId, message_id: messageId, pending: waiting ? 1 : 0, done: !waiting };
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
      request: { select: { id: true, roomId: true, messageId: true, requesterId: true } },
    },
  });
  if (targets.length === 0) return;
  const visibility = new Map<string, boolean>();
  const affected = new Map<string, { roomId: string; messageId: string; requesterId: string }>();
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
    const progress: ReplyProgress = {
      roomId: target.request.roomId,
      requestId: target.request.messageId,
      ownerId: target.ownerId,
      stage: 'done',
    };
    realtime.emitToUser(target.ownerId, 'mention.progress', progress);
    const handoff: MentionAllHandoff = {
      room_id: target.request.roomId,
      message_id: target.request.messageId,
      available: false,
    };
    realtime.emitToUser(target.ownerId, MentionAllHandoffEvent, handoff);
    affected.set(target.requestId, {
      roomId: target.request.roomId,
      messageId: target.request.messageId,
      requesterId: target.request.requesterId,
    });
  }
  for (const request of affected.values()) {
    const remaining = await db.mentionAllTarget.findMany({
      where: { request: { messageId: request.messageId, roomId: request.roomId } },
      select: { canView: true, status: true },
    });
    const waiting = remaining.some(
      (t) => t.canView && t.status !== 'answered' && t.status !== 'closed',
    );
    realtime.emitToUser(
      request.requesterId,
      MentionAllProgressEvent,
      senderProgress(request.roomId, request.messageId, waiting),
    );
  }
}
