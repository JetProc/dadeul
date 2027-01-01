import {
  isClosedQuestion,
  judgeProxyVote,
  MAX_EXCEPTION_POSTS,
  type PrivateCard,
  type PublicCard,
  RATE_WINDOW_MS,
  restoreCard,
} from '@dadeul/privacy-guard';
import {
  type AgentVoteNoticeView,
  type ApprovalAskInput,
  type ApprovalView,
  type CandidateView,
  CreateRequestInput,
  type MemberSlotStatus,
  type RequestCreateInput,
  type RequestCreateOutput,
  type RequestStatus,
  type RequestView,
  type RequestVoteRefusal,
} from '@dadeul/room-protocol';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { z } from 'zod';
import { GuardRefusedError } from '../ai-guard/ai-guard.types.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { type BotOutgoing, MessagesService, storeSystemNotice } from '../chat/messages.service.js';
import { RealtimeService } from '../chat/realtime.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { requestCreateEnabled } from '../common/request-create-flag.js';
import type { Prisma } from '../generated/prisma/client.js';
import { providerDisplayName } from '../oauth/providers.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom } from '../privacy/privacy-settings.service.js';
import { questionStart } from '../privacy/question-start.js';
import {
  type Candidate,
  type CandidateCard,
  CandidateRequestError,
  computeCandidates,
} from './candidates.js';

/** Approval lifetime (spec 012 D-22). */
export const APPROVAL_TTL_MS = 60 * 60 * 1000;
/** Re-requests of an expired calendar approval per member per request (S-08). */
export const MAX_APPROVAL_REREQUESTS = 3;
/** Requests, candidates and votes go 30 days after confirming or cancelling (S-07). */
export const CLOSED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const PURGE_INTERVAL_MS = 60 * 60 * 1000;

/** Fixed server texts. */
export const SCHEDULING_TEXT = {
  requested: (title: string) => `약속 요청: ${title}`,
  /** The web shows request messages as plain notices, so the text says whose AI asked (054). */
  requestedByAgent: (owner: string, title: string) => `${owner}의 AI가 대신 약속 요청: ${title}`,
  vote: (title: string) => `후보 시간 투표: ${title}`,
  none: '함께 되는 시간이 없어요. 날짜나 시간 범위를 넓혀 다시 요청해 주세요.',
  confirmed: (title: string) => `약속 확정: ${title}`,
} as const;

/** Server-owned calendar approval text, bound to the confirmed slot (012 D-24, 017 US2.5). */
export function calendarApprovalSummary(title: string, start: string, end: string): string {
  return `${title} 캘린더에 추가 (${start} ~ ${end})`.slice(0, 300);
}

/** Approval kind for a request the owner did not ask for (spec 054 FR-003). */
export const REQUEST_CREATE_APPROVAL = 'request.create';

/** Everything the approval would create, so approving never covers unseen details (045). */
export function createApprovalSummary(form: CreateRequestInput, fromOther = false): string {
  const days =
    form.date_from === form.date_to
      ? summaryDate(form.date_from)
      : `${summaryDate(form.date_from)}~${summaryDate(form.date_to)}`;
  const window = form.window ? `, ${form.window.start}~${form.window.end}` : '';
  const zone = form.time_zone === 'Asia/Seoul' ? '한국 시간' : `시간대 ${form.time_zone}`;
  // Says only that it came from someone else: no name, no text (US2.6).
  const origin = fromOther ? '\n다른 구성원의 메시지를 보고 AI가 제안했어요.' : '';
  return `약속 투표 만들기: ${form.title} (${days}${window}, ${form.duration_minutes}분, ${zone})${origin}`;
}

const SUMMARY_WEEKDAYS = '일월화수목금토';

