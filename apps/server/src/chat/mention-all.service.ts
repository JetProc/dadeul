import {
  filterForScope,
  isCardExpired,
  parseRoomPrivacySettings,
  resolveScope,
} from '@dadeul/privacy-guard';
import {
  type ChatMessage,
  type MentionAllHandoff,
  MentionAllHandoffEvent,
  type MentionAllNotice,
  MentionAllNoticeEvent,
  type MentionAllProgress,
  MentionAllProgressEvent,
  type ReplyProgress,
} from '@dadeul/room-protocol';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom } from '../privacy/privacy-settings.service.js';
import { toChatMessage } from './chat-room.js';
import { canViewMentionAllNow } from './mention-all-scope.js';
import { createHumanMessageRow } from './messages.service.js';
import { RealtimeService } from './realtime.service.js';

/** How long the immediate proxy answer is awaited (spec 036 FR-005). */
export const MENTION_ALL_IMMEDIATE_MS = 10 * 1000;
/** A whole @모두 request ends this long after the message was sent (FR-005). */
export const MENTION_ALL_WINDOW_MS = 5 * 60 * 1000;
const SWEEP_INTERVAL_MS = 250;

export const MENTION_ALL_NOTICE_TEXT: Record<MentionAllNotice['code'], string> = {
  no_targets: '이 방에 연결된 AI가 없어요',
  no_answers: '아직 도착한 답이 없어요',
  late: '답할 시간이 지났어요. 새로 불러 주세요',
};

export interface MentionAllCreated {
  message: ChatMessage;
  created: boolean;
  representativeOwnerId: string | null;
  targetOwnerIds: string[];
  expiresAt: Date;
}

export interface MentionAllHandoffView {
  message_id: string;
  provider: string;
  expires_at: string;
}

export type MentionAllAnswerCheck =
  | { ok: true; requestId: string; targetId: string }
  | {
      ok: false;
      reason:
        | 'expired'
        | 'late'
        | 'closed'
        | 'duplicate'
        | 'not_targeted'
        | 'connection_changed'
        | 'scope';
      rule: string;
    };

interface SnapshotTarget {
  ownerId: string;
  grantId: string;
  connectionVersion: number;
  provider: string;
  canView: boolean;
  immediateEligible: boolean;
}

/**
 * @모두 requests (spec 036). The original message, target list, connection versions and send time
 * are fixed in one transaction. Only ids, fixed notices and the original message reference are
 * stored; request and target rows are deleted five minutes after send (or with their room/original
 * message via Prisma cascade).
 */
