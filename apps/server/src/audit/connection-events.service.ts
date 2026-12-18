import { Inject, Injectable, Logger } from '@nestjs/common';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUDIT_RETENTION_DAYS } from './audit.service.js';

/** What happened to the owner's AI connection (spec 023 FR-018). */
export type ConnectionEventKind =
  | 'code_issued'
  | 'code_exchanged'
  | 'code_exchange_failed'
  | 'replaced'
  | 'disconnected'
  | 'token_refreshed'
  | 'refresh_reuse_detected'
  | 'link_issued'
  | 'link_requested'
  | 'link_approved'
  | 'link_rejected'
  | 'link_cancelled'
  | 'link_expired'
  | 'link_claimed';

export interface ConnectionEvent {
  ownerId: string;
  kind: ConnectionEventKind;
  provider?: string;
  transport?: string;
  /** A fixed reason code such as `expired`; never a code, token or input value. */
  reason?: string;
  /** What the assistant called itself on exchange. Server-side only (023 FR-012). */
  clientName?: string;
  /** The link request id (spec 035). No secret, key, phrase or path. */
  requestId?: string;
}

/**
 * Connection-level entries of the owner's audit record (spec 018, 023 FR-018). Room entries need a
 * room; these do not, so they live beside them with the same owner-only access and the same
 * 30-day retention. Codes and tokens are never passed here (FR-020).
 */
@Injectable()
export class ConnectionEventsService {
  private readonly logger = new Logger('AgentConnections');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async record(event: ConnectionEvent, db: Prisma.TransactionClient = this.prisma): Promise<void> {
    await db.agentConnectionEvent.create({
      data: {
        ownerId: event.ownerId,
        kind: event.kind,
        provider: event.provider ?? null,
        transport: event.transport ?? null,
        reason: event.reason ?? null,
        clientName: event.clientName?.slice(0, 80) ?? null,
        requestId: event.requestId ?? null,
      },
    });
    this.logger.log(
      JSON.stringify({
        event: `agent_connection.${event.kind}`,
        ...(event.provider ? { provider: event.provider } : {}),
        ...(event.reason ? { reason: event.reason } : {}),
      }),
    );
  }

  /** The owner's entries, newest first. Client names stay on the server (022 FR-011). */
  async listForOwner(ownerId: string) {
    const rows = await this.prisma.agentConnectionEvent.findMany({
      where: { ownerId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        kind: true,
        provider: true,
        transport: true,
        reason: true,
        requestId: true,
        createdAt: true,
      },
      take: 200,
    });
    return rows.map((row) => ({ ...row, request_id: row.requestId }));
  }

  /** Delete one of the owner's connection-level entries. False when it is not theirs. */
  async deleteOne(ownerId: string, entryId: string): Promise<boolean> {
    const deleted = await this.prisma.agentConnectionEvent.deleteMany({
      where: { id: entryId, ownerId },
    });
    return deleted.count === 1;
  }

  /** Delete every connection-level entry owned by one person (spec 035 audit deletion). */
  async deleteAll(ownerId: string): Promise<void> {
    await this.prisma.agentConnectionEvent.deleteMany({ where: { ownerId } });
  }

  async purgeExpired(): Promise<void> {
    const cutoff = new Date(
      this.clock.now().getTime() - AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );
    await this.prisma.agentConnectionEvent.deleteMany({ where: { createdAt: { lt: cutoff } } });
  }
}
