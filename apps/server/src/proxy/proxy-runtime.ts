import {
  isCardExpired,
  modelAnswerBasis,
  type PrivateCard,
  type PublicCard,
  parseRoomPrivacySettings,
  pickRepresentative,
} from '@dadeul/privacy-guard';
import type { ChatMessage } from '@dadeul/room-protocol';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AiGuardService } from '../ai-guard/ai-guard.service.js';
import {
  AI_GUARD_NOTICE,
  AI_GUARD_POLICY_VERSION,
  type AiGuardPath,
  type GuardVerdict,
} from '../ai-guard/ai-guard.types.js';
import { promptCacheEnvironment, promptCacheKey } from '../ai-guard/prompt-cache.js';
import { AuditService } from '../audit/audit.service.js';
import { MentionAllService } from '../chat/mention-all.service.js';
import { type BotOutgoing, MessagesService } from '../chat/messages.service.js';
import type { MultiRetry } from '../chat/multi-mention-retries.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma } from '../generated/prisma/client.js';
import { OneTimeShareService } from '../one-time-share/one-time-share.service.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom } from '../privacy/privacy-settings.service.js';
import { SchedulingService } from '../scheduling/scheduling.service.js';
import {
  DEFAULT_OPENAI_MODEL,
  PROXY_MODEL,
  type ProxyModel,
  ProxyModelError,
} from './proxy-model.js';

type Progress = (
  ownerId: string,
  stage: import('@dadeul/room-protocol').ReplyProgress['stage'],
) => void;

export interface ReplyAuthContext {
  /** Multi-selection only: enable a manual retry instead of publishing ordinary status notices. */
  onMultiFailure?: () => void;
  multiRetry?: MultiRetry;
  callerUserId?: string;
  targetGrantId?: string;
}
// Abort the input audit and its daily allowance together if the last budget check fails.
class RetryStopped extends Error {
  constructor(readonly budget: GuardVerdict | null) {
    super('Retry stopped before generation');
  }
}

