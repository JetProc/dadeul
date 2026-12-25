import {
  type AnswerBasis,
  type OutputFinding,
  type OwnerContext,
  parseAnswerBasis,
} from '@dadeul/privacy-guard';
import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { CLOCK, type Clock } from '../common/clock.js';
import { Prisma, type VoteDelegation } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { type AuditFinding, toAuditFindings } from './audit-redaction.js';

/** Audit entries are kept for at most this many days (spec 018 A-04). */
export const AUDIT_RETENTION_DAYS = 30;
const RETENTION_MS = AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const PURGE_INTERVAL_MS = 60 * 60 * 1000;

/** Who acted for the owner. */
export type AuditAnswerer = 'proxy' | 'agent';

interface Base {
  roomId: string;
  ownerId: string;
  answerer: AuditAnswerer;
}

/**
 * One thing to record (spec 018 FR-002). References and labels only: callers pass ids and output
 * filter findings, never message text, and findings are reduced to kind and label before storage.
 */
export type AuditRecord = Base &
  /** `ownContext` when the agent read its owner's open items (spec 041 FR-018). */
  (
    | { kind: 'read'; messageIds: readonly string[]; ownContext?: OwnerContext['used'] }
    | { kind: 'proxy_input'; messageIds: readonly string[]; cardVersion: string }
    /** `basis` only for an answer the server made itself (spec 051): names and levels, no values. */
    | { kind: 'post'; messageId: string; basis?: AnswerBasis }
    /** The agent stored a delegation card (spec 014); the card version, never its values. */
    | { kind: 'card_update'; cardVersion: string }
    | {
        kind: 'redacted';
        messageId: string;
        findings: readonly OutputFinding[];
        basis?: AnswerBasis;
      }
    | { kind: 'owner_rejected'; holdId: string }
    | { kind: 'held'; holdId: string; findings: readonly OutputFinding[] }
    /** A refused read (A-05, attempt only) or a post refused by conversation order (012). */
    /** The agent voted for its owner with request.vote (spec 024 US4.4). Ids only. */
    | { kind: 'vote'; requestId: string; candidateId: string; provider: string }
    /** The agent listed scheduling requests (spec 017/018); ids only, never titles or answers. */
    | {
        kind: 'delegation_vote';
        delegationId: string;
        requestId: string;
        cardVersion: string;
        membershipVersion: number;
        result: 'proposed' | 'confirmed' | 'executed' | 'revoked' | 'rejected' | 'invalidated';
      }
    | { kind: 'request_list'; requestIds: readonly string[] }
    /** The agent recorded the owner's opinion with request.respond (spec 017/018). */
    | { kind: 'request_respond'; requestId: string }
    /** The agent created a request, or asked its owner to confirm one (spec 054 FR-008). */
    | {
        kind: 'request_create';
        stage: 'created' | 'asked';
        /** Why it was allowed: checked by the server, claimed by the agent, or confirmed. */
        origin: 'room_mention' | 'agent_claim' | 'owner_confirmed';
        requestId?: string;
        approvalId?: string;
      }
    /** An @모두 question delivered to one target; not an actual agent room.read (spec 036). */
    | { kind: 'mention_all_delivery'; messageId: string; stage: 'immediate' | 'handoff' }
    | {
        kind: 'denied';
        action: 'read' | 'post' | 'card_update' | 'vote' | 'guard';
        rule?: string;
        /** Spec 039 AI guard: stable stage/code/verdict and policy version only. */
        stage?: string;
        code?: string;
        verdict?: string;
        policyVersion?: string;
        sourceId?: string;
      }
  );

export interface AuditRefs {
  delegationId?: string;
  membershipVersion?: number;
  messageIds?: string[];
  memoryIds?: string[];
  cardVersion?: string;
  holdId?: string;
  requestId?: string;
  requestIds?: string[];
  approvalId?: string;
  candidateId?: string;
  provider?: string;
}

export interface AuditSnapshot {
  findings?: AuditFinding[];
  action?: 'read' | 'post' | 'card_update' | 'vote' | 'guard';
  rule?: string;
  stage?: string;
  code?: string;
  verdict?: string;
  origin?: string;
  policy_version?: string;
  basis?: AnswerBasis;
  /** Names and levels of the open card items an agent read. No values. */
  own_context?: OwnerContext['used']['items'];
}

