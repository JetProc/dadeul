import type { OutputFinding } from '@dadeul/privacy-guard';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma } from '../generated/prisma/client.js';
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
  (
    | { kind: 'read'; messageIds: readonly string[] }
    | { kind: 'proxy_input'; messageIds: readonly string[]; cardVersion: string }
    | { kind: 'post'; messageId: string }
    | { kind: 'redacted'; messageId: string; findings: readonly OutputFinding[] }
    | { kind: 'held'; holdId: string; findings: readonly OutputFinding[] }
    /** A refused read (A-05, attempt only) or a post refused by conversation order (012). */
    | { kind: 'denied'; action: 'read' | 'post'; rule?: string }
  );

export interface AuditRefs {
  messageIds?: string[];
  cardVersion?: string;
  holdId?: string;
}

export interface AuditSnapshot {
  findings?: AuditFinding[];
  action?: 'read' | 'post';
  rule?: string;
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

type Db = Pick<PrismaService, 'agentAuditEntry'> | Prisma.TransactionClient;

/** The owner's record of what their agent and proxy saw and said (spec 018, constitution VII). */
@Injectable()
export class AuditService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('AuditService');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => {
      this.purgeExpired().catch((error: unknown) => this.logFailure('audit.purge_failed', error));
    }, PURGE_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /**
   * Store one entry. Pass `tx` to write inside the caller's transaction, so the delivery and its
   * record commit together. Throws `AuditWriteFailedError` on any failure.
   */
  async record(entry: AuditRecord, tx?: Prisma.TransactionClient): Promise<string> {
    const db: Db = tx ?? this.prisma;
    try {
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
      this.logFailure('audit.record_failed', error, { kind: entry.kind });
      throw new AuditWriteFailedError();
    }
  }

  /** The owner's entries in one room within the retention window, newest first. */
  async listForOwner(ownerId: string, roomId: string) {
    const rows = await this.prisma.agentAuditEntry.findMany({
      where: { ownerId, roomId, createdAt: { gte: this.cutoff() } },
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
        hold_id: refs.holdId ?? null,
        ...((r.snapshot as AuditSnapshot | null) ?? {}),
      };
    });
  }

  /** Delete one of the owner's entries. False when it does not exist or is someone else's. */
  async deleteOne(ownerId: string, entryId: string): Promise<boolean> {
    const { count } = await this.prisma.agentAuditEntry.deleteMany({
      where: { id: entryId, ownerId },
    });
    if (count > 0) this.logger.log(JSON.stringify({ event: 'audit.deleted', entry_id: entryId }));
    return count > 0;
  }

  /** Delete all of the owner's entries in one room (US4.2, and on leaving the room, A-03). */
  async deleteRoom(ownerId: string, roomId: string, tx?: Prisma.TransactionClient): Promise<void> {
    const db: Db = tx ?? this.prisma;
    await db.agentAuditEntry.deleteMany({ where: { ownerId, roomId } });
    this.logger.log(
      JSON.stringify({ event: 'audit.room_deleted', room_id: roomId, owner_id: ownerId }),
    );
  }

  /** Delete entries older than the retention window (A-04). Returns how many were removed. */
  async purgeExpired(): Promise<number> {
    const { count } = await this.prisma.agentAuditEntry.deleteMany({
      where: { createdAt: { lt: this.cutoff() } },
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
      return { messageIds: [...entry.messageIds] };
    case 'proxy_input':
      return { messageIds: [...entry.messageIds], cardVersion: entry.cardVersion };
    case 'post':
    case 'redacted':
      return { messageIds: [entry.messageId] };
    case 'held':
      return { holdId: entry.holdId };
    case 'denied':
      return {};
  }
}

function snapshotOf(entry: AuditRecord): AuditSnapshot | undefined {
  switch (entry.kind) {
    case 'redacted':
    case 'held':
      return { findings: toAuditFindings(entry.findings) };
    case 'denied':
      return entry.rule === undefined
        ? { action: entry.action }
        : { action: entry.action, rule: entry.rule };
    default:
      return undefined;
  }
}
