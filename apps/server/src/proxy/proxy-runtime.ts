import {
  isCardExpired,
  type PrivateCard,
  type PublicCard,
  pickRepresentative,
} from '@dadeul/privacy-guard';
import type { ChatMessage } from '@dadeul/room-protocol';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { MentionAllService } from '../chat/mention-all.service.js';
import { MessagesService } from '../chat/messages.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SchedulingService } from '../scheduling/scheduling.service.js';
import { PROXY_MODEL, type ProxyModel, ProxyModelError } from './proxy-model.js';

type Progress = (
  ownerId: string,
  stage: import('@dadeul/room-protocol').ReplyProgress['stage'],
) => void;
/** Model calls allowed per room per day (spec 015 P-03). */
export const PROXY_DAILY_LIMIT = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Fixed server notices. Not model output, so not checked by the output filter. */
export const PROXY_NOTICE = {
  noCard: (name: string) => `${name}의 AI가 아직 확인하지 않았어요`,
  noModel: '지금은 AI가 답할 수 없어요',
  later: '잠시 후 다시 확인할게요',
  checking: (name: string) => `${name}의 AI가 확인 중이에요`,
  askOwner: (name: string) => `${name}에게 직접 확인이 필요해요`,
} as const;

/** Words that make an answer about confirming or booking (spec 015 P-01, deterministic). */
const CONFIRM_WORDS = /확정|예약|등록|결제|confirm|book/i;

/** Map a confirmation phrase to the external action kind it actually asks to approve. */
function approvalKindFor(text: string): 'calendar.add' | 'reservation' | 'payment' {
  if (/결제|payment/i.test(text)) return 'payment';
  if (/예약|book/i.test(text)) return 'reservation';
  return 'calendar.add';
}

/**
 * Proxies answer in the room for mentioned members from their public card part only (spec 015).
 * Order: pick one proxy (012 D-29) → conversation order (012) → card → standing rules →
 * daily limit → model → output filter (011) → store and send.
 */