/** Model calls allowed per room per day (spec 015 P-03). */
export const PROXY_DAILY_LIMIT = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Fixed server notices. Not model output, so not checked by the output filter. */
export const PROXY_NOTICE = {
  noCard: (name: string) => `${name}의 AI가 아직 확인하지 않았어요`,
  noModel: AI_GUARD_NOTICE.unavailable,
  later: '잠시 후 다시 확인할게요',
  checking: (name: string) => `${name}의 AI가 확인 중이에요`,
  /** One text for every question the server cannot answer publicly, whatever the reason (055). */
  cannotAnswer: '지금은 바로 답할 수 없어요.',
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

/** Prisma's fixed error code, or the error's class name. Never its message, which can hold user text. */
function errorKind(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && /^P\d{4}$/.test(code)) return code;
  return error.constructor.name;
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
    @Inject(MentionAllService) private readonly mentionAll: MentionAllService,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
    @Inject(OneTimeShareService) private readonly oneTimeShares: OneTimeShareService,
    @Optional()
    @Inject(PROXY_MODEL)
    private readonly model: ProxyModel | null = null,
  ) {}

  /**
   * Pick one proxy representative (012 D-29 a) among mentioned members whose AI is connected and
   * allowed in this room (046 FR-011): valid cards first, deterministic owner id tie-break. When
   * nobody's AI is available it still names one member, whose answer then fails like any other
   * failure, so the asker cannot tell why. Falls back to a mentioned member so the existing
   * "not confirmed yet" notice is posted once when nobody has a card.
   */
  async chooseRepresentative(
    roomId: string,
    targets: readonly string[],
    askerId: string | null,
  ): Promise<string | null> {
    const mentioned = [...new Set(targets)].filter((id) => id !== askerId).sort();
    if (mentioned.length === 0) return null;
    const now = this.clock.now();
    const available: string[] = [];
    for (const id of mentioned)
      if (await this.gate.canAccessAgentRoom(this.prisma, id, roomId, now)) available.push(id);
    const from = available.length > 0 ? available : mentioned;
    const cards = await this.prisma.delegationCard.findMany({
      where: { roomId, userId: { in: from }, validUntil: { gt: now } },
      select: { userId: true },
    });
    const eligible = new Set(cards.map((card) => card.userId));
    const pool = from.filter((id) => eligible.has(id));
    return pickRepresentative(
      (pool.length > 0 ? pool : from).map((ownerId) => ({ ownerId })),
      { mentions: mentioned },
    );
  }

  /** Called after a person's message is stored and sent. Never throws. */
  async onHumanMessage(
    message: ChatMessage,
    progress?: Progress,
    path: AiGuardPath = 'proxy',
    context?: ReplyAuthContext,
  ): Promise<void> {
    let owner: string | null = null;
    let completed = false;
    const update: Progress = (id, stage) => {
      if (stage === 'done') completed = true;
      progress?.(id, stage);
    };
    try {
      owner = await this.chooseRepresentative(message.room_id, message.mentions, message.user_id);
      await this.answer(message, owner, update, path, undefined, context);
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
    const [room, owner, author, { card, levels }] = await Promise.all([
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
      // One lock, so the recorded levels are the ones this card part was split with (spec 051).
      this.prisma.$transaction(async (tx) => {
        await lockRoom(tx, roomId);
        const key = { roomId_userId: { roomId, userId: ownerId } };
        const card = await tx.delegationCard.findUnique({
          where: key,
          select: {
            publicPart: true,
            privatePart: true,
            validUntil: true,
            manualVersion: true,
            updatedAt: true,
          },
        });
        const privacy = await tx.roomPrivacySetting.findUnique({
          where: key,
          select: { levels: true },
        });
        return { card, levels: parseRoomPrivacySettings({ levels: privacy?.levels }).levels };
      }),
    ]);
    const ownerName = owner?.displayName ?? '구성원';
    const publicCard = card?.publicPart as unknown as PublicCard;
    const basis = card
      ? modelAnswerBasis(
          { public: publicCard, private: card.privatePart as unknown as PrivateCard },
          levels,
        )
      : null;
    return {
      room,
      ownerName,
      authorName: author?.displayName ?? '구성원',
      card,
      publicCard,
      basis,
    };
  }

  private async replyWithBudget(
    input: Parameters<ProxyModel['reply']>[0],
    modelKey: string,
  ): Promise<
    { ok: true; text: string } | { ok: false; limit: GuardVerdict | null; error: unknown }
  > {
    const model = this.model;
    if (!model) return { ok: false, limit: null, error: new Error('no model') };
    const controller = new AbortController();
    let exhausted = false;
    const limitVerdict = (): GuardVerdict => ({
      verdict: 'limit',
      phase: 'input',
      stage: 'moderation',
      code: 'cost_limit',
    });
    const timer = setInterval(() => {
      if (exhausted) return;
      void this.guard
        .assertBudgetAvailable()
        .then((verdict) => {
          if (verdict && !exhausted) {
            exhausted = true;
            controller.abort();
          }
        })
        .catch(() => undefined);
    }, 50);
    timer.unref?.();
    try {
      const text = await model.reply(input, {
        cacheKey: modelKey,
        signal: controller.signal,
      });
      const budget = await this.guard.assertBudgetAvailable();
      if (exhausted || controller.signal.aborted || budget) {
        return { ok: false, limit: budget ?? limitVerdict(), error: new Error('budget') };
      }
      return { ok: true, text };
    } catch (error) {
      const budget = await this.guard.assertBudgetAvailable();
      if (exhausted || controller.signal.aborted || budget) {
        return { ok: false, limit: budget ?? limitVerdict(), error };
      }
      return { ok: false, limit: null, error };
    } finally {
      clearInterval(timer);
    }
  }

  private cacheKeys(
    roomId: string,
    ownerId: string,
    requesterId: string,
    permissionVersion: string,
  ): { modelKey: string } {
    const environment = promptCacheEnvironment();
    return {
      modelKey: promptCacheKey({
        environment,
        model: process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL,
        policyVersion: AI_GUARD_POLICY_VERSION,
        roomId,
        ownerId,
        requesterId,
        permissionVersion,
        purpose: 'responses',
      }),
    };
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
   * Immediate @모두 representative answer (spec 036) with the mandatory guard pipeline (spec 039):
   * target context input check, budget recheck after the audit wait, model generation and the
   * output/bundle checks in MessagesService. Guard refusals post one neutral room notice; other
   * failures keep the handoff-only behavior of spec 036.
   */
  async onMentionAll(trigger: ChatMessage, ownerId: string): Promise<void> {
    try {
      await this.answerMentionAll(trigger, ownerId);
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'proxy.mention_all_failed',
          room_id: trigger.room_id,
          message_id: trigger.id,
          error: errorKind(error),
        }),
      );
      await this.mentionAll.markHandoff(trigger.id, ownerId);
    }
  }

  private async answerMentionAll(trigger: ChatMessage, ownerId: string): Promise<void> {
    if (trigger.author_kind !== 'human' || trigger.user_id === null) return;
    const roomId = trigger.room_id;
    if (!(await this.gate.canAccessAgentRoom(this.prisma, ownerId, roomId, this.clock.now()))) {
      return;
    }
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
      return;
    }
    const { room, ownerName, authorName, card, publicCard, basis } = await this.targetContext(
      trigger,
      ownerId,
    );
    if (!room) {
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      return;
    }
    const now = this.clock.now();
    if (!card?.validUntil) {
      await this.denyMentionAll(roomId, ownerId, 'no_card');
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      return;
    }
    if (isCardExpired({ valid_until: card.validUntil.toISOString() }, now)) {
      await this.denyMentionAll(roomId, ownerId, 'card_expired');
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      return;
    }
    const rules = (card.privatePart as unknown as PrivateCard).standing_rules ?? [];
    const canary = this.guard.generateCanary();
    const requesterId = trigger.user_id;
    const permissionVersion = card.updatedAt.toISOString();
    const keys = this.cacheKeys(roomId, ownerId, requesterId, permissionVersion);
    const inputVerdict = await this.guard.checkInput({
      path: 'mention_all',
      roomId,
      ownerId,
      sourceId: trigger.id,
      canary,
      requesterId,
      permissionVersion,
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
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      return;
    }
    if (rules.length > 0 && CONFIRM_WORDS.test(trigger.text)) {
      await this.denyMentionAll(roomId, ownerId, 'standing_rule');
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      return;
    }
    if (!this.model) {
      await this.denyMentionAll(roomId, ownerId, 'no_model');
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      return;
    }
    if ((await this.callsToday(roomId, now)) >= PROXY_DAILY_LIMIT) {
      await this.denyMentionAll(roomId, ownerId, 'daily_limit');
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      return;
    }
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
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      return;
    }
    if (await this.messages.refuseByOrder({ ...bot })) return;
    const reply = await this.replyWithBudget(
      {
        ownerName,
        roomName: room.name,
        publicCard,
        trigger: {
          authorName,
          text: trigger.text,
        },
        leakMarker: canary,
      },
      keys.modelKey,
    );
    if (!reply.ok) {
      if (reply.limit) {
        await this.messages.refuseGuard(bot, reply.limit, trigger.id);
      } else {
        const err = reply.error;
        const reason =
          err instanceof ProxyModelError
            ? { status: err.status, code: err.code }
            : { error: err instanceof Error ? err.name : 'unknown' };
        this.logger.warn(
          JSON.stringify({ event: 'proxy.model_failed', room_id: roomId, ...reason }),
        );
        await this.denyMentionAll(roomId, ownerId, 'model_failed');
      }
      await this.mentionAll.markHandoff(trigger.id, ownerId);
      return;
    }
    const text = reply.text;
    const result = await this.messages.post({
      ...bot,
      text,
      ...(basis ? { basis } : {}),
      guard: {
        path: 'mention_all',
        inputChecked: true,
        canary,
        sourceId: trigger.id,
      },
    });
    if (result.status === 'posted' || result.status === 'held') {
      return;
    }
    await this.mentionAll.markHandoff(trigger.id, ownerId);
  }

  private async replyAccessOk(
    roomId: string,
    ownerId: string,
    context?: ReplyAuthContext,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      const now = this.clock.now();
      if (
        context?.callerUserId !== undefined &&
        !(await this.gate.canAccessHumanRoom(tx, context.callerUserId, roomId, now))
      )
        return false;
      return this.gate.canAccessAgentRoom(
        tx,
        ownerId,
        roomId,
        now,
        context?.targetGrantId ? { grantId: context.targetGrantId } : {},
      );
    });
  }

  private async answer(
    trigger: ChatMessage,
    ownerId: string | null,
    progress: Progress,
    path: AiGuardPath,
    precheck?: { inputChecked?: boolean; canary?: string; combined?: boolean },
    context?: ReplyAuthContext,
  ): Promise<void> {
    if (trigger.author_kind !== 'human' || trigger.user_id === null || !ownerId) return;
    const roomId = trigger.room_id;
    if (!(await this.replyAccessOk(roomId, ownerId, context))) return;
    const bot = {
      roomId,
      userId: ownerId,
      authorKind: 'proxy' as const,
      text: '',
      replyToId: trigger.id,
      ...(context?.multiRetry ? { multiRetry: context.multiRetry } : {}),
      ...(context?.targetGrantId ? { grantId: context.targetGrantId } : {}),
      ...(context?.callerUserId ? { callerUserId: context.callerUserId } : {}),
    };
    if (await this.messages.refuseByOrder({ ...bot })) return;

    progress(ownerId, 'reading');
    // Fixed-form questions come first: nothing below may reach a model or an external check
    // with one that needs private information (spec 055 FR-002, FR-003).
    const direct = {
      roomId,
      ownerId,
      sourceId: trigger.id,
      ...(context?.targetGrantId ? { grantId: context.targetGrantId } : {}),
      ...(context?.callerUserId ? { callerUserId: context.callerUserId } : {}),
    };
    const route = await this.messages.routeFixedQuestion(direct);
    if (route === 'silent') return;
    if (route === 'answer') {
      if (await this.messages.postDirectSituationReply(direct)) progress(ownerId, 'done');
      return;
    }
    if (route === 'ask_owner') {
      const posted = await this.messages.noticeOnce(roomId, trigger.id, PROXY_NOTICE.cannotAnswer);
      progress(ownerId, 'done');
      // The room is finished here. Only now is the private part read, and only its owner hears
      // of it, so neither timing nor content tells the room whether there was anything to ask.
      if (posted) await this.oneTimeShares.offer(direct);
      return;
    }
    const { room, ownerName, authorName, card, publicCard, basis } = await this.targetContext(
      trigger,
      ownerId,
    );
    if (!room) return;
    const now = this.clock.now();
    // A card the owner typed never reaches a model.
    if (card?.manualVersion && (!card.validUntil || card.validUntil <= now)) return;
    if (card && !card.validUntil) return;
    const ordinaryNotice = (text: string, subjectUserId?: string) => {
      if (context?.onMultiFailure) return context.onMultiFailure();
      return this.notice(roomId, text, subjectUserId);
    };
    if (!card?.validUntil || isCardExpired({ valid_until: card.validUntil.toISOString() }, now)) {
      return ordinaryNotice(PROXY_NOTICE.noCard(ownerName), ownerId);
    }
    // Standing rules are never read by the model; with any rule, confirmation talk becomes an
    // owner-only pending approval request (spec 015 US3.1, P-01 a, spec 012 FR-001).
    const rules = (card.privatePart as unknown as PrivateCard).standing_rules ?? [];
    const canary = precheck?.canary ?? this.guard.generateCanary();
    const requesterId = trigger.user_id;
    const permissionVersion = card.updatedAt.toISOString();
    const keys = this.cacheKeys(roomId, ownerId, requesterId, permissionVersion);
    const retry = context?.multiRetry;
    if (
      retry &&
      (this.clock.now().getTime() >= retry.expiresAt || (await this.messages.refuseByOrder(bot)))
    )
      return;
    if (!precheck?.inputChecked) {
      const inputVerdict = await this.guard.checkInput({
        path,
        roomId,
        ownerId,
        sourceId: trigger.id,
        canary,
        requesterId,
        permissionVersion,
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
      const approval = await this.scheduling.askApprovalForAgentWithNotice(
        ownerId,
        {
          action: {
            kind: approvalKindFor(trigger.text),
            room_id: roomId,
            summary: `${ownerName} 확인 필요: ${trigger.text}`.slice(0, 300),
            ...(trigger.request_id ? { request_id: trigger.request_id } : {}),
          },
        },
        {
          ...(context?.targetGrantId ? { grantId: context.targetGrantId } : {}),
          ...(context?.callerUserId ? { callerUserId: context.callerUserId } : {}),
          notice: PROXY_NOTICE.askOwner(ownerName),
          ...(retry
            ? {
                stillNeeded: async (tx: Prisma.TransactionClient) =>
                  (await this.retryReadyUntil(tx, bot, retry, card.updatedAt)) !== null,
              }
            : {}),
        },
      );
      if (approval.notice) this.messages.deliver(approval.notice);
      return;
    }
    if (!this.model) {
      return ordinaryNotice(PROXY_NOTICE.noModel);
    }
    const input = {
      kind: 'proxy_input',
      messageIds: [trigger.id],
      cardVersion: permissionVersion,
      roomId,
      ownerId,
      answerer: 'proxy',
    } as const;
    if (retry) {
      // refuseByOrder takes the room lock. Commit the audit only for a still-needed call.
      // No model or external check runs inside this transaction.
      const ready = await this.prisma
        .$transaction(async (tx) => {
          const validUntil = await this.retryReadyUntil(tx, bot, retry, card.updatedAt);
          if (
            !validUntil ||
            (await this.callsToday(roomId, this.clock.now(), tx)) >= PROXY_DAILY_LIMIT
          )
            return false;
          await this.audit.record(input, tx);
          const budget = await this.guard.assertBudgetAvailable();
          const start = this.clock.now();
          if (budget || start.getTime() >= retry.expiresAt || validUntil <= start)
            throw new RetryStopped(budget);
          return true;
        })
        .catch(async (err: unknown) => {
          if (!(err instanceof RetryStopped)) throw err;
          if (err.budget) await this.messages.refuseGuard(bot, err.budget, trigger.id);
          return false;
        });
      if (!ready) return;
    } else {
      if ((await this.callsToday(roomId, now)) >= PROXY_DAILY_LIMIT) {
        return ordinaryNotice(PROXY_NOTICE.later);
      }
      if (!(await this.replyAccessOk(roomId, ownerId, context))) return;
      await this.audit.record(input);
      const budgetVerdict = await this.guard.assertBudgetAvailable();
      if (budgetVerdict) {
        await this.messages.refuseGuard(bot, budgetVerdict, trigger.id);
        return;
      }
      if (!(await this.replyAccessOk(roomId, ownerId, context))) return;
    }
    progress(ownerId, 'writing');
    const reply = await this.replyWithBudget(
      {
        ownerName,
        roomName: room.name,
        publicCard,
        trigger: {
          authorName,
          text: trigger.text,
        },
        leakMarker: canary,
      },
      keys.modelKey,
    );
    if (!reply.ok) {
      if (reply.limit) {
        await this.messages.refuseGuard(bot, reply.limit, trigger.id);
        return;
      }
      // Status and provider error code only, so 400/404 setup errors can be diagnosed.
      const err = reply.error;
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
      return ordinaryNotice(PROXY_NOTICE.later);
    }
    const text = reply.text;
    const result = await this.messages.post({
      ...bot,
      text,
      ...(basis ? { basis } : {}),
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
    if (result.status === 'discarded' && !context?.onMultiFailure)
      return this.notice(roomId, PROXY_NOTICE.checking(ownerName), ownerId);
  }

  /**
   * The last check before a 061 retry calls a model or asks its owner, inside the caller's
   * transaction: order, access, deadline and the same valid card. Returns when that card expires,
   * or null when the retry is no longer needed.
   */
  private async retryReadyUntil(
    tx: Prisma.TransactionClient,
    bot: BotOutgoing,
    retry: MultiRetry,
    cardUpdatedAt: Date,
  ): Promise<Date | null> {
    if (await this.messages.refuseByOrder(bot, tx)) return null;
    const now = this.clock.now();
    if (now.getTime() >= retry.expiresAt) return null;
    const card = await tx.delegationCard.findFirst({
      where: {
        roomId: bot.roomId,
        userId: bot.userId,
        updatedAt: cardUpdatedAt,
        validUntil: { gt: now },
      },
      select: { validUntil: true },
    });
    return card?.validUntil ?? null;
  }

  private async callsToday(
    roomId: string,
    now: Date,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<number> {
    return db.agentAuditEntry.count({
      where: {
        roomId,
        kind: 'proxy_input',
        createdAt: { gt: new Date(now.getTime() - DAY_MS) },
      },
    });
  }

  private async notice(roomId: string, text: string, subjectUserId?: string): Promise<void> {
    await this.messages.post({
      roomId,
      userId: null,
      authorKind: 'system',
      kind: 'system',
      text,
      ...(subjectUserId ? { subjectUserId } : {}),
    });
  }
}
