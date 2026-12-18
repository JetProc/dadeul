import {
  isCardExpired,
  type PrivateCard,
  type PublicCard,
  pickRepresentative,
} from '@dadeul/privacy-guard';
import type { ChatMessage } from '@dadeul/room-protocol';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AiGuardService } from '../ai-guard/ai-guard.service.js';
import { AI_GUARD_NOTICE, type AiGuardPath } from '../ai-guard/ai-guard.types.js';
import { AuditService } from '../audit/audit.service.js';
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
  noModel: AI_GUARD_NOTICE.unavailable,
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
    @Inject(AiGuardService) private readonly guard: AiGuardService,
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
  async onHumanMessage(
    message: ChatMessage,
    progress?: Progress,
    path: AiGuardPath = 'proxy',
  ): Promise<void> {
    let owner: string | null = null;
    let completed = false;
    const update: Progress = (id, stage) => {
      if (stage === 'done') completed = true;
      progress?.(id, stage);
    };
    try {
      owner = await this.chooseRepresentative(message.room_id, message.mentions, message.user_id);
      await this.answer(message, owner, update, path);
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

  private async targetContext(trigger: ChatMessage, ownerId: string) {
    const roomId = trigger.room_id;
    const [room, owner, author, card] = await Promise.all([
      this.prisma.room.findUnique({
        where: { id: roomId },
        select: { name: true },
      }),
      this.prisma.user.findUnique({
        where: { id: ownerId },
        select: { displayName: true },
      }),
      trigger.user_id
        ? this.prisma.user.findUnique({
            where: { id: trigger.user_id },
            select: { displayName: true },
          })
        : Promise.resolve(null),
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
    const ownerName = owner?.displayName ?? '구성원';
    const publicCard = card?.publicPart as unknown as PublicCard;
    return { room, ownerName, authorName: author?.displayName ?? '구성원', card, publicCard };
  }

  /**
   * @모두 path: check every target in its own context, pick one representative as before,
   * generate its answer, and also run the combined-output check before posting.
   */
  async onMentionAll(
    message: ChatMessage,
    targets: readonly string[],
    progress?: Progress,
  ): Promise<void> {
    if (message.author_kind !== 'human' || message.user_id === null) return;
    const uniqueTargets = [...new Set(targets)];
    if (uniqueTargets.length === 0) return;
    const roomId = message.room_id;
    const prechecks = new Map<string, { canary: string }>();
    const allowed: string[] = [];
    let owner: string | null = null;
    let completed = false;
    const update: Progress = (id, stage) => {
      if (stage === 'done') completed = true;
      progress?.(id, stage);
    };
    try {
      for (const targetId of uniqueTargets) {
        const context = await this.targetContext(message, targetId);
        if (!context.room) continue;
        const canary = this.guard.generateCanary();
        const verdict = await this.guard.checkInput({
          path: 'mention_all',
          roomId,
          ownerId: targetId,
          sourceId: message.id,
          canary,
          fields: [
            { source: 'room_name', text: context.room.name },
            { source: 'owner_name', text: context.ownerName },
            { source: 'author_name', text: context.authorName },
            {
              source: 'public_card',
              text: context.publicCard ? JSON.stringify(context.publicCard) : '',
            },
            { source: 'quoted_message', text: message.text },
          ],
        });
        if (verdict.verdict !== 'allow') {
          await this.messages.refuseGuard(
            { roomId, userId: targetId, authorKind: 'proxy' },
            verdict,
            message.id,
          );
          progress?.(targetId, 'failed');
          continue;
        }
        if (
          context.card &&
          !isCardExpired({ valid_until: context.card.validUntil.toISOString() }, this.clock.now())
        ) {
          prechecks.set(targetId, { canary });
        }
        allowed.push(targetId);
      }
      owner = await this.chooseRepresentative(roomId, allowed, message.user_id);
      for (const id of uniqueTargets) progress?.(id, id === owner ? 'thinking' : 'handoff');
      await this.answer(message, owner, update, 'mention_all', {
        inputChecked: true,
        canary: owner ? prechecks.get(owner)?.canary : undefined,
        combined: true,
      });
    } catch {
      this.logger.error(
        JSON.stringify({ event: 'proxy.failed', room_id: roomId, message_id: message.id }),
      );
    } finally {
      if (owner && !completed) progress?.(owner, 'failed');
    }
  }

  private async answer(
    trigger: ChatMessage,
    ownerId: string | null,
    progress: Progress,
    path: AiGuardPath,
    precheck?: { inputChecked?: boolean; canary?: string; combined?: boolean },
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

    progress(ownerId, 'reading');
    const { room, ownerName, authorName, card, publicCard } = await this.targetContext(
      trigger,
      ownerId,
    );
    if (!room) return;
    const now = this.clock.now();
    if (!card || isCardExpired({ valid_until: card.validUntil.toISOString() }, now)) {
      return this.notice(roomId, PROXY_NOTICE.noCard(ownerName));
    }
    // Standing rules are never read by the model; with any rule, confirmation talk becomes an
    // owner-only pending approval request (spec 015 US3.1, P-01 a, spec 012 FR-001).
    const rules = (card.privatePart as unknown as PrivateCard).standing_rules ?? [];
    const canary = precheck?.canary ?? this.guard.generateCanary();
    if (!precheck?.inputChecked) {
      const inputVerdict = await this.guard.checkInput({
        path,
        roomId,
        ownerId,
        sourceId: trigger.id,
        canary,
        fields: [
          { source: 'room_name', text: room.name },
          { source: 'owner_name', text: ownerName },
          { source: 'author_name', text: authorName },
          { source: 'public_card', text: JSON.stringify(publicCard) },
          { source: 'quoted_message', text: trigger.text },
        ],
      });
      if (inputVerdict.verdict !== 'allow') {
        await this.messages.refuseGuard(bot, inputVerdict, trigger.id);
        return;
      }
    }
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

    // What the model sees, by reference (018): the trigger and the card version.
    await this.audit.record({
      kind: 'proxy_input',
      messageIds: [trigger.id],
      cardVersion: card.updatedAt.toISOString(),
      roomId,
      ownerId,
      answerer: 'proxy',
    });
    const budgetVerdict = await this.guard.assertBudgetAvailable();
    if (budgetVerdict) {
      await this.messages.refuseGuard(bot, budgetVerdict, trigger.id);
      return;
    }
    let text: string;
    try {
      progress(ownerId, 'writing');
      text = await this.model.reply({
        ownerName,
        roomName: room.name,
        publicCard,
        trigger: {
          authorName,
          text: trigger.text,
        },
        leakMarker: canary,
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
    if (precheck?.combined) {
      const combinedVerdict = await this.guard.checkOutput({
        path: 'mention_all_combined',
        roomId,
        ownerId,
        sourceId: trigger.id,
        canary,
        text,
      });
      if (combinedVerdict.verdict !== 'allow') {
        await this.messages.refuseGuard(bot, combinedVerdict, trigger.id);
        return;
      }
      const latestBudget = await this.guard.assertBudgetAvailable();
      if (latestBudget) {
        await this.messages.refuseGuard(bot, latestBudget, trigger.id);
        return;
      }
    }
    const result = await this.messages.post({
      ...bot,
      text,
      guard: {
        path,
        inputChecked: true,
        canary,
        sourceId: trigger.id,
      },
    });
    if (result.status === 'posted' || result.status === 'held') progress(ownerId, 'done');
    // Guard refusals already posted the fixed room notice once.
    if (
      result.status === 'denied' &&
      (result.reason === 'guard_blocked' ||
        result.reason === 'guard_unavailable' ||
        result.reason === 'guard_limit')
    )
      return;
    if (result.status === 'discarded') return this.notice(roomId, PROXY_NOTICE.checking(ownerName));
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