@Injectable()
export class ProxyRuntime {
  private readonly logger = new Logger('ProxyRuntime');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MessagesService) private readonly messages: MessagesService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SchedulingService) private readonly scheduling: SchedulingService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(MentionAllService) private readonly mentionAll: MentionAllService,
    @Optional()
    @Inject(PROXY_MODEL)
    private readonly model: ProxyModel | null = null,
  ) {}

  /**
   * Pick one proxy representative (012 D-29 a): mentioned members whose card is valid first,
   * deterministic owner id tie-break. Falls back to a mentioned member so the existing
   * "not confirmed yet" notice is posted once when nobody has a card.
   */
  async chooseRepresentative(
    roomId: string,
    targets: readonly string[],
    askerId: string | null,
  ): Promise<string | null> {
    const mentioned = [...new Set(targets)].filter((id) => id !== askerId).sort();
    if (mentioned.length === 0) return null;
    const cards = await this.prisma.delegationCard.findMany({
      where: { roomId, userId: { in: mentioned }, validUntil: { gt: this.clock.now() } },
      select: { userId: true },
    });
    const eligible = new Set(cards.map((card) => card.userId));
    const pool = mentioned.filter((id) => eligible.has(id));
    return pickRepresentative(
      (pool.length > 0 ? pool : mentioned).map((ownerId) => ({ ownerId })),
      { mentions: mentioned },
    );
  }

  /** Called after a person's message is stored and sent. Never throws. */
  async onHumanMessage(message: ChatMessage, progress?: Progress): Promise<void> {
    let owner: string | null = null;
    let completed = false;
    const update: Progress = (id, stage) => {
      if (stage === 'done') completed = true;
      progress?.(id, stage);
    };
    try {
      owner = await this.chooseRepresentative(message.room_id, message.mentions, message.user_id);
      await this.answer(message, owner, update);
    } catch {
      this.logger.error(
        JSON.stringify({
          event: 'proxy.failed',
          room_id: message.room_id,
          message_id: message.id,
        }),
      );
    } finally {
      if (owner && !completed) progress?.(owner, 'failed');
    }
  }

  private async answer(
    trigger: ChatMessage,
    ownerId: string | null,
    progress: Progress,
  ): Promise<void> {
    if (trigger.author_kind !== 'human' || trigger.user_id === null || !ownerId) return;
    const roomId = trigger.room_id;
    const bot = {
      roomId,
      userId: ownerId,
      authorKind: 'proxy' as const,
      text: '',
      replyToId: trigger.id,
    };
    if (await this.messages.refuseByOrder({ ...bot })) return;

    progress?.(ownerId, 'reading');
    const [room, owner, author, card] = await Promise.all([
      this.prisma.room.findUnique({
        where: { id: roomId },
        select: { name: true },
      }),
      this.prisma.user.findUnique({
        where: { id: ownerId },
        select: { displayName: true },
      }),
      this.prisma.user.findUnique({
        where: { id: trigger.user_id },
        select: { displayName: true },
      }),
      this.prisma.delegationCard.findUnique({
        where: { roomId_userId: { roomId, userId: ownerId } },
        select: {
          publicPart: true,
          privatePart: true,
          validUntil: true,
          updatedAt: true,
        },
      }),
    ]);
    if (!room) return;
    const ownerName = owner?.displayName ?? '구성원';
    const now = this.clock.now();
    if (!card || isCardExpired({ valid_until: card.validUntil.toISOString() }, now)) {
      return this.notice(roomId, PROXY_NOTICE.noCard(ownerName));
    }
    // Standing rules are never read by the model; with any rule, confirmation talk becomes an
    // owner-only pending approval request (spec 015 US3.1, P-01 a, spec 012 FR-001).
    const rules = (card.privatePart as unknown as PrivateCard).standing_rules ?? [];
    if (rules.length > 0 && CONFIRM_WORDS.test(trigger.text)) {
      await this.scheduling.askApprovalForAgent(ownerId, {
        action: {
          kind: approvalKindFor(trigger.text),
          room_id: roomId,
          summary: `${ownerName} 확인 필요: ${trigger.text}`.slice(0, 300),
          ...(trigger.request_id ? { request_id: trigger.request_id } : {}),
        },
      });
      return this.notice(roomId, PROXY_NOTICE.askOwner(ownerName));
    }
    if (!this.model) return this.notice(roomId, PROXY_NOTICE.noModel);
    if ((await this.callsToday(roomId, now)) >= PROXY_DAILY_LIMIT) {
      return this.notice(roomId, PROXY_NOTICE.later);
    }

    const publicCard = card.publicPart as unknown as PublicCard;
    // What the model sees, by reference (018): the trigger and the card version.
    await this.audit.record({
      kind: 'proxy_input',
      messageIds: [trigger.id],
      cardVersion: card.updatedAt.toISOString(),
      roomId,
      ownerId,
      answerer: 'proxy',
    });
    let text: string;
    try {
      progress?.(ownerId, 'writing');
      text = await this.model.reply({
        ownerName,
        roomName: room.name,
        publicCard,
        trigger: {
          authorName: author?.displayName ?? '구성원',
          text: trigger.text,
        },
      });
    } catch (err) {
      // Status and provider error code only, so 400/404 setup errors can be diagnosed.
      const reason =
        err instanceof ProxyModelError
          ? { status: err.status, code: err.code }
          : { error: err instanceof Error ? err.name : 'unknown' };
      this.logger.warn(
        JSON.stringify({
          event: 'proxy.model_failed',
          room_id: roomId,
          ...reason,
        }),
      );
      return this.notice(roomId, PROXY_NOTICE.later);
    }
    const result = await this.messages.post({ ...bot, text });
    if (result.status === 'posted' || result.status === 'held') progress(ownerId, 'done');
    if (result.status === 'discarded') return this.notice(roomId, PROXY_NOTICE.checking(ownerName));
  }

  private async denyMentionAll(roomId: string, ownerId: string, rule: string): Promise<void> {
    try {
      await this.audit.record({
        kind: 'denied',
        action: 'post',
        rule,
        roomId,
        ownerId,
        answerer: 'proxy',
      });
    } catch {
      this.logger.warn(
        JSON.stringify({ event: 'proxy.mention_all_audit_failed', room_id: roomId }),
      );
    }
  }

  /**
   * Immediate representative answer for an @모두 question (spec 036). It runs only within the
   * 10-second window, never posts a public refusal/card/limit notice, and opens the owner's
   * handoff path instead on any failure or late result.
   */
  async onMentionAll(trigger: ChatMessage, ownerId: string, progress?: Progress): Promise<void> {
    let settled = false;
    const finish = (stage: 'done' | 'handoff') => {
      if (settled) return;
      settled = true;
      progress?.(ownerId, stage);
    };
    try {
      await this.answerMentionAll(trigger, ownerId, progress, finish);
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'proxy.mention_all_failed',
          room_id: trigger.room_id,
          message_id: trigger.id,
        }),
      );
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      finish('handoff');
    }
  }

  private async answerMentionAll(
    trigger: ChatMessage,
    ownerId: string,
    progress: Progress | undefined,
    finish: (stage: 'done' | 'handoff') => void,
  ): Promise<void> {
    if (trigger.author_kind !== 'human' || trigger.user_id === null) return;
    const roomId = trigger.room_id;
    const bot = {
      roomId,
      userId: ownerId,
      authorKind: 'proxy' as const,
      text: '',
      bundleId: trigger.id,
    };
    const refused = await this.messages.refuseByOrder({ ...bot });
    if (refused) {
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      finish('handoff');
      return;
    }
    progress?.(ownerId, 'reading');
    const [room, owner, author, card] = await Promise.all([
      this.prisma.room.findUnique({ where: { id: roomId }, select: { name: true } }),
      this.prisma.user.findUnique({ where: { id: ownerId }, select: { displayName: true } }),
      this.prisma.user.findUnique({
        where: { id: trigger.user_id },
        select: { displayName: true },
      }),
      this.prisma.delegationCard.findUnique({
        where: { roomId_userId: { roomId, userId: ownerId } },
        select: {
          publicPart: true,
          privatePart: true,
          validUntil: true,
          updatedAt: true,
        },
      }),
    ]);
    if (!room) {
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      finish('handoff');
      return;
    }
    const now = this.clock.now();
    if (!card) {
      await this.denyMentionAll(roomId, ownerId, 'no_card');
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      finish('handoff');
      return;
    }
    if (isCardExpired({ valid_until: card.validUntil.toISOString() }, now)) {
      await this.denyMentionAll(roomId, ownerId, 'card_expired');
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      finish('handoff');
      return;
    }
    const rules = (card.privatePart as unknown as PrivateCard).standing_rules ?? [];
    if (rules.length > 0 && CONFIRM_WORDS.test(trigger.text)) {
      await this.denyMentionAll(roomId, ownerId, 'standing_rule');
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      finish('handoff');
      return;
    }
    if (!this.model) {
      await this.denyMentionAll(roomId, ownerId, 'no_model');
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      finish('handoff');
      return;
    }
    if ((await this.callsToday(roomId, now)) >= PROXY_DAILY_LIMIT) {
      await this.denyMentionAll(roomId, ownerId, 'daily_limit');
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      finish('handoff');
      return;
    }
    const publicCard = card.publicPart as unknown as PublicCard;
    await this.audit.record({
      kind: 'proxy_input',
      messageIds: [trigger.id],
      cardVersion: card.updatedAt.toISOString(),
      roomId,
      ownerId,
      answerer: 'proxy',
    });
    let text: string;
    try {
      progress?.(ownerId, 'writing');
      text = await this.model.reply({
        ownerName: owner?.displayName ?? '구성원',
        roomName: room.name,
        publicCard,
        trigger: {
          authorName: author?.displayName ?? '구성원',
          text: trigger.text,
        },
      });
    } catch (err) {
      const reason =
        err instanceof ProxyModelError
          ? { status: err.status, code: err.code }
          : { error: err instanceof Error ? err.name : 'unknown' };
      this.logger.warn(JSON.stringify({ event: 'proxy.model_failed', room_id: roomId, ...reason }));
      await this.denyMentionAll(roomId, ownerId, 'model_failed');
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      finish('handoff');
      return;
    }
    const result = await this.messages.post({ ...bot, text });
    if (result.status === 'posted' || result.status === 'held') {
      finish('done');
      return;
    }
    await this.mentionAll.markHandoff(trigger.id, ownerId);
    finish('handoff');
  }

  private async callsToday(roomId: string, now: Date): Promise<number> {
    return this.prisma.agentAuditEntry.count({
      where: {
        roomId,
        kind: 'proxy_input',
        createdAt: { gt: new Date(now.getTime() - DAY_MS) },
      },
    });
  }

  private async notice(roomId: string, text: string): Promise<void> {
    await this.messages.post({
      roomId,
      userId: null,
      authorKind: 'system',
      kind: 'system',
      text,
    });
  }
}
