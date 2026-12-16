import type {
  ApprovalView,
  CandidateView,
  CreateRequestInput,
  MemberSlotStatus,
  RequestStatus,
  RequestView,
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
import { MessagesService } from '../chat/messages.service.js';
import { RealtimeService } from '../chat/realtime.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma } from '../generated/prisma/client.js';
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

type Db = Prisma.TransactionClient;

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
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.purge(), PURGE_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async create(userId: string, roomId: string, input: CreateRequestInput): Promise<RequestView> {
    await this.assertMember(userId, roomId);
    const now = this.clock.now();
    const request = await this.prisma.schedulingRequest.create({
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
    await this.say(roomId, userId, 'request', SCHEDULING_TEXT.requested(input.title), request.id);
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
    }));
    const mine = request.votes.find((v) => v.userId === userId);
    const rerequest =
      request.status === 'confirmed'
        ? await this.rerequestCheck(this.prisma, userId, requestId, this.clock.now())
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
      ...(mine ? { my_vote: mine.candidateId } : {}),
      created_at: request.createdAt.toISOString(),
    };
  }

  /** A member's own vote; changing it replaces the old one (US2.1). */
  async vote(userId: string, requestId: string, candidateId: string): Promise<RequestView> {
    const request = await this.memberRequest(userId, requestId);
    if (request.status !== 'voting') throw new ConflictException('not_voting');
    await this.assertCandidate(requestId, candidateId);
    await this.prisma.requestVote.upsert({
      where: { requestId_userId: { requestId, userId } },
      create: { requestId, userId, candidateId },
      update: { candidateId },
    });
    this.event(request.roomId, requestId, 'voting');
    return this.view(userId, requestId);
  }

  /**
   * Confirm one candidate at the requester's or room owner's discretion (S-01, S-02), then ask
   * every current member to approve adding it to their calendar (FR-004, 012).
   */
  async confirm(userId: string, requestId: string, candidateId: string): Promise<RequestView> {
    const request = await this.memberRequest(userId, requestId);
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, request.roomId);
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
      const members = await tx.roomMember.findMany({
        where: { roomId: request.roomId },
        select: { userId: true },
      });
      for (const m of members)
        await this.askApproval(tx, m.userId, request.roomId, requestId, current.title, now);
    });
    await this.say(
      request.roomId,
      null,
      'confirmation',
      SCHEDULING_TEXT.confirmed(request.title),
      requestId,
    );
    this.event(request.roomId, requestId, 'confirmed');
    return this.view(userId, requestId);
  }

  /** The requester or room owner may cancel an unconfirmed request. */
  async cancel(userId: string, requestId: string): Promise<RequestView> {
    const request = await this.memberRequest(userId, requestId);
    await this.prisma.$transaction(async (tx) => {
      // Same room lock as confirm, so a cancel cannot overwrite a concurrent confirmation.
      await lockRoom(tx, request.roomId);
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
    });
    this.event(request.roomId, requestId, 'cancelled');
    return this.view(userId, requestId);
  }

  /**
   * The member asks again after their own calendar approval expired (S-08). A new row with a fresh
   * TTL; expired rows stay as the record. At most MAX_APPROVAL_REREQUESTS per member per request.
   */
  async rerequestApproval(userId: string, requestId: string): Promise<ApprovalView> {
    const request = await this.memberRequest(userId, requestId);
    const now = this.clock.now();
    const created = await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, request.roomId);
      const current = await tx.schedulingRequest.findUniqueOrThrow({ where: { id: requestId } });
      if (current.status !== 'confirmed') throw new ConflictException('not_confirmed');
      const check = await this.rerequestCheck(tx, userId, requestId, now);
      if (check !== 'ok') throw new ConflictException(check);
      return tx.approval.create({
        data: {
          ownerId: userId,
          roomId: request.roomId,
          kind: 'calendar.add',
          summary: `${current.title} 캘린더에 추가`,
          requestId,
          expiresAt: new Date(now.getTime() + APPROVAL_TTL_MS),
        },
      });
    });
    await this.expireApprovals();
    this.event(request.roomId, requestId, 'confirmed');
    return toApprovalView(created);
  }

  /** Whether the member's own calendar approvals for a request allow a re-request (S-08). */
  private async rerequestCheck(
    db: Db,
    userId: string,
    requestId: string,
    now: Date,
  ): Promise<'ok' | 'not_expired' | 'limit'> {
    const rows = await db.approval.findMany({
      where: { ownerId: userId, requestId, kind: 'calendar.add' },
      select: { status: true, expiresAt: true },
    });
    const expired = (r: (typeof rows)[number]) =>
      r.status === 'expired' || (r.status === 'pending' && r.expiresAt <= now);
    if (rows.length === 0 || !rows.every(expired)) return 'not_expired';
    if (rows.length > MAX_APPROVAL_REREQUESTS) return 'limit';
    return 'ok';
  }

  /** The caller's own approvals, newest first. Expired ones are marked as such on read. */
  async approvals(userId: string): Promise<ApprovalView[]> {
    await this.expireApprovals();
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
  async decide(userId: string, approvalId: string, approve: boolean): Promise<ApprovalView> {
    const now = this.clock.now();
    const row = await this.prisma.approval.findUnique({ where: { id: approvalId } });
    if (!row || row.ownerId !== userId) throw new NotFoundException();
    if (row.status !== 'pending' || row.expiresAt <= now) {
      await this.expireApprovals();
      throw new ConflictException('not_pending');
    }
    const updated = await this.prisma.approval.update({
      where: { id: approvalId },
      data: { status: approve ? 'approved' : 'rejected', decidedAt: now },
    });
    return toApprovalView(updated);
  }

  /**
   * The confirmed time as an ICS file, for a current member who approved adding it (US2.5,
   * FR-005). The approval is used for this one action (012 FR-003); downloading the same file
   * again is the same action.
   */
  async ics(userId: string, requestId: string): Promise<string> {
    const request = await this.memberRequest(userId, requestId);
    if (request.status !== 'confirmed' || !request.confirmedId) throw new NotFoundException();
    const approval = await this.prisma.approval.findFirst({
      where: {
        ownerId: userId,
        requestId,
        kind: 'calendar.add',
        status: { in: ['approved', 'consumed'] },
      },
    });
    if (!approval) throw new ForbiddenException();
    if (approval.status === 'approved')
      await this.prisma.approval.update({
        where: { id: approval.id },
        data: { status: 'consumed' },
      });
    const [candidate, room] = await Promise.all([
      this.prisma.requestCandidate.findUniqueOrThrow({ where: { id: request.confirmedId } }),
      this.prisma.room.findUniqueOrThrow({ where: { id: request.roomId } }),
    ]);
    return toIcs({
      uid: `${request.id}@dadeul`,
      title: request.title,
      start: new Date(candidate.start),
      end: new Date(candidate.end),
      roomName: room.name,
      now: this.clock.now(),
    });
  }

  /** `request.list` for an agent (US3.1, S-06): requests in the owner's rooms. */
  async listForAgent(
    userId: string,
    filter: { roomId?: string; status?: 'open' | 'closed' },
  ): Promise<RequestView[]> {
    const rooms = await this.prisma.roomMember.findMany({
      where: { userId, ...(filter.roomId ? { roomId: filter.roomId } : {}) },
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
      select: { id: true },
    });
    return Promise.all(rows.map((r) => this.view(userId, r.id)));
  }

  /** `request.respond`: the member's opinion only (US3.2, S-05). Null when out of scope. */
  async respond(userId: string, requestId: string, answer: unknown): Promise<boolean> {
    const request = await this.prisma.schedulingRequest.findUnique({ where: { id: requestId } });
    if (!request || !(await this.isMember(userId, request.roomId))) return false;
    const data = { answer: answer as Prisma.InputJsonValue };
    await this.prisma.requestResponse.upsert({
      where: { requestId_userId: { requestId, userId } },
      create: { requestId, userId, ...data },
      update: data,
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
  }

  private async askApproval(
    tx: Db,
    ownerId: string,
    roomId: string,
    requestId: string,
    title: string,
    now: Date,
  ) {
    // Idempotent per (owner, room, kind, request) (012 D-23).
    const existing = await tx.approval.findFirst({
      where: { ownerId, roomId, kind: 'calendar.add', requestId, status: 'pending' },
    });
    if (existing) return;
    await tx.approval.create({
      data: {
        ownerId,
        roomId,
        kind: 'calendar.add',
        summary: `${title} 캘린더에 추가`,
        requestId,
        expiresAt: new Date(now.getTime() + APPROVAL_TTL_MS),
      },
    });
  }

  private async expireApprovals() {
    await this.prisma.approval.updateMany({
      where: { status: 'pending', expiresAt: { lte: this.clock.now() } },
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
  ) {
    // The single message path (011 US1.4); people's and server messages are not filtered.
    await this.messages.post({
      roomId,
      userId,
      authorKind: userId ? 'human' : 'system',
      kind,
      text,
      ...(requestId ? { requestId } : {}),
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

  private async isMember(userId: string, roomId: string) {
    const row = await this.prisma.roomMember.findUnique({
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