/**
 * Thrown when an entry cannot be stored. Callers must then not hand anything to the agent or post
 * anything (fail closed, A-08). The message is fixed: MCP SDKs pass error messages on to the
 * agent, so it carries no ids, addresses or database details.
 */
export class AuditWriteFailedError extends Error {
  constructor() {
    super('Audit log unavailable');
    this.name = 'AuditWriteFailedError';
  }
}

/** The owner's record of what their agent and proxy saw and said (spec 018, constitution VII). */
@Injectable()
export class AuditService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('AuditService');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Purge once at start-up, then hourly (A-04). */
  onModuleInit(): void {
    clearInterval(this.timer);
    const purge = () => {
      this.purgeExpired().catch((error: unknown) => this.logFailure('audit.purge_failed', error));
    };
    purge();
    this.timer = setInterval(purge, PURGE_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /**
   * Store one entry. Pass `tx` to write inside the caller's transaction, so the delivery and its
   * record commit together. Throws `AuditWriteFailedError` on any failure, including when the
   * owner is no longer a member of the room (A-03: nothing is kept for rooms they left).
   */
  async record(entry: AuditRecord, tx?: Prisma.TransactionClient): Promise<string> {
    if (tx) return this.recordIn(tx, entry);
    try {
      return await this.prisma.$transaction((t) => this.recordIn(t, entry));
    } catch (error) {
      if (error instanceof AuditWriteFailedError) throw error;
      this.logFailure('audit.record_failed', error, { kind: entry.kind });
      throw new AuditWriteFailedError();
    }
  }

  recordVoteDelegation(
    tx: Prisma.TransactionClient,
    row: VoteDelegation,
    result: Extract<AuditRecord, { kind: 'delegation_vote' }>['result'],
  ) {
    return this.record(
      {
        kind: 'delegation_vote',
        ownerId: row.ownerId,
        roomId: row.roomId,
        answerer: 'proxy',
        delegationId: row.id,
        requestId: row.requestId,
        cardVersion: row.cardVersion.toISOString(),
        membershipVersion: row.membershipVersion,
        result,
      },
      tx,
    );
  }

  private async recordIn(db: Prisma.TransactionClient, entry: AuditRecord): Promise<string> {
    try {
      // FOR SHARE blocks a concurrent leave until this transaction ends, so an entry cannot be
      // written after the leave has deleted the room's entries.
      const member = await db.$queryRaw<unknown[]>`
        SELECT 1 FROM room_members WHERE room_id = ${entry.roomId} AND user_id = ${entry.ownerId}
        FOR SHARE`;
      if (member.length === 0) {
        this.logger.error(
          JSON.stringify({ event: 'audit.record_failed', kind: entry.kind, reason: 'not_member' }),
        );
        throw new AuditWriteFailedError();
      }
      const row = await db.agentAuditEntry.create({
        data: {
          roomId: entry.roomId,
          ownerId: entry.ownerId,
          kind: entry.kind,
          answerer: entry.answerer,
          refs: refsOf(entry) as Prisma.InputJsonValue,
          snapshot: snapshotOf(entry) as Prisma.InputJsonValue | undefined,
          createdAt: this.clock.now(),
        },
        select: { id: true },
      });
      this.logger.log(
        JSON.stringify({
          event: 'audit.recorded',
          entry_id: row.id,
          kind: entry.kind,
          room_id: entry.roomId,
          owner_id: entry.ownerId,
        }),
      );
      return row.id;
    } catch (error) {
      if (error instanceof AuditWriteFailedError) throw error;
      this.logFailure('audit.record_failed', error, { kind: entry.kind });
      throw new AuditWriteFailedError();
    }
  }

  /**
   * 403 unless the caller is a member of the room. Unknown rooms get the same answer, like the
   * rooms API, so room ids cannot be probed.
   */
  async assertMember(userId: string, roomId: string): Promise<void> {
    const member = await this.prisma.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId } },
    });
    if (!member) throw new ForbiddenException('Not a member of this room');
  }

  /** The owner's entries in one room within the retention window, newest first. */
  async listForOwner(ownerId: string, roomId: string) {
    await this.assertMember(ownerId, roomId);
    const rows = await this.prisma.agentAuditEntry.findMany({
      where: { ownerId, roomId, createdAt: { gt: this.cutoff() } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const messageIds = rows.flatMap((r) => (r.refs as AuditRefs).messageIds ?? []);
    const messages = await this.prisma.message.findMany({
      where: { roomId, id: { in: messageIds } },
      select: { id: true, text: true, authorKind: true, createdAt: true },
    });
    const byId = new Map(messages.map((m) => [m.id, m]));
    return rows.map((r) => {
      const refs = r.refs as AuditRefs;
      return {
        id: r.id,
        room_id: r.roomId,
        kind: r.kind,
        answerer: r.answerer,
        created_at: r.createdAt.toISOString(),
        // A-01 (c): references resolve to the current message, or "deleted" once it is gone.
        messages: (refs.messageIds ?? []).map((id) => {
          const m = byId.get(id);
          return m
            ? { id, deleted: false, text: m.text, author_kind: m.authorKind }
            : { id, deleted: true };
        }),
        card_version: refs.cardVersion ?? null,
        ...(refs.delegationId
          ? { delegation_id: refs.delegationId, membership_version: refs.membershipVersion }
          : {}),
        hold_id: refs.holdId ?? null,
        ...(refs.requestId
          ? {
              request_id: refs.requestId,
              candidate_id: refs.candidateId ?? null,
              provider: refs.provider ?? null,
            }
          : {}),
        ...(refs.requestIds ? { request_ids: refs.requestIds } : {}),
        ...(refs.approvalId ? { approval_id: refs.approvalId } : {}),
        ...(refs.memoryIds ? { memory_count: refs.memoryIds.length } : {}),
        ...((r.snapshot as AuditSnapshot | null) ?? {}),
      };
    });
  }

  /**
   * What the server used for the owner's own answers (spec 051 FR-008). Ids without a record and
   * other people's ids are left out alike.
   */
  async answerBasis(ownerId: string, roomId: string, messageIds: readonly string[]) {
    await this.assertMember(ownerId, roomId);
    const rows = await this.prisma.agentAuditEntry.findMany({
      where: {
        ownerId,
        roomId,
        answerer: 'proxy',
        kind: { in: ['post', 'redacted'] },
        createdAt: { gt: this.cutoff() },
        OR: messageIds.map((id) => ({ refs: { path: ['messageIds', '0'], equals: id } })),
      },
      select: { refs: true, snapshot: true },
    });
    return {
      entries: rows.flatMap((row) => {
        const messageId = (row.refs as AuditRefs).messageIds?.[0];
        const basis = parseAnswerBasis((row.snapshot as AuditSnapshot | null)?.basis);
        return messageId && basis ? [{ message_id: messageId, ...basis }] : [];
      }),
    };
  }

  /** Delete one of the owner's entries. False when it does not exist or is someone else's. */
  async deleteOne(ownerId: string, entryId: string): Promise<boolean> {
    const count = await this.prisma.$transaction(async (tx) => {
      const entry = await tx.agentAuditEntry.findFirst({
        where: { id: entryId, ownerId },
        select: { kind: true, refs: true, roomId: true },
      });
      if (!entry) return 0;
      const holdId = (entry.refs as AuditRefs | null)?.holdId;
      if (entry.kind === 'held' && typeof holdId === 'string')
        await this.rejectPending(tx, ownerId, entry.roomId, holdId);
      return (await tx.agentAuditEntry.deleteMany({ where: { id: entryId, ownerId } })).count;
    });
    if (count > 0) this.logger.log(JSON.stringify({ event: 'audit.deleted', entry_id: entryId }));
    return count > 0;
  }

  /** Owner's bulk delete for one room they are in (US4.2). */
  async deleteRoom(ownerId: string, roomId: string): Promise<void> {
    await this.assertMember(ownerId, roomId);
    await this.prisma.$transaction(async (tx) => {
      // Sending a waiting sentence locks the room first (spec 055), so this must too.
      await tx.$queryRaw`SELECT 1 FROM rooms WHERE id = ${roomId} FOR UPDATE`;
      await this.deleteRoomIn(tx, ownerId, roomId);
    });
    this.logRoomDeleted(ownerId, roomId);
  }

  /**
   * Delete inside the caller's transaction (leaving a room, A-03). The caller calls
   * `logRoomDeleted` after the transaction commits.
   */
  async deleteRoomIn(tx: Prisma.TransactionClient, ownerId: string, roomId: string): Promise<void> {
    // Serialize with recordIn's membership lock so a concurrent hold keeps its audit entry.
    await tx.$queryRaw`SELECT 1 FROM room_members WHERE room_id = ${roomId} AND user_id = ${ownerId} FOR UPDATE`;
    await this.rejectPending(tx, ownerId, roomId);
    await tx.agentAuditEntry.deleteMany({ where: { ownerId, roomId } });
  }

  private async rejectPending(
    tx: Prisma.TransactionClient,
    ownerId: string,
    roomId: string,
    id?: string,
  ) {
    await tx.heldMessage.updateMany({
      where: { ownerId, roomId, status: 'pending', ...(id !== undefined ? { id } : {}) },
      data: {
        status: 'rejected',
        resolvedAt: this.clock.now(),
        text: null,
        findings: Prisma.DbNull,
      },
    });
    // A waiting one-time sentence is recorded the same way (spec 055 US3.3).
    await tx.oneTimeShare.deleteMany({
      where: { ownerId, roomId, ...(id !== undefined ? { id } : {}) },
    });
  }

  logRoomDeleted(ownerId: string, roomId: string): void {
    this.logger.log(
      JSON.stringify({ event: 'audit.room_deleted', room_id: roomId, owner_id: ownerId }),
    );
  }

  /**
   * Delete entries 30 days old or older (A-04), the same boundary the list uses. Returns how
   * many were removed.
   */
  async purgeExpired(): Promise<number> {
    const { count } = await this.prisma.agentAuditEntry.deleteMany({
      where: { createdAt: { lte: this.cutoff() } },
    });
    return count;
  }

  private cutoff(): Date {
    return new Date(this.clock.now().getTime() - RETENTION_MS);
  }

  private logFailure(event: string, error: unknown, fields: Record<string, string> = {}): void {
    const e = (typeof error === 'object' && error !== null ? error : {}) as Record<string, unknown>;
    this.logger.error(
      JSON.stringify({
        event,
        ...fields,
        prisma_code: typeof e.code === 'string' && /^P\d{4}$/.test(e.code) ? e.code : undefined,
      }),
    );
  }
}

function refsOf(entry: AuditRecord): AuditRefs {
  switch (entry.kind) {
    case 'read':
      return {
        messageIds: [...entry.messageIds],
        ...(entry.ownContext ? { memoryIds: [...entry.ownContext.memoryIds] } : {}),
      };
    case 'proxy_input':
      return { messageIds: [...entry.messageIds], cardVersion: entry.cardVersion };
    case 'post':
    case 'redacted':
    case 'mention_all_delivery':
      return { messageIds: [entry.messageId] };
    case 'card_update':
      return { cardVersion: entry.cardVersion };
    case 'owner_rejected':
    case 'held':
      return { holdId: entry.holdId };
    case 'vote':
      return {
        requestId: entry.requestId,
        candidateId: entry.candidateId,
        provider: entry.provider,
      };
    case 'delegation_vote':
      return {
        delegationId: entry.delegationId,
        requestId: entry.requestId,
        cardVersion: entry.cardVersion,
        membershipVersion: entry.membershipVersion,
      };
    case 'request_list':
      return { requestIds: [...entry.requestIds] };
    case 'request_respond':
      return { requestId: entry.requestId };
    case 'request_create':
      return {
        ...(entry.requestId ? { requestId: entry.requestId } : {}),
        ...(entry.approvalId ? { approvalId: entry.approvalId } : {}),
      };
    case 'denied':
      return entry.sourceId ? { messageIds: [entry.sourceId] } : {};
  }
}

function snapshotOf(entry: AuditRecord): AuditSnapshot | undefined {
  switch (entry.kind) {
    case 'read':
      return entry.ownContext ? { own_context: entry.ownContext.items } : undefined;
    case 'post':
      return entry.basis ? { basis: entry.basis } : undefined;
    case 'redacted':
      return {
        findings: toAuditFindings(entry.findings),
        ...(entry.basis ? { basis: entry.basis } : {}),
      };
    case 'held':
      return { findings: toAuditFindings(entry.findings) };
    case 'denied': {
      const snapshot: AuditSnapshot = { action: entry.action };
      if (entry.rule !== undefined) snapshot.rule = entry.rule;
      if (entry.stage !== undefined) snapshot.stage = entry.stage;
      if (entry.code !== undefined) snapshot.code = entry.code;
      if (entry.verdict !== undefined) snapshot.verdict = entry.verdict;
      if (entry.policyVersion !== undefined) snapshot.policy_version = entry.policyVersion;
      return snapshot;
    }
    case 'mention_all_delivery':
      return { stage: entry.stage };
    case 'delegation_vote':
      return { stage: entry.result };
    case 'request_create':
      return { stage: entry.stage, origin: entry.origin };
    default:
      return undefined;
  }
}