@Injectable()
export class MentionAllService implements OnModuleDestroy {
  private readonly logger = new Logger('MentionAll');
  private timer: NodeJS.Timeout | undefined;
  private sweepChain: Promise<void> = Promise.resolve();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
  ) {}

  onModuleDestroy(): void {
    this.stopTimer();
  }

  /**
   * Create the human @모두 message and snapshot every connected target in the same transaction.
   * A repeated send with the same sender client id returns the existing message and never calls
   * an AI again. No per-owner state is sent to the sender: owners receive only their own state.
   */
  async createQuestion(
    roomId: string,
    requesterId: string,
    text: string,
    mentions: string[],
    clientId: string | undefined,
    auth?: AuthUser,
  ): Promise<MentionAllCreated | null> {
    const now = this.clock.now();
    try {
      const outcome = await this.prisma.$transaction(async (tx) => {
        await lockRoom(tx, roomId);
        await this.gate.assertAccountGate(tx, requesterId, now, {
          ...(auth ? { auth } : {}),
          roomId,
        });
        const member = await tx.roomMember.findUnique({
          where: { roomId_userId: { roomId, userId: requesterId } },
          select: { userId: true },
        });
        if (!member) return null;
        if (clientId !== undefined) {
          const duplicate = await tx.message.findFirst({
            where: {
              roomId,
              userId: requesterId,
              authorKind: 'human',
              mentionAll: true,
              clientId,
            },
            include: { mentionAllRequest: { include: { targets: true } } },
          });
          if (duplicate) {
            const request = duplicate.mentionAllRequest;
            const rep = request?.representativeTargetId
              ? request.targets.find((t) => t.id === request.representativeTargetId)
              : undefined;
            return {
              message: toChatMessage(duplicate, clientId),
              created: false,
              representativeOwnerId: rep?.ownerId ?? null,
              targetOwnerIds: request?.targets.map((t) => t.ownerId) ?? [],
              expiresAt: request?.expiresAt ?? now,
              snapshot: [] as SnapshotTarget[],
            };
          }
        }
        const room = await tx.room.findUnique({
          where: { id: roomId },
          select: { fullRoomForbidden: true },
        });
        if (!room) return null;
        const stored = await createHumanMessageRow(tx, {
          roomId,
          userId: requesterId,
          text,
          mentions,
          mentionAll: true,
          clientId: clientId ?? null,
        });
        const snapshot = await this.snapshotTargets(tx, roomId, now, room.fullRoomForbidden);
        const expiresAt = new Date(now.getTime() + MENTION_ALL_WINDOW_MS);
        const request = await tx.mentionAllRequest.create({
          data: {
            roomId,
            messageId: stored.id,
            requesterId,
            createdAt: now,
            expiresAt,
          },
        });
        const targets: {
          id: string;
          ownerId: string;
          immediateEligible: boolean;
          createdAt: Date;
        }[] = [];
        for (const target of snapshot) {
          const row = await tx.mentionAllTarget.create({
            data: {
              requestId: request.id,
              ownerId: target.ownerId,
              grantId: target.grantId,
              connectionVersion: target.connectionVersion,
              provider: target.provider,
              canView: target.canView,
              status: 'handoff',
              createdAt: now,
            },
          });
          targets.push({
            id: row.id,
            ownerId: target.ownerId,
            immediateEligible: target.immediateEligible,
            createdAt: row.createdAt,
          });
        }
        const candidates = targets
          .filter((t) => t.immediateEligible)
          .sort(
            (a, b) =>
              a.createdAt.getTime() - b.createdAt.getTime() ||
              (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
          );
        const representative = candidates[0];
        if (representative) {
          await tx.mentionAllTarget.update({
            where: { id: representative.id },
            data: { status: 'immediate' },
          });
          await tx.mentionAllRequest.update({
            where: { id: request.id },
            data: { representativeTargetId: representative.id },
          });
        }
        for (const target of snapshot) {
          if (target.canView)
            await this.audit.record(
              {
                kind: 'mention_all_delivery',
                messageId: stored.id,
                stage: target.ownerId === representative?.ownerId ? 'immediate' : 'handoff',
                roomId,
                ownerId: target.ownerId,
                answerer: 'agent',
              },
              tx,
            );
          else
            await this.audit.record(
              {
                kind: 'denied',
                action: 'read',
                rule: 'scope',
                roomId,
                ownerId: target.ownerId,
                answerer: 'agent',
              },
              tx,
            );
        }
        return {
          message: toChatMessage(stored, clientId),
          created: true,
          representativeOwnerId: representative?.ownerId ?? null,
          targetOwnerIds: targets.map((t) => t.ownerId),
          expiresAt,
          snapshot,
        };
      });
      if (!outcome) return null;
      if (!outcome.created) return outcome;
      this.realtime.broadcast(outcome.message);
      this.startTimer();
      await this.announceCreated(outcome);
      return outcome;
    } catch (error) {
      if (isUniqueViolation(error) && clientId !== undefined) {
        const existing = await this.prisma.message.findFirst({
          where: { roomId, userId: requesterId, authorKind: 'human', mentionAll: true, clientId },
          include: { mentionAllRequest: { include: { targets: true } } },
        });
        if (existing) {
          const request = existing.mentionAllRequest;
          return {
            message: toChatMessage(existing, clientId),
            created: false,
            representativeOwnerId: null,
            targetOwnerIds: request?.targets.map((t) => t.ownerId) ?? [],
            expiresAt: request?.expiresAt ?? now,
          };
        }
      }
      throw error;
    }
  }

  /** The sender's current allowed handoffs in one room, rechecked against connection snapshot. */
  async listHandoffs(userId: string, roomId: string): Promise<MentionAllHandoffView[]> {
    if (!(await canViewMentionAllNow(this.prisma, roomId, userId))) return [];
    const now = this.clock.now();
    const requests = await this.prisma.mentionAllRequest.findMany({
      where: {
        roomId,
        expiresAt: { gt: now },
        targets: { some: { ownerId: userId, canView: true, status: 'handoff' } },
      },
      include: { targets: { where: { ownerId: userId } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const grant = await this.prisma.agentGrant.findUnique({
      where: { userId },
      select: { id: true, provider: true, createdAt: true },
    });
    const member = await this.prisma.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId } },
      select: { userId: true },
    });
    if (!grant || !member) return [];
    const views: MentionAllHandoffView[] = [];
    for (const request of requests) {
      const target = request.targets[0];
      if (
        !target ||
        !target.canView ||
        target.status !== 'handoff' ||
        target.grantId !== grant.id ||
        target.connectionVersion !== grantVersion(grant.createdAt) ||
        target.provider !== grant.provider
      )
        continue;
      views.push({
        message_id: request.messageId,
        provider: target.provider,
        expires_at: request.expiresAt.toISOString(),
      });
    }
    return views;
  }

  /**
   * Recheck everything before an answer is posted: original request still live, target still
   * an eligible member of this connection version, not already answered and within its window.
   */
  async validateAnswer(
    tx: Prisma.TransactionClient,
    input: {
      roomId: string;
      messageId: string;
      ownerId: string;
      authorKind: 'proxy' | 'agent';
      now: Date;
    },
  ): Promise<MentionAllAnswerCheck> {
    const request = await tx.mentionAllRequest.findFirst({
      where: { roomId: input.roomId, messageId: input.messageId },
      include: { targets: { where: { ownerId: input.ownerId } } },
    });
    if (!request) return { ok: false, reason: 'expired', rule: 'expired' };
    if (request.expiresAt <= input.now) return { ok: false, reason: 'expired', rule: 'expired' };
    if (
      input.authorKind === 'proxy' &&
      input.now.getTime() >= request.createdAt.getTime() + MENTION_ALL_IMMEDIATE_MS
    )
      return { ok: false, reason: 'late', rule: 'late' };
    const target = request.targets[0];
    if (!target) return { ok: false, reason: 'not_targeted', rule: 'not_targeted' };
    if (!target.canView) return { ok: false, reason: 'scope', rule: 'scope' };
    if (target.status === 'answered' || target.status === 'closed')
      return { ok: false, reason: 'closed', rule: target.status };
    const member = await tx.roomMember.findUnique({
      where: { roomId_userId: { roomId: input.roomId, userId: input.ownerId } },
      select: {
        userId: true,
        privacy: true,
        room: { select: { fullRoomForbidden: true } },
      },
    });
    if (!member) return { ok: false, reason: 'closed', rule: 'left_room' };
    if (
      !target.grantId ||
      !(await this.gate.canAccessAgentRoom(tx, input.ownerId, input.roomId, input.now, {
        grantId: target.grantId,
      }))
    )
      return { ok: false, reason: 'connection_changed', rule: 'connection_changed' };
    const settings = parseRoomPrivacySettings({
      ...member.privacy,
      fullRoomConsentAt: member.privacy?.fullRoomConsentAt?.toISOString(),
    });
    const scope = resolveScope(settings, { fullRoomForbidden: member.room.fullRoomForbidden });
    const visible = filterForScope(
      [{ kind: 'chat' as const, mentions: [], mentionAll: true }],
      scope,
      { userId: input.ownerId, agentId: input.ownerId },
    );
    if (visible.length === 0) return { ok: false, reason: 'scope', rule: 'scope' };
    const grant = await tx.agentGrant.findUnique({
      where: { userId: input.ownerId },
      select: { id: true, provider: true, createdAt: true },
    });
    if (
      !grant ||
      grant.id !== target.grantId ||
      grantVersion(grant.createdAt) !== target.connectionVersion ||
      grant.provider !== target.provider
    )
      return { ok: false, reason: 'connection_changed', rule: 'connection_changed' };
    const duplicate = await tx.message.findFirst({
      where: { roomId: input.roomId, bundleId: input.messageId, userId: input.ownerId },
      select: { id: true },
    });
    if (duplicate) return { ok: false, reason: 'duplicate', rule: 'duplicate' };
    return { ok: true, requestId: request.id, targetId: target.id };
  }

  /** Mark an immediate representative as handed off after its 10-second window or failure. */
  async markHandoff(messageId: string, ownerId: string): Promise<void> {
    const request = await this.prisma.mentionAllRequest.findUnique({
      where: { messageId },
      include: { targets: { where: { ownerId } } },
    });
    if (!request) return;
    const target = request.targets[0];
    if (!target) return;
    const updated = await this.prisma.mentionAllTarget.updateMany({
      where: { id: target.id, status: 'immediate' },
      data: { status: 'handoff' },
    });
    if (updated.count !== 1 || !target.canView) return;
    if (!(await canViewMentionAllNow(this.prisma, request.roomId, ownerId))) {
      await this.prisma.mentionAllTarget.updateMany({
        where: { id: target.id, status: 'handoff' },
        data: { status: 'closed' },
      });
      await this.sendOwnerProgress(request.roomId, messageId, ownerId, 'done');
      await this.sendHandoff(request.roomId, messageId, ownerId, false);
      return;
    }
    await this.sendOwnerProgress(request.roomId, messageId, ownerId, 'handoff');
    await this.sendHandoff(
      request.roomId,
      messageId,
      ownerId,
      true,
      target.provider ?? undefined,
      request.expiresAt,
    );
  }

  /** A limit/refusal closes that owner's target; it is not retried. */
  async closeTarget(
    messageId: string,
    ownerId: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const request = await db.mentionAllRequest.findUnique({
      where: { messageId },
      include: { targets: { where: { ownerId } } },
    });
    if (!request) return;
    const target = request.targets[0];
    if (!target) return;
    const updated = await db.mentionAllTarget.updateMany({
      where: { id: target.id, status: { in: ['immediate', 'handoff'] } },
      data: { status: 'closed' },
    });
    if (updated.count === 1) {
      await this.sendOwnerProgress(request.roomId, messageId, ownerId, 'done');
      await this.sendHandoff(request.roomId, messageId, ownerId, false);
    }
  }

  /** Mark the target answered inside the posting transaction. */
  async markAnswered(
    tx: Prisma.TransactionClient,
    messageId: string,
    ownerId: string,
    answerId: string,
  ): Promise<void> {
    const request = await tx.mentionAllRequest.findUnique({
      where: { messageId },
      select: { id: true, roomId: true },
    });
    if (!request) return;
    const updated = await tx.mentionAllTarget.updateMany({
      where: { requestId: request.id, ownerId },
      data: { status: 'answered', answeredMessageId: answerId },
    });
    if (updated.count === 1) {
      await this.sendOwnerProgress(request.roomId, messageId, ownerId, 'done');
      await this.sendHandoff(request.roomId, messageId, ownerId, false);
    }
  }

  /** Send a fixed owner/sender-only notice through the user room (all devices). */
  async notify(
    userId: string,
    roomId: string,
    messageId: string,
    code: MentionAllNotice['code'],
  ): Promise<void> {
    this.realtime.emitToUser(userId, MentionAllNoticeEvent, {
      room_id: roomId,
      message_id: messageId,
      code,
      text: MENTION_ALL_NOTICE_TEXT[code],
    } satisfies MentionAllNotice);
  }

  /** Owner-only per-owner status; never sent to the question's sender. */
  async sendOwnerProgress(
    roomId: string,
    messageId: string,
    ownerId: string,
    stage: ReplyProgress['stage'],
  ): Promise<void> {
    const progress: ReplyProgress = {
      roomId,
      requestId: messageId,
      ownerId,
      stage,
    };
    this.realtime.emitToUser(ownerId, 'mention.progress', progress);
  }

  /** Owner-only handoff availability; absent when the server does not allow it. */
  async sendHandoff(
    roomId: string,
    messageId: string,
    ownerId: string,
    available: boolean,
    provider?: string,
    expiresAt?: Date,
  ): Promise<void> {
    const payload: MentionAllHandoff = {
      room_id: roomId,
      message_id: messageId,
      available,
      ...(available && provider ? { provider } : {}),
      ...(available && expiresAt ? { expires_at: expiresAt.toISOString() } : {}),
    };
    this.realtime.emitToUser(ownerId, MentionAllHandoffEvent, payload);
  }

  /** Sender-only aggregate progress (count only, no per-owner state). */
  async refreshProgress(messageId: string): Promise<void> {
    try {
      const request = await this.prisma.mentionAllRequest.findUnique({
        where: { messageId },
        include: { targets: { select: { canView: true, status: true } } },
      });
      if (!request) return;
      const visible = request.targets.filter((t) => t.canView);
      const pending = visible.filter(
        (t) => t.status !== 'answered' && t.status !== 'closed',
      ).length;
      const payload: MentionAllProgress = {
        room_id: request.roomId,
        message_id: messageId,
        pending,
        done: pending === 0,
      };
      this.realtime.emitToUser(request.requesterId, MentionAllProgressEvent, payload);
    } catch (error) {
      this.logger.warn(`progress failed: ${(error as Error).name}`);
    }
  }

  /**
   * Expire finished requests, switch a silent representative to handoff after 10 seconds, and
   * retract handoff for every affected owner. Also runs lazily on history/send and on a short
   * timer while any request is active.
   */
  sweepDue(): Promise<void> {
    this.sweepChain = this.sweepChain.then(
      () => this.runSweep(),
      () => this.runSweep(),
    );
    return this.sweepChain;
  }

  private async runSweep(): Promise<void> {
    try {
      const now = this.clock.now();
      const expired = await this.prisma.mentionAllRequest.findMany({
        where: { expiresAt: { lte: now } },
        include: {
          targets: {
            select: { ownerId: true, canView: true, provider: true, status: true },
          },
        },
      });
      for (const request of expired) {
        const answers = await this.prisma.message.count({
          where: {
            roomId: request.roomId,
            bundleId: request.messageId,
            authorKind: { in: ['proxy', 'agent'] },
          },
        });
        const deleted = await this.prisma.$transaction(async (tx) => {
          const result = await tx.mentionAllRequest.deleteMany({
            where: { id: request.id, expiresAt: { lte: now } },
          });
          return result.count === 1;
        });
        if (!deleted) continue;
        for (const target of request.targets) {
          if (!target.canView) continue;
          await this.sendOwnerProgress(request.roomId, request.messageId, target.ownerId, 'done');
          await this.sendHandoff(request.roomId, request.messageId, target.ownerId, false);
        }
        this.realtime.emitToUser(request.requesterId, MentionAllProgressEvent, {
          room_id: request.roomId,
          message_id: request.messageId,
          pending: 0,
          done: true,
        } satisfies MentionAllProgress);
        if (answers === 0 && request.targets.length > 0)
          await this.notify(request.requesterId, request.roomId, request.messageId, 'no_answers');
      }
      const live = await this.prisma.mentionAllRequest.findMany({
        where: { expiresAt: { gt: now }, representativeTargetId: { not: null } },
        select: {
          roomId: true,
          messageId: true,
          createdAt: true,
          expiresAt: true,
          representativeTargetId: true,
        },
      });
      for (const request of live) {
        if (!request.representativeTargetId) continue;
        if (now.getTime() < request.createdAt.getTime() + MENTION_ALL_IMMEDIATE_MS) continue;
        const target = await this.prisma.mentionAllTarget.findUnique({
          where: { id: request.representativeTargetId },
          select: { id: true, ownerId: true, status: true, canView: true, provider: true },
        });
        if (!target || target.status !== 'immediate') continue;
        const updated = await this.prisma.mentionAllTarget.updateMany({
          where: { id: target.id, status: 'immediate' },
          data: { status: 'handoff' },
        });
        if (updated.count !== 1 || !target.canView) continue;
        if (!(await canViewMentionAllNow(this.prisma, request.roomId, target.ownerId))) {
          await this.prisma.mentionAllTarget.updateMany({
            where: { id: target.id, status: 'handoff' },
            data: { status: 'closed' },
          });
          await this.sendOwnerProgress(request.roomId, request.messageId, target.ownerId, 'done');
          await this.sendHandoff(request.roomId, request.messageId, target.ownerId, false);
          continue;
        }
        await this.sendOwnerProgress(request.roomId, request.messageId, target.ownerId, 'handoff');
        await this.sendHandoff(
          request.roomId,
          request.messageId,
          target.ownerId,
          true,
          target.provider ?? undefined,
          request.expiresAt,
        );
      }
      const remaining = await this.prisma.mentionAllRequest.count({
        where: { expiresAt: { gt: now } },
      });
      if (remaining === 0) this.stopTimer();
    } catch (error) {
      this.logger.warn(`sweep failed: ${(error as Error).name}`);
    }
  }

  private async snapshotTargets(
    tx: Prisma.TransactionClient,
    roomId: string,
    now: Date,
    fullRoomForbidden: boolean,
  ): Promise<SnapshotTarget[]> {
    const members = await tx.roomMember.findMany({
      where: { roomId },
      orderBy: { userId: 'asc' },
      select: {
        userId: true,
        privacy: true,
        user: {
          select: {
            agentGrants: {
              where: { tokens: { some: { revokedAt: null, expiresAt: { gt: now } } } },
              select: { id: true, provider: true, createdAt: true },
              take: 1,
            },
          },
        },
      },
    });
    const snapshot: SnapshotTarget[] = [];
    for (const member of members) {
      const grant = member.user.agentGrants[0];
      if (!grant) continue;
      if (
        !(await this.gate.canAccessAgentRoom(tx, member.userId, roomId, now, { grantId: grant.id }))
      )
        continue;
      const settings = parseRoomPrivacySettings({
        ...member.privacy,
        fullRoomConsentAt: member.privacy?.fullRoomConsentAt?.toISOString(),
      });
      const scope = resolveScope(settings, { fullRoomForbidden });
      const canView =
        filterForScope([{ kind: 'chat' as const, mentions: [], mentionAll: true }], scope, {
          userId: member.userId,
          agentId: member.userId,
        }).length > 0;
      const card = await tx.delegationCard.findUnique({
        where: { roomId_userId: { roomId, userId: member.userId } },
        select: { publicPart: true, validUntil: true },
      });
      const publicInfo = Boolean(
        card?.validUntil &&
          !isCardExpired({ valid_until: card.validUntil.toISOString() }, now) &&
          hasPublicInfo(card.publicPart),
      );
      snapshot.push({
        ownerId: member.userId,
        grantId: grant.id,
        connectionVersion: grantVersion(grant.createdAt),
        provider: grant.provider,
        canView,
        immediateEligible: canView && publicInfo,
      });
    }
    return snapshot;
  }

  private async announceCreated(outcome: MentionAllCreated): Promise<void> {
    const message = outcome.message;
    const request = await this.prisma.mentionAllRequest.findUnique({
      where: { messageId: message.id },
      include: { targets: true },
    });
    if (!request) return;
    if (request.targets.length === 0)
      await this.notify(request.requesterId, request.roomId, request.messageId, 'no_targets');
    const visible = request.targets.filter((t) => t.canView);
    for (const target of visible) {
      const isRep = target.ownerId === outcome.representativeOwnerId;
      await this.sendOwnerProgress(
        request.roomId,
        request.messageId,
        target.ownerId,
        isRep ? 'thinking' : 'handoff',
      );
      if (!isRep)
        await this.sendHandoff(
          request.roomId,
          request.messageId,
          target.ownerId,
          true,
          target.provider ?? undefined,
          request.expiresAt,
        );
    }
    this.realtime.emitToUser(request.requesterId, MentionAllProgressEvent, {
      room_id: request.roomId,
      message_id: request.messageId,
      pending: visible.length,
      done: visible.length === 0,
    } satisfies MentionAllProgress);
  }

  private startTimer(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.sweepDue(), SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  private stopTimer(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }
}

function hasPublicInfo(publicPart: unknown): boolean {
  if (!publicPart || typeof publicPart !== 'object' || Array.isArray(publicPart)) return false;
  return Object.keys(publicPart).some((key) => key !== 'room_id' && key !== 'valid_until');
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'P2002';
}

/** Connection version without a separate column: a replacement creates a new grant row/time. */
function grantVersion(createdAt: Date): number {
  return Math.floor(createdAt.getTime() / 1000);
}
