import {
  judgeProxyVote,
  type PrivateCard,
  type PublicCard,
  restoreCard,
} from '@dadeul/privacy-guard';
import type {
  AgentVoteNoticeView,
  ApprovalAskInput,
  ApprovalView,
  CandidateView,
  CreateRequestInput,
  MemberSlotStatus,
  RequestStatus,
  RequestView,
  RequestVoteRefusal,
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
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { MessagesService, storeSystemNotice } from '../chat/messages.service.js';
import { RealtimeService } from '../chat/realtime.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma } from '../generated/prisma/client.js';
import { hideMemoryText, memoryHiddenValues } from '../memory/filter-memory-messages.js';
import { providerDisplayName } from '../oauth/providers.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom } from '../privacy/privacy-settings.service.js';
import { type CandidateCard, CandidateRequestError, computeCandidates } from './candidates.js';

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
  vote: (title: string) => `후보 시간 투표: ${title}`,
  none: '함께 되는 시간이 없어요. 날짜나 시간 범위를 넓혀 다시 요청해 주세요.',
  confirmed: (title: string) => `약속 확정: ${title}`,
} as const;

/** Server-owned calendar approval text, bound to the confirmed slot (012 D-24, 017 US2.5). */
export function calendarApprovalSummary(title: string, start: string, end: string): string {
  return `${title} 캘린더에 추가 (${start} ~ ${end})`.slice(0, 300);
}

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
        data: {
          roomId,
          requesterId: userId,
          title: input.title,
          dateFrom: input.date_from,
          dateTo: input.date_to,
          durationMinutes: input.duration_minutes,
          windowStart: input.window?.start ?? null,
          windowEnd: input.window?.end ?? null,
          timeZone: input.time_zone,
        },
      });
    });
    let candidates: ReturnType<typeof computeCandidates>;
    try {
      candidates = computeCandidates(
        {
          date_from: input.date_from,
          date_to: input.date_to,
          duration_minutes: input.duration_minutes,
          ...(input.window ? { window: input.window } : {}),
          time_zone: input.time_zone,
        },
        await this.publicTimes(roomId, now),
        { now },
      );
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
        await tx.requestCandidate.createMany({
          data: candidates.map((c, rank) => ({ requestId: request.id, rank, ...c })),
        });
        await tx.schedulingRequest.update({
          where: { id: request.id },
          data: { status: 'voting' },
        });
      });
      await this.say(roomId, null, 'vote', SCHEDULING_TEXT.vote(input.title), request.id);
      this.event(roomId, request.id, 'voting');
    }
    return this.view(userId, request.id);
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
      select: { roomId: true },
    });
    if (!approval) throw new NotFoundException();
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
      const { count } = await tx.approval.updateMany({
        where: { id: approvalId, status: 'pending' },
        data: { status: approve ? 'approved' : 'rejected', decidedAt: now },
      });
      return count === 1 ? tx.approval.findUnique({ where: { id: approvalId } }) : null;
    });
    if (!updated) throw new ConflictException('not_pending');
    return toApprovalView(updated);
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

  /** Create the standing-rule approval and its fixed system notice inside one room-locked tx. */
  async askApprovalForAgentWithNotice(
    userId: string,
    input: ApprovalAskInput,
    options: { grantId?: string; callerUserId?: string; notice?: string },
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
      const approval = await this.askApprovalForAgentInTx(tx, userId, input, now);
      if (!approval) return { approval: null };
      if (!options.notice) return { approval };
      const notice = await storeSystemNotice(tx, roomId, options.notice);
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
    const requests = await Promise.all(rows.map((r) => this.view(userId, r.id)));
    const hiddenByRoom = new Map<string, string[]>();
    for (const roomId of new Set(requests.map((request) => request.room_id))) {
      hiddenByRoom.set(roomId, await memoryHiddenValues(this.prisma, roomId, this.clock.now()));
    }
    return requests.map((request) => {
      const title = hideMemoryText(request.title, hiddenByRoom.get(request.room_id) ?? []);
      return title === request.title ? request : { ...request, title };
    });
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
  private async publicTimes(roomId: string, now: Date) {
    const [members, cards] = await Promise.all([
      this.prisma.roomMember.findMany({ where: { roomId }, select: { userId: true } }),
      this.prisma.delegationCard.findMany({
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
