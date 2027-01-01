import {
  type AnswerBasis,
  evaluateUnmentioned,
  isCardExpired,
  isClosedQuestion,
  judgeConversationOrder,
  type OrderDecision,
  type OrderMessage,
  type OutputDecision,
  RATE_WINDOW_MS,
} from '@dadeul/privacy-guard';
import type {
  AuthorKind,
  ChatMessage,
  MessageHistoryPage,
  MessageKind,
} from '@dadeul/room-protocol';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AiGuardService, noticeForVerdict } from '../ai-guard/ai-guard.service.js';
import {
  AI_GUARD_POLICY_VERSION,
  type AiGuardPath,
  type GuardVerdict,
} from '../ai-guard/ai-guard.types.js';
import { AuditService } from '../audit/audit.service.js';
import { toAuditFindings } from '../audit/audit-redaction.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma } from '../generated/prisma/client.js';
import { foodUtterance, stageFoodUtterance } from '../memory/utterance-candidate.js';
import { AiConnectionRequiredException } from '../personal-ai-gate/personal-ai-gate.errors.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { HoldExpiry } from '../privacy/hold-expiry.js';
import { OutputGate, protectionLabels } from '../privacy/output-gate.js';
import { lockRoom } from '../privacy/privacy-settings.service.js';
import { questionStart } from '../privacy/question-start.js';
import {
  type DirectSituationReplyInput,
  directSituationReplyBasis,
  directSituationReplyContext,
  fixedQuestionContext,
  fixedQuestionRoute,
} from '../situation-card/direct-situation-reply.js';
import { toChatMessage } from './chat-room.js';
import { MentionAllService } from './mention-all.service.js';
import { endHandoff } from './mention-all-scope.js';
import { type MultiRetry, retryStillNeeded } from './multi-mention-retries.js';
import { RealtimeService } from './realtime.service.js';

/** A held message expires this long after it was held (spec 011 D-14). */
export const HOLD_TTL_MS = 60 * 60 * 1000;

/** A message about to be said in a room, by anyone: a person, a proxy, an agent or the server. */
export interface OutgoingMessage {
  roomId: string;
  /** Human owner the message is attributed to; null for system messages. */
  userId: string | null;
  authorKind: AuthorKind;
  /** Defaults to `chat`. */
  kind?: MessageKind;
  text: string;
  /** Mentioned ids, already checked by the caller. */
  mentions?: string[];
  /** Sender's optimistic-update id, echoed back on the broadcast. */
  clientId?: string;
  /**
   * For an agent's mention reply only: the same-room person's message that mentioned its owner.
   * The caller checks it (spec 021 FR-001). Such posts are not counted for the cap.
   */
  replyToId?: string;
  /** Set by the server from `replyToId`, which a second answer loses (spec 063). Not stored. */
  answeredQuestionId?: string | undefined;
  /** The scheduling request a request, vote or confirmation message belongs to (spec 017). */
  requestId?: string;
  /** For an agent's post through its connection: the provider (spec 022 US4.5). */
  agentProvider?: string;
  /** True for a human message that called every connected AI (spec 036). */
  mentionAll?: boolean;
  /** For an AI answer inside an @모두 bundle: the original question id (spec 036). */
  bundleId?: string;
  /** Spec 039 guard metadata; proxy sets inputChecked after checking the question before model. */
  guard?: BotGuardMetadata;
  /** What the server used to make this proxy answer (spec 051). Never set from agent input. */
  basis?: AnswerBasis;
  /** The owner confirmed this exact text (spec 055). Never set from agent input. */
  ownerConfirmed?: boolean;
  /** Source question/request id for one fixed guard notice per source (spec 039). */
  guardNoticeFor?: string;
  /** Whom a server notice names. Required for account deletion to remove the name (#335). */
  subjectUserId?: string;
  /** Review-session context for the human write gate (spec 046). */
  auth?: AuthUser;
  /** Explicit temporary read-only link approval for a 035 reply confirmation. */
  readOnlyLinkId?: string;
  /** A held message explicitly approved by its owner (human write gate, no binding). */
  humanApproved?: boolean;
  /** The exact connection grant that authenticated this AI write, when known. */
  grantId?: string;
  /** The human requester whose live connection/membership must survive a delayed AI reply. */
  callerUserId?: string;
  /** Server-only selection for a manually retried multi-mention proxy (061). */
  multiRetry?: MultiRetry;
  /** Runs inside the room-locked persistence transaction, atomically with the held/posted row. */
  onLocked?: (tx: Prisma.TransactionClient, now: Date) => Promise<void>;
}

export interface BotGuardMetadata {
  path: AiGuardPath;
  inputChecked?: boolean;
  canary?: string;
  sourceId?: string;
  hiddenValues?: readonly string[];
}

export interface AssessBotOptions {
  path: AiGuardPath;
  sourceId?: string;
  canary?: string;
  hiddenValues?: readonly string[];
}

export type BotAssessment =
  | { status: 'assessed'; decision: OutputDecision }
  | { status: 'card_expired' }
  | { status: 'guard_refused'; verdict: GuardVerdict };

/**
 * What the speaker learns. A held message tells a proxy or agent only that it was held: no
 * finding kinds, positions or values, and no hold id (spec 011 D-17 a).
 */
export type DeniedReason =
  | 'card_expired'
  | 'empty'
  | 'consecutive_bot'
  | 'rate_limit'
  | 'duplicate'
  | 'closed'
  | 'late'
  | 'expired'
  | 'not_targeted'
  | 'connection_changed'
  | 'scope'
  | 'guard_blocked'
  | 'guard_unavailable'
  | 'guard_limit'
  | 'bundle_changed';