/** `2026-12-26` as `12월 26일 (토)`, read as a calendar date (no time zone shift). */
function summaryDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return date;
  const weekday = SUMMARY_WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${month}월 ${day}일 (${weekday})`;
}

/** An older mention no longer speaks for the owner (US2.5). */
const MENTION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** How long a cancel, an open question or a refusal outweighs the agent's word (US2.7, US4.2). */
const DOUBT_MS = 60 * 60 * 1000;

const CreatePayload = z.object({ form: CreateRequestInput, provider: z.string().min(1) });
type CreatePayload = z.infer<typeof CreatePayload>;
type CreateBasis = 'room_mention' | 'agent_claim' | 'owner_confirmed';

export interface AgentCreateContext {
  provider: string;
  grantId?: string;
  /** Input guard; throws `GuardRefusedError` when refused. */
  checkInput: () => Promise<void>;
}

type StoredMessage = Prisma.MessageGetPayload<object>;
/** A request stored with its room messages, to be delivered once the transaction commits. */
interface StoredRequest {
  id: string;
  roomId: string;
  status: RequestStatus;
  messages: StoredMessage[];
}

type AgentCreateJudgement =
  | { done: RequestCreateOutput | null }
  /** Create now. */
  | { basis: Exclude<CreateBasis, 'owner_confirmed'>; bot: BotOutgoing }
  /** Ask the owner first. */
  | { basis: null; fromOther: boolean };

type Db = Prisma.TransactionClient;
type ApprovalScope = { ownerId: string; roomId: string; requestId: string | null; kind: string };

/**
 * Scheduling requests (spec 017): request → candidates from public time fields only (016) →
 * votes → confirmation by the requester or room owner → one calendar.add approval per member →
 * ICS only after the member's own approval. Nothing is added to any calendar by the server.
 */
@Injectable()
export class SchedulingService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MessagesService) private readonly messages: MessagesService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.purge(), PURGE_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async create(
    userId: string,
    roomId: string,
    input: CreateRequestInput,
    auth?: AuthUser,
  ): Promise<RequestView> {
    const now = this.clock.now();
    const request = await this.prisma.$transaction(async (tx) => {
      if (!(await this.isMember(userId, roomId, tx))) throw new NotFoundException();
      await this.gate.assertAccountGate(tx, userId, now, {
        ...(auth ? { auth } : {}),
        roomId,
      });
      return tx.schedulingRequest.create({
        data: requestData(roomId, userId, input),
      });
    });
    let candidates: Candidate[];
    try {
      candidates = await this.candidatesFor(this.prisma, roomId, input, now);
    } catch (error) {
      await this.prisma.schedulingRequest.delete({ where: { id: request.id } });
      if (error instanceof CandidateRequestError) throw new BadRequestException(error.code);
      throw error;
    }
    await this.say(
      roomId,
      userId,
      'request',
      SCHEDULING_TEXT.requested(input.title),
      request.id,
      auth,
    );
    this.event(roomId, request.id, 'open', true);
    if (candidates.length === 0) {
      await this.say(roomId, null, 'system', SCHEDULING_TEXT.none);
    } else {
      await this.prisma.$transaction(async (tx) => {
        await this.openVoting(tx, request.id, candidates);
      });
      await this.say(roomId, null, 'vote', SCHEDULING_TEXT.vote(input.title), request.id);
      this.event(roomId, request.id, 'voting');
    }
    return this.view(userId, request.id);
  }

  /**
   * `request.create` (spec 054): create at once when the owner asked, otherwise ask the owner.
   * Permission, duplicates and conversation order are judged before the checks that call out, and
   * again under the room lock right before storing. Null when the room or source message is not
   * visible. Throws `CandidateRequestError` for impossible dates.
   */
  async agentCreate(
    userId: string,
    input: RequestCreateInput,
    ctx: AgentCreateContext,
  ): Promise<RequestCreateOutput | null> {
    const { room_id: roomId, asked_by_user: _asked, source_message_id: _source, ...form } = input;
    // Refuse impossible dates before anything is judged, asked or stored.
    computeCandidates(toCandidateRequest(form), [], { now: this.clock.now() });
    const first = await this.prisma.$transaction((tx) =>
      this.judgeAgentCreate(tx, userId, input, form, ctx),
    );
    if ('done' in first) return first.done;
    await ctx.checkInput();
    const refusal = await this.checkTitle(
      { roomId, userId, authorKind: 'agent', text: form.title },
      'mcp_room_post',
      input.source_message_id,
    );
    if (refusal === 'private_info') return { status: 'denied', rule: refusal };
    if (refusal) throw new GuardRefusedError(refusal);

    const outcome = await this.prisma.$transaction(async (tx) => {
      const now = this.clock.now();
      const again = await this.judgeAgentCreate(tx, userId, input, form, ctx);
      if ('done' in again) return { output: again.done };
      if (again.basis === null)
        return {
          output: await this.askToCreate(tx, userId, roomId, form, again.fromOther, ctx, now),
        };
      const stored = await this.storeAgentRequest(tx, again.bot, form, now, {
        basis: again.basis,
        ...(again.basis === 'room_mention' && input.source_message_id
          ? { sourceMessageId: input.source_message_id }
          : {}),
      });
      return { stored };
    });
    if (!('stored' in outcome) || !outcome.stored) return outcome.output ?? null;
    this.publish(outcome.stored);
    return createdOutput(outcome.stored, false);
  }

  /** Locks the room. A refusal is audited in `tx`, so callers must let the transaction commit. */
  private async judgeAgentCreate(
    tx: Db,
    userId: string,
    input: RequestCreateInput,
    form: CreateRequestInput,
    ctx: AgentCreateContext,
  ): Promise<AgentCreateJudgement> {
    const { room_id: roomId, source_message_id: sourceId } = input;
    await lockRoom(tx, roomId);
    const now = this.clock.now();
    const grant = ctx.grantId ? { grantId: ctx.grantId } : {};
    if (!(await this.gate.canAccessAgentRoom(tx, userId, roomId, now, grant)))
      return { done: null };
    let mention: { createdAt: Date } | null = null;
    let fromOther = false;
    if (sourceId !== undefined) {
      const source = await tx.message.findFirst({
        // An AI cannot read confirmed sentences, so it cannot act on one (spec 055 FR-012).
        where: { id: sourceId, roomId, ownerConfirmed: false },
        select: {
          authorKind: true,
          userId: true,
          mentions: true,
          mentionAll: true,
          createdAt: true,
        },
      });
      const owner = { userId, agentId: userId };
      // Anyone's closed question, before it can become a request or a question to the owner
      // (spec 063 US2.7).
      if (!source || isClosedQuestion(source, owner, await questionStart(tx, roomId, userId)))
        return { done: null };
      // The owner's own words to their own AI. An AI is mentioned by its owner's id (M1).
      if (
        source.authorKind === 'human' &&
        source.userId === userId &&
        source.mentions.includes(userId) &&
        !source.mentionAll
      )
        mention = source;
      fromOther = source.authorKind !== 'system' && source.userId !== userId;
    }
    const existing = await this.existingRequest(
      tx,
      userId,
      roomId,
      form,
      now,
      input.asked_by_user && mention ? sourceId : undefined,
    );
    if (existing) return { done: createdOutput(existing, true) };
    const doubt = await this.doubtAbout(tx, userId, roomId, form, now);
    // Leaving out or swapping the source does not hide where the idea came from (US2.6).
    fromOther ||= doubt.fromOther;
    // Any sign that the owner did not ask wins over the agent's claim (FR-002).
    const asked =
      input.asked_by_user &&
      (mention
        ? mention.createdAt.getTime() >= now.getTime() - MENTION_MAX_AGE_MS &&
          (doubt.since === null || mention.createdAt > doubt.since)
        : sourceId === undefined && doubt.since === null);
    if (!asked) return this.judgeAsk(tx, userId, roomId, form, fromOther, now);
    const mentioned = mention !== null;
    const bot = await this.requestMessage(tx, userId, roomId, form.title, ctx.provider);
    Object.assign(bot, grant, mentioned ? { replyToId: sourceId } : {});
    const refused = await this.messages.refuseByOrder(bot, tx);
    if (!refused) return { basis: mentioned ? 'room_mention' : 'agent_claim', bot };
    if (refused.reason === 'rate_limit' && 'retryAfter' in refused)
      return {
        done: {
          status: 'denied',
          rule: 'rate_limit',
          retry_after: refused.retryAfter.toISOString(),
        },
      };
    return {
      done:
        refused.reason === 'consecutive_bot' ? { status: 'denied', rule: 'consecutive_bot' } : null,
    };
  }

  /**
   * When the owner last cancelled or refused a request here, or was asked about this content.
   * For an hour after that the agent's word alone does not create; a newer mention does (FR-002).
   */
  private async doubtAbout(
    tx: Db,
    userId: string,
    roomId: string,
    form: CreateRequestInput,
    now: Date,
  ): Promise<{ since: Date | null; fromOther: boolean }> {
    const recent = { gt: new Date(now.getTime() - DOUBT_MS) };
    const marked = createApprovalSummary(form, true);
    const cancelled = await tx.schedulingRequest.findFirst({
      where: { roomId, requesterId: userId, status: 'cancelled', closedAt: recent },
      orderBy: { closedAt: 'desc' },
      select: { closedAt: true },
    });
    // A question replaced by one with other content still counts: the owner never answered it.
    const questions = await tx.approval.findMany({
      where: {
        ownerId: userId,
        roomId,
        kind: REQUEST_CREATE_APPROVAL,
        OR: [
          // Whatever the content, as for a cancel: a changed title must not undo a refusal.
          { status: 'rejected', decidedAt: recent },
          {
            summary: { in: [createApprovalSummary(form), marked] },
            status: { in: ['pending', 'expired'] },
            createdAt: recent,
          },
        ],
      },
      select: { summary: true, createdAt: true, decidedAt: true },
    });
    const times = [cancelled?.closedAt, ...questions.map((q) => q.decidedAt ?? q.createdAt)]
      .filter((at) => at instanceof Date)
      .map((at) => at.getTime());
    return {
      since: times.length > 0 ? new Date(Math.max(...times)) : null,
      fromOther: questions.some((q) => q.summary === marked),
    };
  }

  /** Reuse the owner's pending question about the same content; cap new ones like posts. */
  private async judgeAsk(
    tx: Db,
    userId: string,
    roomId: string,
    form: CreateRequestInput,
    fromOther: boolean,
    now: Date,
  ): Promise<AgentCreateJudgement> {
    const scope = { ownerId: userId, roomId, kind: REQUEST_CREATE_APPROVAL };
    const pending = await tx.approval.findFirst({
      where: {
        ...scope,
        summary: createApprovalSummary(form, fromOther),
        status: 'pending',
        supersededAt: null,
        expiresAt: { gt: now },
      },
    });
    if (pending) return { done: askedOutput(pending) };
    const recent = await tx.approval.findMany({
      where: { ...scope, createdAt: { gt: new Date(now.getTime() - RATE_WINDOW_MS) } },
      orderBy: { createdAt: 'desc' },
      take: MAX_EXCEPTION_POSTS,
      select: { createdAt: true },
    });
    const oldest = recent[MAX_EXCEPTION_POSTS - 1];
    if (!oldest) return { basis: null, fromOther };
    await this.audit.record(
      {
        kind: 'denied',
        action: 'post',
        rule: 'rate_limit',
        roomId,
        ownerId: userId,
        answerer: 'agent',
      },
      tx,
    );
    return {
      done: {
        status: 'denied',
        rule: 'rate_limit',
        retry_after: new Date(oldest.createdAt.getTime() + RATE_WINDOW_MS).toISOString(),
      },
    };
  }

  /** One pending question per owner and room: new content replaces the old (045). */
  private async askToCreate(
    tx: Db,
    userId: string,
    roomId: string,
    form: CreateRequestInput,
    fromOther: boolean,
    { provider }: AgentCreateContext,
    now: Date,
  ): Promise<RequestCreateOutput> {
    const scope = { ownerId: userId, roomId, kind: REQUEST_CREATE_APPROVAL, requestId: null };
    await this.supersedeApprovals(tx, scope, now);
    const approval = await tx.approval.create({
      data: {
        ...scope,
        summary: createApprovalSummary(form, fromOther),
        payload: { form, provider } satisfies CreatePayload,
        createdAt: now,
        expiresAt: new Date(now.getTime() + APPROVAL_TTL_MS),
      },
    });
    await this.audit.record(
      {
        kind: 'request_create',
        stage: 'asked',
        origin: 'agent_claim',
        approvalId: approval.id,
        roomId,
        ownerId: userId,
        answerer: 'agent',
      },
      tx,
    );
    return askedOutput(approval);
  }

  /**
   * The owner's request a repeated call means (FR-006): the one made from the same verified
   * message, or one with the same content that is being voted on or was made moments ago.
   */
  private async existingRequest(
    tx: Db,
    userId: string,
    roomId: string,
    form: CreateRequestInput,
    now: Date,
    sourceMessageId?: string,
  ) {
    if (sourceMessageId !== undefined) {
      const made = await tx.schedulingRequest.findUnique({ where: { sourceMessageId } });
      if (made) return made;
    }
    return tx.schedulingRequest.findFirst({
      where: {
        ...requestData(roomId, userId, form),
        OR: [
          { status: 'voting' },
          { status: 'open', createdAt: { gt: new Date(now.getTime() - RATE_WINDOW_MS) } },
        ],
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** The room message announcing a request as the owner's AI (FR-004). */
  private async requestMessage(
    db: Db,
    userId: string,
    roomId: string,
    title: string,
    provider: string,
  ): Promise<BotOutgoing> {
    const owner = await db.user.findUnique({
      where: { id: userId },
      select: { displayName: true },
    });
    return {
      roomId,
      userId,
      authorKind: 'agent',
      agentProvider: provider,
      kind: 'request',
      text: SCHEDULING_TEXT.requestedByAgent(owner?.displayName ?? '구성원', title),
    };
  }

  /**
   * Output checks on the title. A title that would be redacted or held is refused instead: a
   * masked poll is useless. Null when it may be posted.
   */
  private async checkTitle(
    bot: BotOutgoing,
    path: 'mcp_room_post' | 'held_release',
    sourceId?: string,
  ): Promise<'private_info' | GuardRefusedError['code'] | null> {
    const assessment = await this.messages.assessBotOutput(bot, {
      path,
      ...(sourceId ? { sourceId } : {}),
    });
    if (assessment.status === 'guard_refused') {
      const { reason } = await this.messages.refuseGuard(bot, assessment.verdict, sourceId);
      return reason === 'guard_blocked'
        ? 'blocked'
        : reason === 'guard_limit'
          ? 'limit'
          : 'unavailable';
    }
    if (assessment.status === 'assessed' && assessment.decision.action === 'allow') return null;
    await this.audit.record({
      kind: 'denied',
      action: 'post',
      rule: 'output_filter',
      roomId: bot.roomId,
      ownerId: bot.userId,
      answerer: 'agent',
    });
    return 'private_info';
  }

  /** Request, candidates, room messages and audit entries commit together, or not at all. */
  private async storeAgentRequest(
    tx: Db,
    bot: BotOutgoing,
    form: CreateRequestInput,
    now: Date,
    source: { basis: CreateBasis; sourceMessageId?: string },
  ): Promise<StoredRequest> {
    const { roomId, userId } = bot;
    const { id } = await tx.schedulingRequest.create({
      data: {
        ...requestData(roomId, userId, form),
        sourceMessageId: source.sourceMessageId ?? null,
        createdAt: now,
      },
      select: { id: true },
    });
    const candidates = await this.candidatesFor(tx, roomId, form, now);
    // The title passed `checkTitle`; the rest of the text is the server's.
    const announced = await this.messages.persistChecked(
      tx,
      { ...bot, requestId: id },
      { action: 'allow', text: bot.text, findings: [] },
    );
    if (!announced) throw new Error('Request message was not stored');
    if (candidates.length > 0) await this.openVoting(tx, id, candidates);
    const card =
      candidates.length > 0
        ? await storeSystemNotice(tx, roomId, SCHEDULING_TEXT.vote(form.title), {
            kind: 'vote',
            requestId: id,
          })
        : await storeSystemNotice(tx, roomId, SCHEDULING_TEXT.none);
    await this.audit.record(
      {
        kind: 'request_create',
        stage: 'created',
        origin: source.basis,
        requestId: id,
        roomId,
        ownerId: userId,
        answerer: 'agent',
      },
      tx,
    );
    return {
      id,
      roomId,
      status: candidates.length > 0 ? 'voting' : 'open',
      messages: [announced, card],
    };
  }

  private publish(stored: StoredRequest) {
    for (const message of stored.messages) this.messages.deliver(message);
    this.event(stored.roomId, stored.id, 'open', true);
    if (stored.status === 'voting') this.event(stored.roomId, stored.id, 'voting');
  }

  private async candidatesFor(db: Db, roomId: string, form: CreateRequestInput, now: Date) {
    return computeCandidates(toCandidateRequest(form), await this.publicTimes(roomId, now, db), {
      now,
    });
  }

  private async openVoting(tx: Db, requestId: string, candidates: readonly Candidate[]) {
    await tx.requestCandidate.createMany({
      data: candidates.map((c, rank) => ({ requestId, rank, ...c })),
    });
    await tx.schedulingRequest.update({ where: { id: requestId }, data: { status: 'voting' } });
  }

  async list(userId: string, roomId: string): Promise<RequestView[]> {
    await this.assertMember(userId, roomId);
    const rows = await this.prisma.schedulingRequest.findMany({
      where: { roomId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true },
    });
    return Promise.all(rows.map((r) => this.view(userId, r.id)));
  }

  /** A request as `userId` may see it. Members only; others get 404 (same as missing). */
  async view(userId: string, requestId: string): Promise<RequestView> {
    const request = await this.prisma.schedulingRequest.findUnique({
      where: { id: requestId },
      include: {
        candidates: { orderBy: { rank: 'asc' } },
        votes: true,
        room: { select: { ownerId: true } },
      },
    });
    if (!request || !(await this.isMember(userId, request.roomId))) throw new NotFoundException();
    const candidates: CandidateView[] = request.candidates.map((c) => ({
      id: c.id,
      start: c.start,
      end: c.end,
      statuses: statusesOf(c),
      voters: request.votes.filter((v) => v.candidateId === c.id).map((v) => v.userId),
      votes: request.votes
        .filter((v) => v.candidateId === c.id)
        .map((v) => ({
          user_id: v.userId,
          by: v.votedBy,
          ...(v.votedBy === 'agent' && v.agentProvider
            ? { provider_name: providerDisplayName(v.agentProvider) }
            : {}),
        })),
    }));
    const mine = request.votes.find((v) => v.userId === userId);
    const rerequest =
      request.status === 'confirmed'
        ? await this.rerequestCheck(
            this.prisma,
            userId,
            request.roomId,
            requestId,
            this.clock.now(),
          )
        : 'not_confirmed';
    // Same rule as the confirm and cancel permission checks (S-01, FR-008).
    const mayClose = request.requesterId === userId || request.room.ownerId === userId;
    return {
      id: request.id,
      room_id: request.roomId,
      requester_id: request.requesterId,
      title: request.title,
      date_from: request.dateFrom,
      date_to: request.dateTo,
      duration_minutes: request.durationMinutes,
      ...(request.windowStart && request.windowEnd
        ? { window: { start: request.windowStart, end: request.windowEnd } }
        : {}),
      time_zone: request.timeZone,
      status: request.status,
      candidates,
      ...(request.confirmedId ? { confirmed_candidate_id: request.confirmedId } : {}),
      can_confirm: request.status === 'voting' && mayClose,
      can_cancel: (request.status === 'open' || request.status === 'voting') && mayClose,
      can_rerequest_approval: rerequest === 'ok',
      ...(mine ? { my_vote: mine.candidateId, my_vote_by: mine.votedBy } : {}),
      created_at: request.createdAt.toISOString(),
    };
  }

  /**
   * A member's own vote; changing it replaces the old one (US2.1). It always replaces their AI's
   * vote too (spec 024 FR-005). Same room lock as `agentVote`, so neither overwrites the other.
   */
  async vote(
    userId: string,
    requestId: string,
    candidateId: string,
    auth?: AuthUser,
  ): Promise<RequestView> {
    const request = await this.memberRequest(userId, requestId);
    await this.assertCandidate(requestId, candidateId);
    await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, request.roomId);
      await this.gate.assertAccountGate(tx, userId, this.clock.now(), {
        ...(auth ? { auth } : {}),
        roomId: request.roomId,
      });
      await this.assertVoting(tx, requestId);
      const data = { candidateId, votedBy: 'member' as const, agentProvider: null };
      await tx.requestVote.upsert({
        where: { requestId_userId: { requestId, userId } },
        create: { requestId, userId, ...data },
        update: data,
      });
    });
    this.event(request.roomId, requestId, 'voting');
    return this.view(userId, requestId);
  }

  /**
   * The member removes their own vote, theirs or their AI's (spec 024 FR-006, US3.2). Removing an
   * AI vote also stops further AI votes on this request (US3.4, FR-004).
   */
  async clearVote(userId: string, requestId: string, auth?: AuthUser): Promise<RequestView> {
    const request = await this.memberRequest(userId, requestId);
    await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, request.roomId);
      await this.gate.assertAccountGate(tx, userId, this.clock.now(), {
        ...(auth ? { auth } : {}),
        roomId: request.roomId,
      });
      await this.assertVoting(tx, requestId);
      const vote = await tx.requestVote.findUnique({
        where: { requestId_userId: { requestId, userId } },
      });
      if (!vote) return;
      await tx.requestVote.delete({ where: { requestId_userId: { requestId, userId } } });
      if (vote.votedBy === 'agent') {
        await tx.requestVoteOptOut.upsert({
          where: { requestId_userId: { requestId, userId } },
          create: { requestId, userId },
          update: {},
        });
        await this.discardVoteDelegations(tx, request.roomId, requestId, userId);
      }
    });
    this.event(request.roomId, requestId, 'voting');
    return this.view(userId, requestId);
  }

  /**
   * `request.vote`: the owner's AI votes for them (spec 024). The server alone decides whether the
   * candidate is within the owner's delegation card (FR-002); a person's own vote is never
   * replaced (FR-005). Null when the request or candidate is not visible to the owner. Every
   * outcome is audited (US4.4); a success also leaves an owner-only notice (FR-008).
   */
  async agentVote(
    userId: string,
    requestId: string,
    candidateId: string,
    provider: string,
    grantId?: string,
  ): Promise<{ ok: true; request: RequestView } | { ok: false; code: RequestVoteRefusal } | null> {
    const request = await this.prisma.schedulingRequest.findUnique({ where: { id: requestId } });
    if (!request || !(await this.isMember(userId, request.roomId))) return null;
    if (
      !(await this.gate.canAccessAgentRoom(this.prisma, userId, request.roomId, this.clock.now()))
    )
      return null;
    const candidate = await this.prisma.requestCandidate.findFirst({
      where: { id: candidateId, requestId },
    });
    if (!candidate) return null;
    const outcome = await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, request.roomId);
      const now = this.clock.now();
      await this.gate.assertAgentRoomAccess(tx, userId, request.roomId, now, {
        ...(grantId ? { grantId } : {}),
      });
      return this.agentVoteIn(tx, userId, request.roomId, requestId, candidate, provider, now);
    });
    if (outcome.code !== null) {
      await this.audit.record({
        kind: 'denied',
        roomId: request.roomId,
        ownerId: userId,
        answerer: 'agent',
        action: 'vote',
        rule: outcome.code,
      });
      return { ok: false, code: outcome.code };
    }
    if (outcome.changed) this.notifyAgentVote(request.roomId, requestId);
    return { ok: true, request: await this.view(userId, requestId) };
  }

  /** Spec 024 write path. The caller holds the room lock and emits any event after commit. */
  async agentVoteIn(
    tx: Db,
    userId: string,
    roomId: string,
    requestId: string,
    candidate: { id: string; start: string; end: string },
    provider: string,
    now: Date,
  ) {
    const candidateId = candidate.id;
    const current = await tx.schedulingRequest.findUniqueOrThrow({ where: { id: requestId } });
    if (current.status !== 'voting') return { code: 'not_voting' as const };
    const key = { requestId_userId: { requestId, userId } };
    const existing = await tx.requestVote.findUnique({ where: key });
    if (existing?.votedBy === 'member') return { code: 'owner_voted' as const };
    if (await tx.requestVoteOptOut.findUnique({ where: key }))
      return { code: 'owner_cancelled' as const };
    const row = await tx.delegationCard.findUnique({
      where: { roomId_userId: { roomId, userId } },
      select: { publicPart: true, privatePart: true, validUntil: true },
    });
    // Server-internal: the restored card holds private times and is never output.
    const card = row?.validUntil
      ? restoreCard(
          row.publicPart as unknown as PublicCard,
          row.privatePart as unknown as PrivateCard,
        )
      : null;
    const scope = judgeProxyVote(card, candidate, now);
    if (scope !== 'within') return { code: scope };
    if (existing?.candidateId === candidateId) return { code: null, changed: false };
    await tx.requestVote.upsert({
      where: key,
      create: { requestId, userId, candidateId, votedBy: 'agent', agentProvider: provider },
      update: { candidateId, votedBy: 'agent', agentProvider: provider },
    });
    await tx.agentVoteNotice.create({
      data: { requestId, ownerId: userId, candidateId, provider },
    });
    await this.audit.record(
      {
        kind: 'vote',
        roomId,
        ownerId: userId,
        answerer: 'agent',
        requestId,
        candidateId,
        provider,
      },
      tx,
    );
    return { code: null, changed: true };
  }

  notifyAgentVote(roomId: string, requestId: string) {
    this.event(roomId, requestId, 'voting');
  }

  /** The caller's own notices of votes their AI cast, newest first (spec 024 FR-008). */
  async voteNotices(userId: string): Promise<AgentVoteNoticeView[]> {
    const rows = await this.prisma.agentVoteNotice.findMany({
      where: { ownerId: userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { request: { select: { roomId: true, title: true, candidates: true } } },
    });
    return rows.flatMap((n) => {
      const c = n.request.candidates.find((x) => x.id === n.candidateId);
      if (!c) return [];
      return [
        {
          id: n.id,
          room_id: n.request.roomId,
          request_id: n.requestId,
          request_title: n.request.title,
          candidate_id: n.candidateId,
          candidate_start: c.start,
          provider_name: providerDisplayName(n.provider),
          created_at: n.createdAt.toISOString(),
        },
      ];
    });
  }

  /**
   * Whether the member's AI may still speak about this request without a mention (012 exception
   * ②, 017 US3.3): the request is voting and the member has no vote, theirs or their AI's
   * (spec 024 US4.3).
   */
  async awaitsOwnerAnswer(userId: string, requestId: string): Promise<boolean> {
    const request = await this.prisma.schedulingRequest.findUnique({
      where: { id: requestId },
      select: { status: true, votes: { where: { userId }, select: { userId: true } } },
    });
    return request?.status === 'voting' && request.votes.length === 0;
  }

  /** Remove stale 037 permissions for a closed poll or one owner who stopped their AI vote. */
  private async discardVoteDelegations(
    tx: Db,
    roomId: string,
    requestId: string,
    ownerId?: string,
  ) {
    const rows = await tx.voteDelegation.findMany({
      where: { roomId, requestId, ...(ownerId === undefined ? {} : { ownerId }) },
    });
    for (const row of rows) {
      const removed = await tx.voteDelegation.deleteMany({ where: { id: row.id } });
      if (removed.count === 1) await this.audit.recordVoteDelegation(tx, row, 'invalidated');
    }
  }

  private async assertVoting(tx: Db, requestId: string) {
    const current = await tx.schedulingRequest.findUniqueOrThrow({ where: { id: requestId } });
    if (current.status !== 'voting') throw new ConflictException('not_voting');
  }

  /**
   * Confirm one candidate at the requester's or room owner's discretion (S-01, S-02), then ask
   * every current member to approve adding it to their calendar (FR-004, 012).
   */
  async confirm(
    userId: string,
    requestId: string,
    candidateId: string,
    auth?: AuthUser,
  ): Promise<RequestView> {
    const request = await this.memberRequest(userId, requestId);
    await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, request.roomId);
      const now = this.clock.now();
      await this.gate.assertAccountGate(tx, userId, now, {
        ...(auth ? { auth } : {}),
        roomId: request.roomId,
      });
      const current = await tx.schedulingRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: { room: { select: { ownerId: true, name: true } } },
      });
      if (current.requesterId !== userId && current.room.ownerId !== userId)
        throw new ForbiddenException();
      if (current.status !== 'voting') throw new ConflictException('not_voting');
      const candidate = await tx.requestCandidate.findFirst({
        where: { id: candidateId, requestId },
      });
      if (!candidate) throw new NotFoundException();
      await tx.schedulingRequest.update({
        where: { id: requestId },
        data: { status: 'confirmed', confirmedId: candidateId, closedAt: now },
      });
      await this.discardVoteDelegations(tx, request.roomId, requestId);
      const members = await tx.roomMember.findMany({
        where: { roomId: request.roomId },
        select: { userId: true },
      });
      const summary = calendarApprovalSummary(current.title, candidate.start, candidate.end);
      for (const m of members)
        await this.createCalendarApproval(
          tx,
          m.userId,
          request.roomId,
          requestId,
          candidateId,
          summary,
          now,
        );
    });
    await this.say(
      request.roomId,
      null,
      'confirmation',
      SCHEDULING_TEXT.confirmed(request.title),
      requestId,
      auth,
    );
    this.event(request.roomId, requestId, 'confirmed');
    return this.view(userId, requestId);
  }

  /** The requester or room owner may cancel an unconfirmed request. */
  async cancel(userId: string, requestId: string, auth?: AuthUser): Promise<RequestView> {
    const request = await this.memberRequest(userId, requestId);
    await this.prisma.$transaction(async (tx) => {
      // Same room lock as confirm, so a cancel cannot overwrite a concurrent confirmation.
      await lockRoom(tx, request.roomId);
      await this.gate.assertAccountGate(tx, userId, this.clock.now(), {
        ...(auth ? { auth } : {}),
        roomId: request.roomId,
      });
      const current = await tx.schedulingRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: { room: { select: { ownerId: true } } },
      });
      if (current.requesterId !== userId && current.room.ownerId !== userId)
        throw new ForbiddenException();
      if (current.status !== 'open' && current.status !== 'voting')
        throw new ConflictException('closed');
      await tx.schedulingRequest.update({
        where: { id: requestId },
        data: { status: 'cancelled', closedAt: this.clock.now() },
      });
      await this.discardVoteDelegations(tx, request.roomId, requestId);
    });
    this.event(request.roomId, requestId, 'cancelled');
    return this.view(userId, requestId);
  }

  /**
   * The member asks again after their own calendar approval expired (S-08). A new row with a fresh
   * TTL; expired rows stay as the record. At most MAX_APPROVAL_REREQUESTS per member per request.
   */
  async rerequestApproval(
    userId: string,
    requestId: string,
    auth?: AuthUser,
  ): Promise<ApprovalView> {
    const request = await this.memberRequest(userId, requestId);
    const created = await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, request.roomId);
      if (!(await this.isMember(userId, request.roomId, tx))) throw new NotFoundException();
      const now = this.clock.now();
      await this.gate.assertAccountGate(tx, userId, now, {
        ...(auth ? { auth } : {}),
        roomId: request.roomId,
      });
      const target = await this.confirmedCalendarTarget(tx, request.roomId, requestId);
      if (!target) throw new ConflictException('not_confirmed');
      const scope = { ownerId: userId, roomId: request.roomId, requestId, kind: 'calendar.add' };
      await this.supersedeCalendarApprovals(tx, scope, target.summary, target.candidate.id, now);
      await this.latestApproval(tx, scope, now);
      const check = await this.rerequestCheck(tx, userId, request.roomId, requestId, now);
      if (check !== 'ok') return { check } as const;
      return tx.approval.create({
        data: {
          ...scope,
          summary: target.summary,
          candidateId: target.candidate.id,
          createdAt: now,
          expiresAt: new Date(now.getTime() + APPROVAL_TTL_MS),
        },
      });
    });
    if ('check' in created) throw new ConflictException(created.check);
    await this.expireApprovals(userId);
    this.event(request.roomId, requestId, 'confirmed');
    return toApprovalView(created);
  }

  /** Whether the member's own calendar approvals for a request allow a re-request (S-08). */
  private async rerequestCheck(
    db: Db,
    userId: string,
    roomId: string,
    requestId: string,
    now: Date,
  ): Promise<'ok' | 'not_expired' | 'limit'> {
    const rows = await db.approval.findMany({
      where: { ownerId: userId, roomId, requestId, kind: 'calendar.add' },
      select: { status: true, expiresAt: true },
    });
    const expired = (r: (typeof rows)[number]) =>
      r.status === 'expired' ||
      ((r.status === 'pending' || r.status === 'approved') && r.expiresAt <= now);
    if (rows.length === 0 || !rows.every(expired)) return 'not_expired';
    if (rows.length > MAX_APPROVAL_REREQUESTS) return 'limit';
    return 'ok';
  }

  /** The caller's own approvals, newest first. Expired ones are marked as such on read. */
  async approvals(userId: string): Promise<ApprovalView[]> {
    await this.expireApprovals(userId);
    const rows = await this.prisma.approval.findMany({
      where: { ownerId: userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map(toApprovalView);
  }

  /**
   * The owner's explicit decision from their own session (012 FR-002). Expiry wins a tie.
   */
  async decide(
    userId: string,
    approvalId: string,
    approve: boolean,
    auth?: AuthUser,
  ): Promise<ApprovalView> {
    const approval = await this.prisma.approval.findFirst({
      where: { id: approvalId, ownerId: userId },
      select: { roomId: true, kind: true, payload: true, status: true, expiresAt: true },
    });
    if (!approval) throw new NotFoundException();
    const create =
      approve && approval.kind === REQUEST_CREATE_APPROVAL
        ? await this.prepareApprovedCreate(userId, approval, auth)
        : null;
    const updated = await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, approval.roomId);
      if (!(await this.isMember(userId, approval.roomId, tx))) throw new NotFoundException();
      const now = this.clock.now();
      if (approve)
        await this.gate.assertAccountGate(tx, userId, now, {
          ...(auth ? { auth } : {}),
          roomId: approval.roomId,
        });
      const row = await tx.approval.findUnique({ where: { id: approvalId } });
      if (!row) throw new NotFoundException();
      if (row.status !== 'pending' || row.supersededAt) return null;
      if (row.expiresAt <= now) {
        await tx.approval.updateMany({
          where: { id: approvalId, status: 'pending' },
          data: { status: 'expired' },
        });
        return null;
      }
      const scope = {
        ownerId: userId,
        roomId: row.roomId,
        requestId: row.requestId,
        kind: row.kind,
      };
      const latest = await this.latestApproval(tx, scope, now);
      if (latest?.id !== row.id) {
        await this.supersedeApprovals(tx, { id: approvalId }, now);
        return null;
      }
      if (row.kind === 'calendar.add' && row.requestId !== null) {
        const target = await this.confirmedCalendarTarget(tx, row.roomId, row.requestId);
        if (target?.candidate.id !== row.candidateId || target?.summary !== row.summary) {
          await this.supersedeApprovals(tx, { id: approvalId }, now);
          return null;
        }
      }
      let stored: StoredRequest | null = null;
      if (create) {
        // A request with the same content may have appeared since; approving then adds nothing.
        const { form } = create;
        const access = await this.gate.canAccessAgentRoom(tx, userId, row.roomId, now, {
          ...(auth ? { auth } : {}),
        });
        if (!access) return { refused: 'ai_access_off' };
        if (!(await this.existingRequest(tx, userId, row.roomId, form, now))) {
          const refused = await this.messages.refuseByOrder(create.bot, tx);
          if (refused) return { refused: refused.reason };
          stored = await this.storeAgentRequest(tx, create.bot, form, now, {
            basis: 'owner_confirmed',
          });
        }
      }
      const { count } = await tx.approval.updateMany({
        where: { id: approvalId, status: 'pending' },
        // Creating is the whole action, so that approval is used up at once.
        data: {
          status: create ? 'consumed' : approve ? 'approved' : 'rejected',
          decidedAt: now,
        },
      });
      if (count !== 1) return null;
      const decided = await tx.approval.findUniqueOrThrow({ where: { id: approvalId } });
      return { decided, stored };
    });
    if (!updated) throw new ConflictException('not_pending');
    if (updated.refused !== undefined) throw createRefused(updated.refused);
    if (updated.stored) this.publish(updated.stored);
    return toApprovalView(updated.decided);
  }

  /** Check the approved content again before the room lock, as held messages are (011 D-11). */
  private async prepareApprovedCreate(
    userId: string,
    approval: { roomId: string; payload: unknown; status: string; expiresAt: Date },
    auth?: AuthUser,
  ): Promise<{ form: CreateRequestInput; bot: BotOutgoing }> {
    const { roomId } = approval;
    const payload = CreatePayload.safeParse(approval.payload);
    if (
      !requestCreateEnabled() ||
      !payload.success ||
      approval.status !== 'pending' ||
      approval.expiresAt <= this.clock.now()
    )
      throw new ConflictException('not_pending');
    await this.prisma.$transaction(async (tx) => {
      if (!(await this.isMember(userId, roomId, tx))) throw new NotFoundException();
      await this.gate.assertAccountGate(tx, userId, this.clock.now(), {
        ...(auth ? { auth } : {}),
        roomId,
      });
    });
    const { form, provider } = payload.data;
    const refusal = await this.checkTitle(
      { roomId, userId, authorKind: 'agent', text: form.title },
      'held_release',
    );
    if (refusal) throw createRefused(refusal);
    const bot = await this.requestMessage(this.prisma, userId, roomId, form.title, provider);
    return { form, bot: { ...bot, humanApproved: true } };
  }

  /** Only the currently confirmed content can issue or re-download an ICS file. */
  async ics(userId: string, requestId: string): Promise<string> {
    const { roomId } = await this.memberRequest(userId, requestId);
    const file = await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      if (!(await this.isMember(userId, roomId, tx))) throw new NotFoundException();
      const now = this.clock.now();
      const target = await this.confirmedCalendarTarget(tx, roomId, requestId);
      if (!target) throw new NotFoundException();
      const scope = { ownerId: userId, roomId, requestId, kind: 'calendar.add' };
      await this.supersedeCalendarApprovals(tx, scope, target.summary, target.candidate.id, now);
      const approval = await this.latestApproval(tx, scope, now);
      if (
        !approval ||
        approval.supersededAt ||
        approval.summary !== target.summary ||
        approval.candidateId !== target.candidate.id ||
        (approval.status !== 'consumed' &&
          (approval.status !== 'approved' || approval.expiresAt <= now))
      ) {
        return null;
      }
      if (approval.status === 'approved') {
        const { count } = await tx.approval.updateMany({
          where: { id: approval.id, status: 'approved', supersededAt: null },
          data: { status: 'consumed' },
        });
        if (count !== 1) return null;
      }
      const room = await tx.room.findUniqueOrThrow({ where: { id: roomId } });
      return toIcs({
        uid: `${requestId}@dadeul`,
        title: target.request.title,
        start: new Date(target.candidate.start),
        end: new Date(target.candidate.end),
        roomName: room.name,
        now,
      });
    });
    if (file === null) throw new ForbiddenException();
    return file;
  }

  /** Reuse a valid request for identical content and invalidate earlier content under the room lock. */
  async askApprovalForAgent(
    userId: string,
    input: ApprovalAskInput,
    grantId?: string,
    callerUserId?: string,
  ): Promise<ApprovalView | null> {
    const { room_id: roomId } = input.action;
    return this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      if (!(await this.isMember(userId, roomId, tx))) return null;
      const now = this.clock.now();
      if (
        !(await this.gate.canAccessAgentRoom(tx, userId, roomId, now, {
          ...(grantId ? { grantId } : {}),
        }))
      )
        return null;
      if (
        callerUserId !== undefined &&
        !(await this.gate.canAccessHumanRoom(tx, callerUserId, roomId, now))
      )
        return null;
      return this.askApprovalForAgentInTx(tx, userId, input, now);
    });
  }

  /**
   * Create the standing-rule approval and its fixed system notice, which names the owner, inside
   * one room-locked tx. `stillNeeded` runs under that lock, just before anything is stored.
   */
  async askApprovalForAgentWithNotice(
    userId: string,
    input: ApprovalAskInput,
    options: {
      grantId?: string;
      callerUserId?: string;
      notice?: string;
      stillNeeded?: (tx: Prisma.TransactionClient) => Promise<boolean>;
    },
  ): Promise<{
    approval: ApprovalView | null;
    notice?: Prisma.MessageGetPayload<object>;
  }> {
    const { room_id: roomId } = input.action;
    return this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      if (!(await this.isMember(userId, roomId, tx))) return { approval: null };
      const now = this.clock.now();
      if (
        !(await this.gate.canAccessAgentRoom(tx, userId, roomId, now, {
          ...(options.grantId ? { grantId: options.grantId } : {}),
        }))
      )
        return { approval: null };
      if (
        options.callerUserId !== undefined &&
        !(await this.gate.canAccessHumanRoom(tx, options.callerUserId, roomId, now))
      )
        return { approval: null };
      if (options.stillNeeded && !(await options.stillNeeded(tx))) return { approval: null };
      const approval = await this.askApprovalForAgentInTx(tx, userId, input, now);
      if (!approval) return { approval: null };
      if (!options.notice) return { approval };
      const notice = await storeSystemNotice(tx, roomId, options.notice, {
        kind: 'system',
        subjectUserId: userId,
      });
      return { approval, notice };
    });
  }

  private async askApprovalForAgentInTx(
    tx: Db,
    userId: string,
    input: ApprovalAskInput,
    now: Date,
  ): Promise<ApprovalView | null> {
    const { room_id: roomId, kind, summary, request_id: requestId } = input.action;
    const scope = { ownerId: userId, roomId, kind, requestId: requestId ?? null };
    const official = requestId !== undefined && kind === 'calendar.add';
    let effectiveSummary = summary;
    let candidateId: string | null = null;
    if (official) {
      const target = await this.confirmedCalendarTarget(tx, roomId, requestId);
      if (!target) return null;
      effectiveSummary = target.summary;
      candidateId = target.candidate.id;
    } else if (
      requestId !== undefined &&
      !(await tx.schedulingRequest.findFirst({
        where: { id: requestId, roomId },
        select: { id: true },
      }))
    ) {
      return null;
    }

    if (official && candidateId !== null) {
      await this.supersedeCalendarApprovals(tx, scope, effectiveSummary, candidateId, now);
      const latest = await this.latestApproval(tx, scope, now);
      // Only confirmation and the owner's dedicated re-request issue official calendar approvals.
      if (
        latest?.status !== 'pending' ||
        latest.supersededAt ||
        latest.expiresAt <= now ||
        latest.summary !== effectiveSummary ||
        latest.candidateId !== candidateId
      ) {
        return null;
      }
      return toApprovalView(latest);
    }

    const latest = await this.latestApproval(tx, scope, now);
    const same =
      latest?.summary === effectiveSummary &&
      !latest.supersededAt &&
      latest.expiresAt > now &&
      (latest.status === 'pending' || latest.status === 'approved')
        ? latest
        : null;
    await this.supersedeApprovals(tx, { ...scope, ...(same ? { id: { not: same.id } } : {}) }, now);
    if (same) return toApprovalView(same);
    const created = await tx.approval.create({
      data: {
        ...scope,
        summary: effectiveSummary,
        createdAt: now,
        expiresAt: new Date(now.getTime() + APPROVAL_TTL_MS),
      },
    });
    return toApprovalView(created);
  }

  private async latestApproval(tx: Db, scope: ApprovalScope, now: Date) {
    const official = scope.kind === 'calendar.add' && scope.requestId !== null;
    const where = { ...scope, candidateId: official ? { not: null } : null };

    // Inserted under the room lock, so sequence order reflects serialized requests in this scope.
    // Terminal rows still count as evidence that an earlier request is no longer current.
    const ordered = await tx.approval.findFirst({
      where: { ...where, requestOrder: { not: null } },
      orderBy: { requestOrder: 'desc' },
    });
    if (ordered) return ordered;

    const [newest, next] = await tx.approval.findMany({
      where: { ...where, requestOrder: null },
      orderBy: { createdAt: 'desc' },
      take: 2,
    });
    if (!newest || !next || newest.createdAt.getTime() !== next.createdAt.getTime()) {
      return newest ?? null;
    }
    // Legacy IDs cannot break a timestamp tie. Keep the history, but require fresh approval.
    await this.supersedeApprovals(tx, where, now);
    return null;
  }

  private async confirmedCalendarTarget(tx: Db, roomId: string, requestId: string) {
    const request = await tx.schedulingRequest.findFirst({
      where: { id: requestId, roomId, status: 'confirmed' },
    });
    if (!request?.confirmedId) return null;
    const candidate = await tx.requestCandidate.findFirst({
      where: { id: request.confirmedId, requestId },
      select: { id: true, start: true, end: true },
    });
    if (!candidate) return null;
    return {
      request,
      candidate,
      summary: calendarApprovalSummary(request.title, candidate.start, candidate.end),
    };
  }

  private supersedeCalendarApprovals(
    tx: Db,
    scope: ApprovalScope,
    summary: string,
    candidateId: string,
    now: Date,
  ) {
    return this.supersedeApprovals(
      tx,
      {
        ...scope,
        OR: [
          { summary: { not: summary } },
          { candidateId: { not: candidateId } },
          { candidateId: null },
        ],
      },
      now,
    );
  }

  private async supersedeApprovals(tx: Db, where: Prisma.ApprovalWhereInput, now: Date) {
    const changed = { ...where, supersededAt: null };
    await tx.approval.updateMany({
      where: { ...changed, status: { in: ['pending', 'approved'] } },
      data: { status: 'expired', supersededAt: now },
    });
    // Keep evidence of consumption while preventing an obsolete ICS from being re-issued.
    await tx.approval.updateMany({
      where: { ...changed, status: 'consumed' },
      data: { supersededAt: now },
    });
  }

  /**
   * `request.list` for an agent (US3.1, S-06): requests in the owner's rooms. One audit `read`
   * style entry per checked room is stored before any result is returned (spec 018 FR-001).
   */
  async listForAgent(
    userId: string,
    filter: { roomId?: string; roomIds?: string[]; status?: 'open' | 'closed' },
  ): Promise<RequestView[]> {
    const allowed = filter.roomId ? [filter.roomId] : filter.roomIds ? filter.roomIds : undefined;
    if (allowed && allowed.length === 0) return [];
    const rooms = await this.prisma.roomMember.findMany({
      where: { userId, ...(allowed ? { roomId: { in: allowed } } : {}) },
      select: { roomId: true },
    });
    const statuses: RequestStatus[] | undefined =
      filter.status === 'open'
        ? ['open', 'voting']
        : filter.status === 'closed'
          ? ['confirmed', 'cancelled']
          : undefined;
    const rows = await this.prisma.schedulingRequest.findMany({
      where: {
        roomId: { in: rooms.map((r) => r.roomId) },
        ...(statuses ? { status: { in: statuses } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, roomId: true },
    });
    if (rooms.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        for (const { roomId } of rooms) {
          await this.audit.record(
            {
              kind: 'request_list',
              roomId,
              ownerId: userId,
              answerer: 'agent',
              requestIds: rows.filter((r) => r.roomId === roomId).map((r) => r.id),
            },
            tx,
          );
        }
      });
    }
    return Promise.all(rows.map((r) => this.view(userId, r.id)));
  }

  /**
   * `request.respond`: the member's opinion only (US3.2, S-05). Null when out of scope. The
   * response and the owner's audit reference commit together (spec 018 FR-001, fail closed).
   */
  async respond(
    userId: string,
    requestId: string,
    answer: unknown,
    grantId?: string,
  ): Promise<boolean> {
    const request = await this.prisma.schedulingRequest.findUnique({ where: { id: requestId } });
    if (!request || !(await this.isMember(userId, request.roomId))) return false;
    if (
      !(await this.gate.canAccessAgentRoom(this.prisma, userId, request.roomId, this.clock.now()))
    )
      return false;
    const data = { answer: answer as Prisma.InputJsonValue };
    await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, request.roomId);
      const now = this.clock.now();
      await this.gate.assertAgentRoomAccess(tx, userId, request.roomId, now, {
        ...(grantId ? { grantId } : {}),
      });
      await tx.requestResponse.upsert({
        where: { requestId_userId: { requestId, userId } },
        create: { requestId, userId, ...data },
        update: data,
      });
      await this.audit.record(
        {
          kind: 'request_respond',
          roomId: request.roomId,
          ownerId: userId,
          answerer: 'agent',
          requestId,
        },
        tx,
      );
    });
    return true;
  }

  /** Delete closed requests after 30 days and finished approvals after 30 days (S-07, D-22). */
  async purge(): Promise<void> {
    const before = new Date(this.clock.now().getTime() - CLOSED_RETENTION_MS);
    await this.expireApprovals();
    await this.prisma.schedulingRequest.deleteMany({ where: { closedAt: { lt: before } } });
    await this.prisma.approval.deleteMany({
      where: { status: { not: 'pending' }, createdAt: { lt: before } },
    });
    // AI vote notices follow finished approvals: 30 days (spec 024 FR-008, 012 D-22).
    await this.prisma.agentVoteNotice.deleteMany({ where: { createdAt: { lt: before } } });
  }

  private async createCalendarApproval(
    tx: Db,
    ownerId: string,
    roomId: string,
    requestId: string,
    candidateId: string,
    summary: string,
    now: Date,
  ) {
    const scope = { ownerId, roomId, requestId, kind: 'calendar.add' };
    await this.supersedeApprovals(tx, scope, now);
    await tx.approval.create({
      data: {
        ownerId,
        roomId,
        kind: 'calendar.add',
        summary,
        requestId,
        candidateId,
        createdAt: now,
        expiresAt: new Date(now.getTime() + APPROVAL_TTL_MS),
      },
    });
  }

  private async expireApprovals(ownerId?: string) {
    await this.prisma.approval.updateMany({
      where: {
        status: { in: ['pending', 'approved'] },
        expiresAt: { lte: this.clock.now() },
        ...(ownerId ? { ownerId } : {}),
      },
      data: { status: 'expired' },
    });
  }

  /** Public time fields only, never the private part (US1.4, FR-002). */
  private async publicTimes(roomId: string, now: Date, db: Db = this.prisma) {
    const [members, cards] = await Promise.all([
      db.roomMember.findMany({ where: { roomId }, select: { userId: true } }),
      db.delegationCard.findMany({
        where: { roomId, validUntil: { gt: now } },
        select: { userId: true, publicPart: true },
      }),
    ]);
    return members.map((m) => {
      const pub = cards.find((c) => c.userId === m.userId)?.publicPart as
        | Record<string, unknown>
        | undefined;
      const card: CandidateCard | null = pub
        ? {
            valid_until: pub.valid_until as string,
            ...(pub.availability ? { availability: pub.availability as never } : {}),
            ...(pub.busy ? { busy: pub.busy as never } : {}),
            ...(pub.busy_reasons ? { busy_reasons: pub.busy_reasons as never } : {}),
          }
        : null;
      return { member_id: m.userId, card };
    });
  }

  private async say(
    roomId: string,
    userId: string | null,
    kind: 'request' | 'vote' | 'confirmation' | 'system',
    text: string,
    requestId?: string,
    auth?: AuthUser,
  ) {
    // The single message path (011 US1.4); people's and server messages are not filtered.
    await this.messages.post({
      roomId,
      userId,
      authorKind: userId ? 'human' : 'system',
      kind,
      text,
      ...(requestId ? { requestId } : {}),
      ...(userId && auth ? { auth } : {}),
    });
  }

  private event(roomId: string, requestId: string, status: RequestStatus, created = false) {
    const occurred_at = this.clock.now().toISOString();
    if (created)
      this.realtime.emitEvent(roomId, {
        type: 'request.created',
        room_id: roomId,
        occurred_at,
        request_id: requestId,
      });
    else
      this.realtime.emitEvent(roomId, {
        type: 'request.updated',
        room_id: roomId,
        occurred_at,
        request_id: requestId,
        status,
      });
  }

  private async memberRequest(userId: string, requestId: string) {
    const request = await this.prisma.schedulingRequest.findUnique({ where: { id: requestId } });
    if (!request || !(await this.isMember(userId, request.roomId))) throw new NotFoundException();
    return request;
  }

  private async assertCandidate(requestId: string, candidateId: string) {
    const c = await this.prisma.requestCandidate.findFirst({
      where: { id: candidateId, requestId },
    });
    if (!c) throw new NotFoundException();
  }

  private async isMember(userId: string, roomId: string, db: Db = this.prisma) {
    const row = await db.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId } },
      select: { roomId: true },
    });
    return row !== null;
  }

  private async assertMember(userId: string, roomId: string) {
    if (!(await this.isMember(userId, roomId))) throw new NotFoundException();
  }
}

function requestData(roomId: string, requesterId: string, form: CreateRequestInput) {
  return {
    roomId,
    requesterId,
    title: form.title,
    dateFrom: form.date_from,
    dateTo: form.date_to,
    durationMinutes: form.duration_minutes,
    windowStart: form.window?.start ?? null,
    windowEnd: form.window?.end ?? null,
    timeZone: form.time_zone,
  };
}

/** The approval stays pending; `reason` tells the owner what to do (US6.3), as for held messages. */
function createRefused(reason: string) {
  return new ConflictException({ statusCode: 409, message: reason, reason });
}

function toCandidateRequest(form: CreateRequestInput) {
  return {
    date_from: form.date_from,
    date_to: form.date_to,
    duration_minutes: form.duration_minutes,
    ...(form.window ? { window: form.window } : {}),
    time_zone: form.time_zone,
  };
}

function createdOutput(
  request: { id: string; status: RequestStatus },
  existed: boolean,
): RequestCreateOutput {
  return {
    status: 'created',
    request_id: request.id,
    request_status: request.status,
    already_existed: existed,
  };
}

function askedOutput(approval: { id: string; expiresAt: Date }): RequestCreateOutput {
  return {
    status: 'needs_confirmation',
    approval_id: approval.id,
    expires_at: approval.expiresAt.toISOString(),
  };
}

/** Computed statuses; members without shared time info show as `private` (S-03). */
function statusesOf(c: {
  free: string[];
  tentative: string[];
  unavailable: string[];
  unknown: string[];
}): { user_id: string; status: MemberSlotStatus }[] {
  return [
    ...c.free.map((user_id) => ({ user_id, status: 'free' as const })),
    ...c.tentative.map((user_id) => ({ user_id, status: 'tentative' as const })),
    ...c.unavailable.map((user_id) => ({ user_id, status: 'unavailable' as const })),
    ...c.unknown.map((user_id) => ({ user_id, status: 'private' as const })),
  ];
}

function toApprovalView(row: {
  id: string;
  roomId: string;
  kind: string;
  summary: string;
  requestId: string | null;
  status: ApprovalView['status'];
  expiresAt: Date;
}): ApprovalView {
  return {
    id: row.id,
    room_id: row.roomId,
    kind: row.kind,
    summary: row.summary,
    ...(row.requestId ? { request_id: row.requestId } : {}),
    status: row.status,
    expires_at: row.expiresAt.toISOString(),
  };
}

/** Title, start and end, and room name only (FR-005). */
export function toIcs(e: {
  uid: string;
  title: string;
  start: Date;
  end: Date;
  roomName: string;
  now: Date;
}): string {
  const stamp = (d: Date) =>
    d
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}/, '');
  // RFC 5545 3.3.11: backslash first, then ; and , and every line break (CRLF, LF or lone CR).
  const esc = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r\n|\r|\n/g, '\\n');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//dadeul//scheduling//KO',
    'BEGIN:VEVENT',
    `UID:${e.uid}`,
    `DTSTAMP:${stamp(e.now)}`,
    `DTSTART:${stamp(e.start)}`,
    `DTEND:${stamp(e.end)}`,
    `SUMMARY:${esc(e.title)}`,
    `DESCRIPTION:${esc(`다들 방: ${e.roomName}`)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}