export type PostResult =
  | { status: 'posted'; message: ChatMessage }
  | { status: 'held' }
  /** Not posted: the proxy's card expired (D-16), or nothing was left after the check. */
  | { status: 'denied'; reason: DeniedReason }
  /** Not posted: conversation order (spec 012, 021). Nothing was stored or checked. */
  | { status: 'denied'; reason: 'consecutive_bot' }
  | { status: 'denied'; reason: 'rate_limit'; retryAfter: Date }
  /** Not posted: an unmentioned proxy post without exception ①/②/③ (spec 012 US3.1). */
  | { status: 'denied'; reason: 'unmentioned_silent' };
/** A proxy answer the output filter would hold: dropped, never stored (spec 015 P-06). */
export type DiscardedResult = { status: 'discarded' };

/** A read window with the cursor for the next one in the same direction (spec 019). */
export type ReadWindow = MessageHistoryPage & { next_before?: string; next_after?: string };

/** A proxy or agent message with a known owner. */
class DirectSituationReplyChanged extends Error {}

export type BotOutgoing = OutgoingMessage & { userId: string; authorKind: 'proxy' | 'agent' };

@Injectable()
export class MessagesService {
  private readonly logger = new Logger('MessagesService');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(OutputGate) private readonly gate: OutputGate,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(HoldExpiry) private readonly expiry: HoldExpiry,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(MentionAllService) private readonly mentions: MentionAllService,
    @Inject(AiGuardService) private readonly aiGuard: AiGuardService,
    @Inject(PersonalAiGateService) private readonly aiGate: PersonalAiGateService,
  ) {}

  /**
   * The single path every message takes into a room: check, persist, then deliver to members.
   * Callers check permissions first. Agent messages are judged for conversation order here
   * (spec 021). Proxy and
   * agent messages go through the output filter before anything is stored (spec 011 FR-001);
   * people's and the server's messages do not. Throws `OutputGateFailedError` or
   * `AuditWriteFailedError` when nothing may be posted (fail closed).
   */
  async post(outgoing: OutgoingMessage): Promise<PostResult | DiscardedResult> {
    if (outgoing.authorKind === 'human' || outgoing.authorKind === 'system') {
      const data = this.rowOf(outgoing, outgoing.text);
      if (outgoing.authorKind === 'system') {
        const stored = await this.prisma.message.create({ data });
        return { status: 'posted', message: this.deliver(stored, outgoing.clientId) };
      }
      const stored = await this.prisma.$transaction(async (tx) => {
        await lockRoom(tx, outgoing.roomId);
        const now = this.clock.now();
        await this.aiGate.assertAccountGate(tx, outgoing.userId as string, now, {
          ...(outgoing.auth ? { auth: outgoing.auth } : {}),
          roomId: outgoing.roomId,
        });
        const message = await tx.message.create({ data });
        if (foodUtterance(outgoing.text)) await stageFoodUtterance(tx, message);
        return message;
      });
      return { status: 'posted', message: this.deliver(stored, outgoing.clientId) };
    }
    if (outgoing.userId === null) throw new Error('Proxy and agent messages need an owner');
    const bot = outgoing as BotOutgoing;
    const guard = bot.guard ?? { path: bot.authorKind === 'agent' ? 'mcp_room_post' : 'proxy' };
    // Conversation order before generation/output checks (012 US5.1, 021 FR-003, 015 FR-002).
    const refused = await this.prisma.$transaction((tx) => this.checkOrder(tx, bot));
    if (refused) return refused;
    // Every bot path needs an input check; proxy checked its question before the model call.
    if (!guard.inputChecked) {
      const inputVerdict = await this.aiGuard.checkInput({
        path: guard.path,
        roomId: bot.roomId,
        ownerId: bot.userId,
        ...((guard.sourceId ?? bot.replyToId ?? bot.bundleId)
          ? { sourceId: (guard.sourceId ?? bot.replyToId ?? bot.bundleId) as string }
          : {}),
        ...(guard.canary ? { canary: guard.canary } : {}),
        ...(guard.hiddenValues ? { hiddenValues: guard.hiddenValues } : {}),
        fields: [{ source: 'candidate_message', text: bot.text }],
      });
      if (inputVerdict.verdict !== 'allow') {
        return this.refuseGuard(bot, inputVerdict, guard.sourceId ?? bot.replyToId ?? bot.bundleId);
      }
    }
    const assessment = await this.assessBotOutput(bot, {
      path: guard.path,
      ...((guard.sourceId ?? bot.replyToId ?? bot.bundleId)
        ? { sourceId: (guard.sourceId ?? bot.replyToId ?? bot.bundleId) as string }
        : {}),
      ...(guard.canary ? { canary: guard.canary } : {}),
      ...(guard.hiddenValues ? { hiddenValues: guard.hiddenValues } : {}),
    });
    if (assessment.status === 'guard_refused') {
      return this.refuseGuard(
        bot,
        assessment.verdict,
        guard.sourceId ?? bot.replyToId ?? bot.bundleId,
      );
    }
    if (assessment.status === 'card_expired') {
      this.logDecision(bot, 'denied_card_expired', 0);
      return { status: 'denied', reason: 'card_expired' };
    }
    const { decision } = assessment;
    // Combined @모두 bundle check: bind the checked snapshot to the final locked save.
    let bundleVersion: string | undefined;
    const budgetVerdict = await this.aiGuard.assertBudgetAvailable();
    if (budgetVerdict) {
      return this.refuseGuard(bot, budgetVerdict, guard.sourceId ?? bot.replyToId ?? bot.bundleId);
    }
    if (decision.action === 'needs_approval') {
      if (bot.authorKind === 'proxy') {
        // A proxy answers now or not at all: no hold for the owner (spec 015 P-06).
        await this.audit.record({
          kind: 'denied',
          action: 'post',
          rule: 'output_filter',
          roomId: bot.roomId,
          ownerId: bot.userId,
          answerer: 'proxy',
        });
        this.logDecision(bot, 'discarded', decision.findings.length);
        return { status: 'discarded' };
      }
      return this.hold(bot, decision);
    }
    for (let attempt = 0; ; attempt++) {
      if (bot.bundleId !== undefined) {
        const prepared = await this.prepareBundleCheck(bot, decision.text);
        if (prepared.verdict.verdict !== 'allow') {
          return this.refuseGuard(bot, prepared.verdict, bot.bundleId);
        }
        bundleVersion = prepared.version;
      }
      const stored = await this.prisma.$transaction(async (tx) => {
        // Judge again under the room lock, so posts arriving together are judged in order.
        const refused = await this.checkOrder(tx, bot);
        if (refused) return { denied: refused } as const;
        const budget = await this.aiGuard.assertBudgetAvailable();
        if (budget) return { budget } as const;
        if (
          bot.bundleId !== undefined &&
          bundleVersion !== undefined &&
          !(await this.bundleVersionMatches(tx, bot.roomId, bot.bundleId, bundleVersion))
        ) {
          return { bundleChanged: true } as const;
        }
        if (bot.onLocked) await bot.onLocked(tx, this.clock.now());
        return { row: await this.persistChecked(tx, bot, decision) } as const;
      });
      if ('budget' in stored && stored.budget) {
        return this.refuseGuard(
          bot,
          stored.budget,
          guard.sourceId ?? bot.replyToId ?? bot.bundleId,
        );
      }
      if ('bundleChanged' in stored) {
        if (attempt >= 4) {
          return { status: 'denied', reason: 'bundle_changed' };
        }
        continue;
      }
      if ('denied' in stored && stored.denied) {
        return stored.denied;
      }
      if (!stored.row) return { status: 'denied', reason: 'empty' };
      return { status: 'posted', message: this.deliver(stored.row, bot.clientId) };
    }
  }

  /**
   * Output side of the mandatory pipeline (spec 039): existing output filter (ordinary PII
   * redaction/hold), then deterministic guard rules + hidden values/canary, then Moderation and
   * Bedrock Guardrails. A private-card disclosure is a hidden-value leak and is blocked, never approved.
   */
  async assessBotOutput(bot: BotOutgoing, options: AssessBotOptions): Promise<BotAssessment> {
    const result = await this.gate.check(
      { roomId: bot.roomId, ownerId: bot.userId, authorKind: bot.authorKind },
      bot.text,
    );
    if (result.outcome === 'card_expired') return { status: 'card_expired' };
    const { decision } = result;
    if (decision.findings.some((f) => f.kind === 'disclosure')) {
      return {
        status: 'guard_refused',
        verdict: { verdict: 'block', phase: 'output', stage: 'rules', code: 'private_data' },
      };
    }
    const verdict = await this.aiGuard.checkOutput({
      text: decision.text,
      path: options.path,
      roomId: bot.roomId,
      ownerId: bot.userId,
      allowMemberNames: bot.kind !== 'request',
      ...(options.sourceId ? { sourceId: options.sourceId } : {}),
      ...(options.canary ? { canary: options.canary } : {}),
      ...(options.hiddenValues ? { hiddenValues: options.hiddenValues } : {}),
    });
    if (verdict.verdict !== 'allow') return { status: 'guard_refused', verdict };
    return { status: 'assessed', decision };
  }

  private async bundleSnapshot(
    db: Prisma.TransactionClient | PrismaService,
    roomId: string,
    bundleId: string,
  ): Promise<{ version: string; texts: string[] }> {
    const rows = await db.message.findMany({
      where: { roomId, bundleId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, text: true },
    });
    return {
      version: rows
        .map((row) => row.id)
        .sort()
        .join(','),
      texts: rows.map((row) => row.text),
    };
  }

  /** Check the combined bundle text and return the exact snapshot that was checked. */
  async prepareBundleCheck(
    bot: BotOutgoing,
    candidateText: string,
  ): Promise<{ version: string; verdict: GuardVerdict }> {
    if (bot.bundleId === undefined) {
      return {
        version: '',
        verdict: { verdict: 'allow', phase: 'output', stage: 'rules', code: 'clean' },
      };
    }
    const snapshot = await this.bundleSnapshot(this.prisma, bot.roomId, bot.bundleId);
    const verdict = await this.aiGuard.checkOutput({
      path: 'mention_all_combined',
      roomId: bot.roomId,
      ownerId: bot.userId,
      sourceId: bot.bundleId,
      allowMemberNames: true,
      ...(bot.guard?.canary ? { canary: bot.guard.canary } : {}),
      text: [...snapshot.texts, candidateText].join('\n'),
    });
    return { version: snapshot.version, verdict };
  }

  /** True when the bundle answers under the room lock equal the checked snapshot. */
  async bundleVersionMatches(
    tx: Prisma.TransactionClient,
    roomId: string,
    bundleId: string,
    expectedVersion: string,
  ): Promise<boolean> {
    const snapshot = await this.bundleSnapshot(tx, roomId, bundleId);
    return snapshot.version === expectedVersion;
  }

  /** Save a prepared reply's refusal and an optional notice before committing its receipt. */
  async persistGuardRefusal(
    tx: Prisma.TransactionClient,
    bot: BotOutgoing,
    verdict: GuardVerdict,
    sourceId: string,
  ) {
    await this.auditGuardRefusal(bot, verdict, sourceId, tx);
    const text = noticeForVerdict(verdict);
    if (!text) return null;
    const [notice] = await tx.message.createManyAndReturn({
      data: [
        {
          roomId: bot.roomId,
          authorKind: 'system',
          kind: 'system',
          text,
          guardNoticeFor: sourceId,
        },
      ],
      skipDuplicates: true,
    });
    return notice;
  }

  private async auditGuardRefusal(
    bot: Pick<BotOutgoing, 'roomId' | 'userId' | 'authorKind'>,
    verdict: GuardVerdict,
    sourceId?: string,
    tx?: Prisma.TransactionClient,
    action: 'guard' | 'read' = 'guard',
  ) {
    if (bot.userId !== null) {
      await this.audit.record(
        {
          kind: 'denied',
          action,
          rule: 'ai_guard',
          stage: verdict.stage,
          code: verdict.code,
          verdict: verdict.verdict,
          policyVersion: AI_GUARD_POLICY_VERSION,
          ...(sourceId ? { sourceId } : {}),
          roomId: bot.roomId,
          ownerId: bot.userId,
          answerer: bot.authorKind === 'agent' ? 'agent' : 'proxy',
        },
        tx,
      );
    }
  }

  /**
   * Record a refused `room.read` or `rooms.list` for the owner only (spec 039 FR-020). The room gets
   * no notice: nobody asked a question, and notices would push the conversation out of the window.
   */
  async refuseRead(roomId: string, ownerId: string, verdict: GuardVerdict): Promise<void> {
    const bot = { roomId, userId: ownerId, authorKind: 'agent' } as const;
    await this.auditGuardRefusal(bot, verdict, undefined, undefined, 'read');
  }

  /** Record a guard refusal for the owner (stable codes only) and post one neutral room notice. */
  async refuseGuard(
    bot: Pick<BotOutgoing, 'roomId' | 'userId' | 'authorKind'>,
    verdict: GuardVerdict,
    sourceId?: string,
  ): Promise<{ status: 'denied'; reason: 'guard_blocked' | 'guard_unavailable' | 'guard_limit' }> {
    await this.auditGuardRefusal(bot, verdict, sourceId);
    const notice = noticeForVerdict(verdict);
    if (notice) await this.noticeOnce(bot.roomId, sourceId, notice);
    const reason =
      verdict.verdict === 'block'
        ? 'guard_blocked'
        : verdict.verdict === 'limit'
          ? 'guard_limit'
          : 'guard_unavailable';
    this.logDecision(bot as BotOutgoing, reason, 0);
    return { status: 'denied', reason };
  }

  /**
   * Post a fixed server notice to the whole room at most once per source question. True when
   * this call posted it.
   */
  async noticeOnce(roomId: string, sourceId: string | undefined, text: string): Promise<boolean> {
    if (sourceId) {
      const existing = await this.prisma.message.findUnique({
        where: { guardNoticeFor: sourceId },
        select: { id: true },
      });
      if (existing) return false;
    }
    try {
      await this.post({
        roomId,
        userId: null,
        authorKind: 'system',
        kind: 'system',
        text,
        ...(sourceId ? { guardNoticeFor: sourceId } : {}),
      });
      return true;
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? (error as { code?: unknown }).code
          : undefined;
      if (sourceId && code === 'P2002') return false;
      throw error;
    }
  }

  /**
   * Store a checked proxy or agent message whose decision is `allow` or `redact` (or an approved
   * hold) inside `tx`, with its audit entry for every post (spec 018). Returns null, and
   * stores nothing, when the checked text is empty. Call `deliver` after the transaction commits.
   */
  async persistChecked(
    tx: Prisma.TransactionClient,
    bot: BotOutgoing,
    decision: OutputDecision,
  ): Promise<Prisma.MessageGetPayload<object> | null> {
    if (decision.text.trim() === '') {
      this.logDecision(bot, 'denied_empty', decision.findings.length);
      return null;
    }
    const targetId =
      bot.bundleId === undefined
        ? undefined
        : await this.mentions.claimAnswer(tx, bot.bundleId, bot.userId, bot.authorKind);
    if (bot.bundleId !== undefined && !targetId) return null;
    const labels = protectionLabels(decision.findings);
    const stored = await tx.message.create({
      data: { ...this.rowOf(bot, decision.text), protectionLabels: labels },
    });
    await this.audit.record(
      {
        kind: labels.length > 0 ? 'redacted' : 'post',
        roomId: bot.roomId,
        ownerId: bot.userId,
        answerer: bot.authorKind,
        messageId: stored.id,
        findings: decision.findings,
        ...(bot.authorKind === 'proxy' && bot.basis ? { basis: bot.basis } : {}),
      },
      tx,
    );
    if (targetId)
      await tx.mentionAllTarget.update({
        where: { id: targetId },
        data: { answeredMessageId: stored.id },
      });
    this.logDecision(bot, labels.length > 0 ? 'redact' : 'allow', decision.findings.length, {
      message_id: stored.id,
    });
    return stored;
  }

  /**
   * Judge conversation order before a proxy's model call (spec 015 FR-002) or before publishing
   * an approved hold. A refusal is recorded like any other; null means the post may proceed.
   * Pass the caller's transaction to lock and judge atomically with its own writes.
   */
  async refuseByOrder(
    bot: BotOutgoing,
    tx?: Prisma.TransactionClient,
  ): Promise<Extract<PostResult, { status: 'denied' }> | null> {
    if (!tx) return this.prisma.$transaction((t) => this.refuseBeforeModel(t, bot));
    // A 061 retry makes its last check before the model inside its own transaction. Other
    // callers with a transaction are saving a finished message, not starting a model.
    return bot.multiRetry ? this.refuseBeforeModel(tx, bot) : this.checkOrder(tx, bot);
  }

  /**
   * Also refuse a proxy while a prepared personal reply (062) is being processed. The claim and
   * this check both hold the room lock, so whichever comes first is seen by the other. Only the
   * proxy's own owner counts, or the AIs selected for a 061 retry: the stored mentions also name
   * people, whose assistants must not stop the selected one. Preparing alone reserves nothing.
   */
  private async refuseBeforeModel(
    tx: Prisma.TransactionClient,
    bot: BotOutgoing,
  ): Promise<Extract<PostResult, { status: 'denied' }> | null> {
    const refusal = await this.checkOrder(tx, bot);
    if (
      refusal ||
      bot.authorKind !== 'proxy' ||
      !bot.replyToId ||
      bot.bundleId ||
      bot.humanApproved
    )
      return refusal;
    const pending = await tx.mentionReplyIntent.findFirst({
      where: {
        sourceId: bot.replyToId,
        state: 'processing',
        expiresAt: { gt: this.clock.now() },
        binding: { userId: { in: [...(bot.multiRetry?.targets ?? [bot.userId])] } },
      },
      select: { sourceId: true },
    });
    return pending ? { status: 'denied', reason: 'duplicate' } : null;
  }

  private async botAccessRefusal(
    tx: Prisma.TransactionClient,
    bot: BotOutgoing,
    now: Date,
  ): Promise<Extract<PostResult, { status: 'denied' }> | null> {
    if (bot.humanApproved === true) {
      // The owner's account gate was rechecked inside the approval transaction; human writes
      // never require a room AI binding (spec 046 FR-010/FR-029).
      return null;
    }
    if (bot.readOnlyLinkId !== undefined) {
      const link = await tx.connectionLink.findUnique({
        where: { id: bot.readOnlyLinkId },
        select: { userId: true, roomId: true, status: true, readOnlyExpiresAt: true },
      });
      if (
        !link ||
        link.userId !== bot.userId ||
        link.roomId !== bot.roomId ||
        link.status !== 'read_only_approved' ||
        !link.readOnlyExpiresAt ||
        link.readOnlyExpiresAt <= now
      ) {
        this.logDecision(bot, 'denied_connection_changed', 0);
        return { status: 'denied', reason: 'connection_changed' };
      }
    }
    const access = await this.aiGate.canAccessAgentRoom(
      tx,
      bot.userId,
      bot.roomId,
      now,
      bot.grantId ? { grantId: bot.grantId } : {},
    );
    if (!access) {
      // Path B read-only replies are AI messages too and never bypass the personal AI gate or
      // the explicit room binding. They fail closed with the HTTP gate contract.
      if (bot.readOnlyLinkId !== undefined) throw new AiConnectionRequiredException();
      this.logDecision(bot, 'denied_connection_changed', 0);
      return { status: 'denied', reason: 'connection_changed' };
    }
    if (
      bot.callerUserId !== undefined &&
      !(await this.aiGate.canAccessHumanRoom(tx, bot.callerUserId, bot.roomId, now))
    ) {
      this.logDecision(bot, 'denied_connection_changed', 0);
      return { status: 'denied', reason: 'connection_changed' };
    }
    return null;
  }

  /** The @모두 question still waits for this owner's AI (036). Call under the room lock. */
  private async bundleRefusal(
    tx: Prisma.TransactionClient,
    bot: BotOutgoing,
    now: Date,
  ): Promise<Extract<PostResult, { status: 'denied' }> | null> {
    const { bundleId } = bot;
    if (bundleId === undefined) return null;
    const check = await this.mentions.validateAnswer(tx, {
      roomId: bot.roomId,
      messageId: bundleId,
      ownerId: bot.userId,
      authorKind: bot.authorKind,
      now,
    });
    if (!check.ok) {
      if (check.reason === 'expired')
        void this.mentions.notify(bot.userId, bot.roomId, bundleId, 'late');
      await this.audit.record(
        {
          kind: 'denied',
          action: 'post',
          rule: check.rule,
          roomId: bot.roomId,
          ownerId: bot.userId,
          answerer: bot.authorKind,
        },
        tx,
      );
      this.logDecision(bot, `denied_${check.rule}`, 0);
      return { status: 'denied', reason: check.reason };
    }
    return null;
  }

  /**
   * The owner turned AI access off and on after this question (spec 063 FR-004). What the owner
   * approved or confirmed themselves may still be sent. Call under the room lock.
   */
  private async closedQuestionRefusal(
    tx: Prisma.TransactionClient,
    bot: BotOutgoing,
  ): Promise<Extract<PostResult, { status: 'denied' }> | null> {
    // checkOrder clears `replyToId` for a second answer, so keep the question it answers.
    bot.answeredQuestionId ??= bot.replyToId;
    if (!bot.answeredQuestionId || bot.humanApproved || bot.ownerConfirmed) return null;
    const source = await tx.message.findFirst({
      where: { id: bot.answeredQuestionId, roomId: bot.roomId },
      select: { authorKind: true, mentions: true, mentionAll: true, createdAt: true },
    });
    const owner = { userId: bot.userId, agentId: bot.userId };
    if (
      !source ||
      !isClosedQuestion(source, owner, await questionStart(tx, bot.roomId, bot.userId))
    )
      return null;
    this.logDecision(bot, 'denied_connection_changed', 0);
    return { status: 'denied', reason: 'connection_changed' };
  }

  /**
   * Lock the room and judge conversation order for an agent post. On refusal, record it for the
   * owner (012 US5.2) and return the result; otherwise null.
   */
  private async checkOrder(
    tx: Prisma.TransactionClient,
    bot: BotOutgoing,
  ): Promise<Extract<PostResult, { status: 'denied' }> | null> {
    await lockRoom(tx, bot.roomId);
    const now = this.clock.now();
    const accessRefusal = await this.botAccessRefusal(tx, bot, now);
    if (accessRefusal) return accessRefusal;
    const closedQuestion = await this.closedQuestionRefusal(tx, bot);
    if (closedQuestion) return closedQuestion;
    // The first check precedes output processing; the final check and insert share this lock.
    if (
      bot.authorKind === 'proxy' &&
      bot.multiRetry &&
      !(await retryStillNeeded(tx, bot, bot.multiRetry, now))
    )
      return { status: 'denied', reason: 'empty' };
    const bundleRefusal = await this.bundleRefusal(tx, bot, now);
    if (bundleRefusal) return bundleRefusal;
    // Only the first answer to a mention skips the cap (spec 021 FR-001, 036 FR-004). Another
    // answer by the same owner's proxy or agent is an ordinary post: it is counted, and stored
    // without `replyToId`. A proxy never answers the same question twice. Mention-all answers
    // have a separate bundle reference and never count as personal mention replies.
    if (bot.replyToId !== undefined && bot.bundleId === undefined) {
      const answered = await tx.message.findFirst({
        where: {
          roomId: bot.roomId,
          userId: bot.userId,
          authorKind: { in: ['proxy', 'agent'] },
          replyToId: bot.replyToId,
        },
        select: { id: true },
      });
      if (answered) {
        if (bot.authorKind === 'proxy') return { status: 'denied', reason: 'empty' };
        bot.replyToId = undefined;
      }
    }
    // Default silence for an unmentioned proxy post: only exception ② allows it, and only for
    // the specific voting card it references while this AI's owner has no vote yet
    // (012 FR-005, 017 US3.3, 024 US4.3).
    if (bot.replyToId === undefined && bot.authorKind === 'proxy') {
      const card = await tx.delegationCard.findUnique({
        where: { roomId_userId: { roomId: bot.roomId, userId: bot.userId } },
        select: { validUntil: true },
      });
      if (card?.validUntil && isCardExpired({ valid_until: card.validUntil.toISOString() }, now)) {
        this.logDecision(bot, 'denied_card_expired', 0);
        return { status: 'denied', reason: 'card_expired' };
      }
      const pending = bot.requestId
        ? await tx.schedulingRequest.findFirst({
            where: {
              id: bot.requestId,
              roomId: bot.roomId,
              status: 'voting',
              votes: { none: { userId: bot.userId } },
            },
            select: { id: true },
          })
        : null;
      const unmentioned = evaluateUnmentioned(
        bot.bundleId !== undefined ? 'room_wide_call' : pending ? 'pending_card_answer' : undefined,
      );
      if (unmentioned.action !== 'allow') {
        await this.audit.record(
          {
            kind: 'denied',
            action: 'post',
            rule: 'unmentioned_silent',
            roomId: bot.roomId,
            ownerId: bot.userId,
            answerer: bot.authorKind,
          },
          tx,
        );
        this.logDecision(bot, 'denied_unmentioned_silent', 0);
        return { status: 'denied', reason: 'unmentioned_silent' };
      }
    }
    const select = {
      id: true,
      authorKind: true,
      kind: true,
      userId: true,
      createdAt: true,
      replyToId: true,
      bundleId: true,
    } as const;
    const nonNeutralKind = {
      kind: { notIn: ['system', 'vote', 'confirmation'] as ('system' | 'vote' | 'confirmation')[] },
    };
    const [latest, mine] = await Promise.all([
      tx.message.findMany({
        // Neutral notices never count for or break a run (012 D-26), so filter them before the
        // limit; otherwise 50 notices could hide an older run of three bot posts.
        where: { roomId: bot.roomId, authorKind: { not: 'system' }, ...nonNeutralKind },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 50,
        select,
      }),
      tx.message.findMany({
        where: {
          roomId: bot.roomId,
          userId: bot.userId,
          authorKind: { in: ['proxy', 'agent'] },
          ...nonNeutralKind,
          createdAt: { gt: new Date(now.getTime() - RATE_WINDOW_MS) },
        },
        select,
      }),
    ]);
    const rows = new Map([...latest, ...mine].map((m) => [m.id, m]));
    const recent: OrderMessage[] = [...rows.values()]
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1))
      .map((m) => ({
        authorKind: m.authorKind,
        kind: m.kind,
        ownerId: m.userId,
        createdAt: m.createdAt,
        mentionReply: m.replyToId !== null && m.bundleId === null,
      }));
    const decision: OrderDecision = judgeConversationOrder({
      ownerId: bot.userId,
      authorKind: bot.authorKind,
      mentionReply: bot.replyToId !== undefined && bot.bundleId === undefined,
      now,
      recent,
    });
    if (decision.allow) return null;
    if (bot.bundleId !== undefined) await this.mentions.closeTarget(bot.bundleId, bot.userId, tx);
    await this.audit.record(
      {
        kind: 'denied',
        action: 'post',
        rule: decision.rule,
        roomId: bot.roomId,
        ownerId: bot.userId,
        answerer: bot.authorKind,
      },
      tx,
    );
    this.logDecision(bot, `denied_${decision.rule}`, 0);
    return decision.rule === 'rate_limit'
      ? { status: 'denied', reason: 'rate_limit', retryAfter: decision.retryAfter }
      : { status: 'denied', reason: 'consecutive_bot' };
  }

  /** What the room gets for this question, decided from the owner's public part alone (055). */
  async routeFixedQuestion(
    input: DirectSituationReplyInput,
  ): Promise<ReturnType<typeof fixedQuestionRoute> | 'other' | 'silent'> {
    return this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, input.roomId);
      const context = await fixedQuestionContext(tx, input, this.clock.now());
      return typeof context === 'string' ? context : fixedQuestionRoute(context);
    });
  }

  /** Prepare privately, then authorize and commit the direct reply together. */
  async postDirectSituationReply(input: DirectSituationReplyInput): Promise<ChatMessage | null> {
    const bot: BotOutgoing = {
      roomId: input.roomId,
      userId: input.ownerId,
      authorKind: 'proxy',
      text: '',
      replyToId: input.sourceId,
    };
    const prepared = await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, input.roomId);
      const now = this.clock.now();
      const context = await directSituationReplyContext(tx, input, now);
      if (!context || (await this.refuseByOrder(bot, tx))) return null;
      return { text: context.answer.text, snapshot: context.snapshot };
    });
    if (!prepared) return null;

    const stored = await this.prisma
      .$transaction(async (tx) => {
        await lockRoom(tx, input.roomId);
        const now = this.clock.now();
        const context = await directSituationReplyContext(tx, input, now);
        if (context?.snapshot !== prepared.snapshot || (await this.refuseByOrder(bot, tx))) {
          return null;
        }
        if (context.answer.text !== prepared.text) return null;
        const basis = await directSituationReplyBasis(tx, input, context);
        const row = await this.persistChecked(
          tx,
          { ...bot, ...(basis ? { basis } : {}) },
          { action: 'allow', text: prepared.text, findings: [] },
        );
        // Any mismatch or error here rolls back both the message and its audit. No history
        // reader can see the row before this transaction commits.
        const final = await directSituationReplyContext(tx, input, this.clock.now());
        if (final?.snapshot !== prepared.snapshot) throw new DirectSituationReplyChanged();
        return row;
      })
      .catch((error: unknown) => {
        if (error instanceof DirectSituationReplyChanged) return null;
        throw error;
      });

    if (!stored) return null;

    // History is authorized at commit. Delivery has its own fence: permissions may have
    // changed while the committed result was being returned to this process.
    return this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, input.roomId);
      const row = await tx.message.findUnique({ where: { id: stored.id } });
      if (!row || row.text !== prepared.text) return null;
      const now = this.clock.now();
      const context = await directSituationReplyContext(tx, input, now);
      if (context?.snapshot !== prepared.snapshot || context.answer.text !== row.text) return null;
      // The message is already committed. Hold the room lock through the synchronous emit.
      const final = await directSituationReplyContext(tx, input, this.clock.now());
      return final?.snapshot === prepared.snapshot ? this.deliver(row) : null;
    });
  }

  /** Send a stored message to the room's members. */
  deliver(stored: Prisma.MessageGetPayload<object>, clientId?: string): ChatMessage {
    const message = toChatMessage(stored, clientId);
    this.realtime.broadcast(message);
    if (stored.bundleId && stored.userId)
      endHandoff(this.realtime, stored.roomId, stored.bundleId, stored.userId);
    return message;
  }

  /** Prepared replies also commit their result inside the same transaction. */
  async persistHold(
    tx: Prisma.TransactionClient,
    bot: BotOutgoing,
    decision: OutputDecision,
    now: Date,
  ) {
    const expiresAt = new Date(now.getTime() + HOLD_TTL_MS);
    const row = await tx.heldMessage.create({
      data: {
        roomId: bot.roomId,
        ownerId: bot.userId,
        authorKind: bot.authorKind,
        kind: bot.kind ?? 'chat',
        mentions: bot.mentions ?? [],
        replyToId: bot.replyToId ?? null,
        requestId: bot.requestId ?? null,
        bundleId: bot.bundleId ?? null,
        agentProvider: bot.authorKind === 'agent' ? (bot.agentProvider ?? null) : null,
        // The candidate with phone numbers, addresses and account numbers already replaced
        // (005 US2.2); findings without spans or values, for the owner's review.
        text: decision.text,
        findings: toAuditFindings(decision.findings) as unknown as Prisma.InputJsonValue,
        createdAt: now,
        expiresAt,
      },
      select: { id: true },
    });
    await this.audit.record(
      {
        kind: 'held',
        roomId: bot.roomId,
        ownerId: bot.userId,
        answerer: bot.authorKind,
        holdId: row.id,
        findings: decision.findings,
      },
      tx,
    );
    return { holdId: row.id, expiresAt } as const;
  }

  scheduleHold(
    bot: BotOutgoing,
    decision: OutputDecision,
    outcome: { holdId: string; expiresAt: Date },
  ) {
    this.expiry.schedule(outcome.expiresAt);
    this.logDecision(bot, 'needs_approval', decision.findings.length, {
      hold_id: outcome.holdId,
    });
  }

  /** Keep a `needs_approval` message for its owner only (spec 011 FR-003). Nothing is sent. */
  private async hold(bot: BotOutgoing, decision: OutputDecision): Promise<PostResult> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, bot.roomId);
      const now = this.clock.now();
      // Access or the question may have closed while the output was being checked.
      const refused =
        (await this.botAccessRefusal(tx, bot, now)) ??
        (await this.closedQuestionRefusal(tx, bot)) ??
        (await this.bundleRefusal(tx, bot, now));
      if (refused) return { refused } as const;
      if (bot.onLocked) await bot.onLocked(tx, now);
      return this.persistHold(tx, bot, decision, now);
    });
    if ('refused' in outcome) return outcome.refused;
    this.scheduleHold(bot, decision, outcome);
    return { status: 'held' };
  }

  private rowOf(outgoing: OutgoingMessage, text: string) {
    return {
      roomId: outgoing.roomId,
      userId: outgoing.userId,
      authorKind: outgoing.authorKind,
      kind: outgoing.kind ?? 'chat',
      text,
      mentions: outgoing.mentions ?? [],
      replyToId: outgoing.replyToId ?? null,
      requestId: outgoing.requestId ?? null,
      mentionAll: outgoing.authorKind === 'human' ? (outgoing.mentionAll ?? false) : false,
      bundleId: outgoing.bundleId ?? null,
      guardNoticeFor: outgoing.guardNoticeFor ?? null,
      subjectUserId: outgoing.subjectUserId ?? null,
      ownerConfirmed: outgoing.authorKind === 'proxy' && (outgoing.ownerConfirmed ?? false),
      agentProvider: outgoing.authorKind === 'agent' ? (outgoing.agentProvider ?? null) : null,
    };
  }

  /** Ids, decision and a count only; never text, matched values or card values (constitution X). */
  private logDecision(
    bot: BotOutgoing,
    action: string,
    findingCount: number,
    ids: { message_id?: string; hold_id?: string } = {},
  ): void {
    this.logger.log(
      JSON.stringify({
        event: 'output_gate.decision',
        room_id: bot.roomId,
        ...ids,
        author_kind: bot.authorKind,
        action,
        finding_count: findingCount,
      }),
    );
  }

  /**
   * One read window for an agent (spec 019 FR-003), before any scope filtering. Without a cursor
   * or with `before`, the newest `limit` messages (older than `before`); with `since` or `after`,
   * the oldest `limit` messages created after that time or message. Returns null when `before`
   * or `after` is not a message of this room. Sentences an owner confirmed for the people in the
   * room (spec 055 FR-012) do not exist here; excluding them in the query keeps pages full.
   * Callers check membership.
   */
  async readWindow(
    roomId: string,
    limit: number,
    cursor: { before?: string; after?: string; since?: Date },
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ReadWindow | null> {
    if (cursor.since || cursor.after) {
      let where: Prisma.MessageWhereInput;
      if (cursor.after) {
        const anchor = await db.message.findFirst({
          where: { id: cursor.after, roomId, ownerConfirmed: false },
          select: { id: true, createdAt: true },
        });
        if (!anchor) return null;
        // (createdAt, id) order, so messages in the same millisecond are neither lost nor repeated.
        where = {
          roomId,
          ownerConfirmed: false,
          OR: [
            { createdAt: { gt: anchor.createdAt } },
            { createdAt: anchor.createdAt, id: { gt: anchor.id } },
          ],
        };
      } else {
        where = { roomId, ownerConfirmed: false, createdAt: { gt: cursor.since } };
      }
      const rows = await db.message.findMany({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: limit + 1,
      });
      const window = rows.slice(0, limit);
      const hasMore = rows.length > limit;
      const last = window.at(-1);
      return {
        messages: window.map((m) => toChatMessage(m)),
        has_more: hasMore,
        ...(hasMore && last ? { next_after: last.id } : {}),
      };
    }
    if (cursor.before) {
      const anchor = await db.message.findFirst({
        where: { id: cursor.before, roomId, ownerConfirmed: false },
        select: { id: true },
      });
      if (!anchor) return null;
    }
    const page = await this.history(roomId, limit, cursor.before, db, { ownerConfirmed: false });
    const first = page.messages[0];
    return {
      ...page,
      ...(page.has_more && first ? { next_before: first.id } : {}),
    };
  }

  /** A page of history, newest page first, returned oldest first. Callers check membership. */
  async history(
    roomId: string,
    limit: number,
    before?: string,
    db: Prisma.TransactionClient = this.prisma,
    only: Prisma.MessageWhereInput = {},
  ): Promise<MessageHistoryPage> {
    const rows = await db.message.findMany({
      where: { ...only, roomId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(before ? { cursor: { id: before }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    return {
      messages: rows
        .slice(0, limit)
        .reverse()
        .map((m) => toChatMessage(m)),
      has_more: hasMore,
    };
  }
}

/**
 * Keep the notice atomic with consent. The caller broadcasts only after commit. A text that names
 * a person needs `subjectUserId`, so account deletion can remove the name (#335).
 */
export function storeSystemNotice(
  tx: Prisma.TransactionClient,
  roomId: string,
  text: string,
  card: { kind: 'vote'; requestId: string } | { kind: 'system'; subjectUserId?: string } = {
    kind: 'system',
  },
) {
  return tx.message.create({ data: { roomId, authorKind: 'system', text, ...card } });
}

/** The single message-row creation helper used by plain human messages and @모두 questions. */
export function createHumanMessageRow(
  tx: Prisma.TransactionClient,
  data: {
    roomId: string;
    userId: string;
    text: string;
    mentions: string[];
    mentionAll?: boolean;
    clientId?: string | null;
  },
) {
  return tx.message.create({
    data: {
      roomId: data.roomId,
      userId: data.userId,
      authorKind: 'human',
      kind: 'chat',
      text: data.text,
      mentions: data.mentions,
      mentionAll: data.mentionAll ?? false,
      clientId: data.clientId ?? null,
    },
  });
}
