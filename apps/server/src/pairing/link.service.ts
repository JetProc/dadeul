import {
  LINK_CAPABILITIES,
  LINK_MESSAGES,
  linkConfirmation,
  linkSentence,
} from '@dadeul/room-protocol';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConnectionEventsService } from '../audit/connection-events.service.js';
import { randomSecret, sha256 } from '../auth/crypto.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { ConnectionLink, Prisma } from '../generated/prisma/client.js';
import { publicBaseUrl } from '../oauth/oauth.config.js';
import { providerDisplayName } from '../oauth/providers.js';
import { SUPPORTED_SCOPES } from '../oauth/scopes.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  LINK_TTL_SECONDS,
  linkProviderDisplayName,
  newLinkPhrase,
  normalizeLinkProvider,
} from './link.config.js';
import { buildPairingTokens, type PairingTokenBody } from './pairing-tokens.js';

export type LinkRefusalReason =
  | 'unknown'
  | 'consumed'
  | 'expired'
  | 'connection_changed'
  | 'approval_pending'
  | 'not_requested'
  | 'rejected';

/** Refused link operation. The reason is for the server; callers show fixed copy only. */
export class LinkRefusal extends Error {
  constructor(readonly reason: LinkRefusalReason) {
    super(reason);
    this.name = 'LinkRefusal';
  }
}

export class LinkNotFound extends Error {
  constructor() {
    super('link_not_found');
    this.name = 'LinkNotFound';
  }
}

export interface LinkConnectionView {
  id: string;
  provider: string;
  provider_name: string;
}

export interface LinkCurrentView {
  request_id: string;
  status: 'issued' | 'pending' | 'approved';
  expires_at: string;
  link?: string;
  sentence?: string;
  phrase?: string;
  provider?: string;
  provider_name?: string;
  provider_verified?: boolean;
  confirmation?: string;
  capabilities?: string;
  existing_connection: LinkConnectionView | null;
  warning?: string;
}

export interface LinkIssued {
  request_id: string;
  link: string;
  sentence: string;
  expires_at: string;
}

export interface LinkRequested {
  request_id: string;
  phrase: string;
  provider: string;
  provider_name: string;
  provider_verified: false;
  confirmation: string;
  capabilities: string;
  claim_key: string;
  expires_at: string;
}

/**
 * One-time connection links (spec 035). The /j/ secret and claim key are random and only their
 * SHA-256 hashes are stored. Link preview (GET/HEAD) never calls this service. Logs carry only
 * fixed event names, reason codes and counts: never a secret, key, phrase, path or body.
 */
@Injectable()
export class ConnectionLinkService {
  private readonly logger = new Logger('ConnectionLinks');
  private readonly unidentified = new Map<string, number>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ConnectionEventsService) private readonly events: ConnectionEventsService,
  ) {}

  /** Issue a fresh link; any earlier active link or pending request of the owner ends first. */
  async issue(userId: string): Promise<LinkIssued> {
    const secret = randomSecret(32);
    const row = await this.prisma.$transaction(async (tx) => {
      // Serialize issuance per account: two tabs cannot both create a live link.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      const now = this.clock.now();
      const expiresAt = new Date(now.getTime() + LINK_TTL_SECONDS * 1000);
      const existing = await tx.agentGrant.findUnique({
        where: { userId },
        select: { id: true, version: true },
      });
      const active = await tx.connectionLink.findMany({
        where: { userId },
        select: { id: true, expiresAt: true, provider: true },
      });
      if (active.length > 0) {
        await tx.connectionLink.deleteMany({ where: { id: { in: active.map((r) => r.id) } } });
        for (const old of active)
          await this.events.record(
            old.expiresAt <= now
              ? {
                  ownerId: userId,
                  kind: 'link_expired',
                  requestId: old.id,
                  provider: old.provider ?? undefined,
                }
              : {
                  ownerId: userId,
                  kind: 'link_cancelled',
                  reason: 'reissued',
                  requestId: old.id,
                  provider: old.provider ?? undefined,
                },
            tx,
          );
      }
      const created = await tx.connectionLink.create({
        data: {
          userId,
          secretHash: sha256(secret),
          expiresAt,
          existingGrantId: existing?.id ?? null,
          existingGrantVersion: existing?.version ?? null,
        },
      });
      await this.events.record(
        {
          ownerId: userId,
          kind: 'link_issued',
          requestId: created.id,
          transport: 'connection_link',
        },
        tx,
      );
      return created;
    });
    const link = `${publicBaseUrl()}/j/${secret}`;
    return {
      request_id: row.id,
      link,
      sentence: linkSentence(link),
      expires_at: row.expiresAt.toISOString(),
    };
  }

  /** The owner's current active link or pending request, or null. */
  async current(userId: string): Promise<LinkCurrentView | null> {
    await this.expireDueForUser(userId);
    const row = await this.prisma.connectionLink.findFirst({
      where: { userId, status: { in: ['issued', 'pending', 'approved'] } },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) return null;
    return this.view(row);
  }

  /** The assistant submitted the /j/ secret: consume it atomically and create one request. */
  async request(
    rawSecret: unknown,
    rawProvider: unknown,
    clientName: string | undefined,
  ): Promise<LinkRequested> {
    const secret = typeof rawSecret === 'string' ? rawSecret.trim() : '';
    if (!secret || secret.length > 256) {
      this.unidentifiedFailure('malformed');
      throw new LinkRefusal('unknown');
    }
    const row = await this.prisma.connectionLink.findUnique({
      where: { secretHash: sha256(secret) },
    });
    if (!row) {
      this.unidentifiedFailure('unknown');
      throw new LinkRefusal('unknown');
    }
    const now = this.clock.now();
    if (row.expiresAt <= now) {
      await this.expireRow(row, 'expired');
      throw new LinkRefusal('expired');
    }
    if (row.consumedAt || row.status !== 'issued') throw new LinkRefusal('consumed');
    if (!(await this.connectionUnchanged(row))) {
      await this.endRow(row, {
        kind: 'link_rejected',
        reason: 'connection_changed',
      });
      throw new LinkRefusal('connection_changed');
    }
    const claimKey = randomSecret(32);
    const phrase = newLinkPhrase();
    const provider = normalizeLinkProvider(rawProvider) ?? 'other';
    const providerName = linkProviderDisplayName(provider);
    const updated = await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.connectionLink.updateMany({
        where: { id: row.id, consumedAt: null, status: 'issued', expiresAt: { gt: now } },
        data: {
          consumedAt: now,
          status: 'pending',
          claimKeyHash: sha256(claimKey),
          phrase,
          provider,
          providerVerified: false,
          clientName: clientName?.slice(0, 80) ?? null,
        },
      });
      if (consumed.count !== 1) return false;
      await this.events.record(
        {
          ownerId: row.userId,
          kind: 'link_requested',
          provider,
          transport: 'connection_link',
          requestId: row.id,
        },
        tx,
      );
      return true;
    });
    if (!updated) throw new LinkRefusal('consumed');
    return {
      request_id: row.id,
      phrase,
      provider,
      provider_name: providerName,
      provider_verified: false,
      confirmation: linkConfirmation(providerName, phrase, LINK_CAPABILITIES, false),
      capabilities: LINK_CAPABILITIES,
      claim_key: claimKey,
      expires_at: row.expiresAt.toISOString(),
    };
  }

  /** Only the issuer's signed-in session may approve or reject their own pending request. */
  async decide(
    userId: string,
    requestId: string,
    approve: boolean,
  ): Promise<LinkCurrentView | null> {
    const row = await this.prisma.connectionLink.findUnique({ where: { id: requestId } });
    if (!row || row.userId !== userId) throw new LinkNotFound();
    const now = this.clock.now();
    if (row.expiresAt <= now) {
      await this.expireRow(row, 'expired');
      throw new LinkRefusal('expired');
    }
    if (!approve) {
      await this.endRow(row, {
        kind: 'link_rejected',
        reason: 'rejected',
        ...(row.provider ? { provider: row.provider } : {}),
      });
      return null;
    }
    if (row.status === 'approved') return this.view(row);
    if (row.status !== 'pending' || !row.claimKeyHash || !row.phrase)
      throw new LinkRefusal('not_requested');
    if (!(await this.connectionUnchanged(row))) {
      await this.endRow(row, {
        kind: 'link_rejected',
        reason: 'connection_changed',
        ...(row.provider ? { provider: row.provider } : {}),
      });
      throw new LinkRefusal('connection_changed');
    }
    const applied = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.connectionLink.updateMany({
        where: { id: row.id, userId, status: 'pending', expiresAt: { gt: now } },
        data: { status: 'approved', approvedAt: now },
      });
      if (updated.count !== 1) return false;
      await this.events.record(
        {
          ownerId: userId,
          kind: 'link_approved',
          transport: 'connection_link',
          requestId: row.id,
          ...(row.provider ? { provider: row.provider } : {}),
        },
        tx,
      );
      return true;
    });
    if (!applied) throw new LinkRefusal('expired');
    const approved = await this.prisma.connectionLink.findUnique({ where: { id: row.id } });
    return approved ? this.view(approved) : null;
  }

  /**
   * Exchange the one-time claim key after the owner approved. Rechecks expiry, revocation and the
   * existing connection snapshot under the account lock, then replaces the connection and issues
   * tokens in the same transaction. On failure the existing connection stays untouched.
   */
  async claim(rawClaimKey: unknown): Promise<PairingTokenBody> {
    if (typeof rawClaimKey !== 'string' || rawClaimKey.length === 0 || rawClaimKey.length > 256) {
      this.unidentifiedFailure('malformed_claim');
      throw new LinkRefusal('unknown');
    }
    const keyHash = sha256(rawClaimKey);
    const candidate = await this.prisma.connectionLink.findUnique({
      where: { claimKeyHash: keyHash },
      select: { id: true, userId: true },
    });
    if (!candidate) {
      this.unidentifiedFailure('unknown_claim');
      throw new LinkRefusal('unknown');
    }
    const result = await this.prisma.$transaction(
      async (
        tx,
      ): Promise<
        | { kind: 'tokens'; body: PairingTokenBody }
        | { kind: 'pending' }
        | { kind: 'invalid'; reason: LinkRefusalReason }
      > => {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${candidate.userId} FOR UPDATE`;
        // Read the clock again after acquiring the account lock: a claim that waited past the
        // original 5-minute expiry must not replace the existing connection.
        const lockedNow = this.clock.now();
        const row = await tx.connectionLink.findUnique({ where: { id: candidate.id } });
        if (!row) return { kind: 'invalid', reason: 'unknown' };
        if (row.expiresAt <= lockedNow) {
          await tx.connectionLink.delete({ where: { id: row.id } });
          await this.events.record(
            {
              ownerId: row.userId,
              kind: 'link_expired',
              reason: 'expired',
              transport: 'connection_link',
              requestId: row.id,
              ...(row.provider ? { provider: row.provider } : {}),
            },
            tx,
          );
          return { kind: 'invalid', reason: 'expired' };
        }
        if (row.status === 'pending') return { kind: 'pending' };
        if (row.status !== 'approved') return { kind: 'invalid', reason: 'rejected' };
        const existing = await tx.agentGrant.findUnique({
          where: { userId: row.userId },
          select: { id: true, version: true, provider: true },
        });
        if (
          (row.existingGrantId ?? null) !== (existing?.id ?? null) ||
          (row.existingGrantVersion ?? null) !== (existing?.version ?? null)
        ) {
          await tx.connectionLink.delete({ where: { id: row.id } });
          await this.events.record(
            {
              ownerId: row.userId,
              kind: 'link_rejected',
              reason: 'connection_changed',
              transport: 'connection_link',
              requestId: row.id,
              ...(row.provider ? { provider: row.provider } : {}),
            },
            tx,
          );
          return { kind: 'invalid', reason: 'connection_changed' };
        }
        const provider = row.provider ?? 'other';
        const tokens = buildPairingTokens(lockedNow);
        if (existing) await tx.agentGrant.delete({ where: { id: existing.id } });
        await tx.agentGrant.create({
          data: {
            userId: row.userId,
            clientId: null,
            provider,
            transport: 'pairing_code',
            providerVerified: false,
            externalAccountId: null,
            scopes: [...SUPPORTED_SCOPES],
            lastUsedAt: null,
            pairingRefreshExpiresAt: tokens.refreshExpires,
            tokens: { createMany: { data: tokens.rows } },
          },
        });
        await this.events.record(
          {
            ownerId: row.userId,
            kind: 'link_claimed',
            provider,
            transport: 'pairing_code',
            requestId: row.id,
          },
          tx,
        );
        if (existing)
          await this.events.record(
            {
              ownerId: row.userId,
              kind: 'replaced',
              provider,
              transport: 'pairing_code',
              requestId: row.id,
            },
            tx,
          );
        await tx.connectionLink.delete({ where: { id: row.id } });
        return { kind: 'tokens', body: tokens.body };
      },
      { isolationLevel: 'ReadCommitted' },
    );
    if (result.kind === 'pending') throw new LinkRefusal('approval_pending');
    if (result.kind === 'invalid') throw new LinkRefusal(result.reason);
    return result.body;
  }

  /** Cancel or expire the owner's active link/request (UI 취소, disconnect, reissue). */
  async cancelForUser(
    userId: string,
    reason: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const now = this.clock.now();
    const active = await db.connectionLink.findMany({
      where: { userId, status: { in: ['issued', 'pending', 'approved'] } },
      select: { id: true, expiresAt: true, provider: true },
    });
    if (active.length === 0) return;
    await db.connectionLink.deleteMany({ where: { id: { in: active.map((r) => r.id) } } });
    for (const row of active)
      await this.events.record(
        row.expiresAt <= now
          ? {
              ownerId: userId,
              kind: 'link_expired',
              transport: 'connection_link',
              requestId: row.id,
              ...(row.provider ? { provider: row.provider } : {}),
            }
          : {
              ownerId: userId,
              kind: 'link_cancelled',
              reason,
              transport: 'connection_link',
              requestId: row.id,
              ...(row.provider ? { provider: row.provider } : {}),
            },
        db,
      );
  }

  /** Expire old active links of one owner and record the result once. */
  async expireDueForUser(userId: string): Promise<void> {
    const now = this.clock.now();
    const due = await this.prisma.connectionLink.findMany({
      where: {
        userId,
        status: { in: ['issued', 'pending', 'approved'] },
        expiresAt: { lte: now },
      },
      select: { id: true, userId: true, provider: true, expiresAt: true },
    });
    for (const row of due) await this.expireRow(row, 'expired');
  }

  /** Hourly cleanup for links nobody came back to. */
  async purgeExpired(): Promise<void> {
    const now = this.clock.now();
    const due = await this.prisma.connectionLink.findMany({
      where: { expiresAt: { lte: now } },
      select: { id: true, userId: true, provider: true, expiresAt: true },
    });
    for (const row of due) await this.expireRow(row, 'expired');
  }

  private async expireRow(
    row: Pick<ConnectionLink, 'id' | 'userId' | 'provider' | 'expiresAt'>,
    reason: string,
  ): Promise<void> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const deleted = await tx.connectionLink.deleteMany({
        where: { id: row.id, expiresAt: { lte: now } },
      });
      if (deleted.count !== 1) return;
      await this.events.record(
        {
          ownerId: row.userId,
          kind: 'link_expired',
          reason,
          transport: 'connection_link',
          requestId: row.id,
          ...(row.provider ? { provider: row.provider } : {}),
        },
        tx,
      );
    });
  }

  private async endRow(
    row: Pick<ConnectionLink, 'id' | 'userId' | 'provider'>,
    event: {
      kind: 'link_rejected' | 'link_cancelled' | 'link_expired';
      reason?: string;
      provider?: string;
    },
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const deleted = await tx.connectionLink.deleteMany({ where: { id: row.id } });
      if (deleted.count !== 1) return;
      await this.events.record(
        {
          ownerId: row.userId,
          kind: event.kind,
          reason: event.reason,
          transport: 'connection_link',
          requestId: row.id,
          ...((event.provider ?? row.provider)
            ? { provider: event.provider ?? row.provider ?? undefined }
            : {}),
        },
        tx,
      );
    });
  }

  private async connectionUnchanged(row: ConnectionLink): Promise<boolean> {
    const existing = await this.prisma.agentGrant.findUnique({
      where: { userId: row.userId },
      select: { id: true, version: true },
    });
    return (
      (row.existingGrantId ?? null) === (existing?.id ?? null) &&
      (row.existingGrantVersion ?? null) === (existing?.version ?? null)
    );
  }

  private async view(row: ConnectionLink): Promise<LinkCurrentView> {
    const existing = await this.prisma.agentGrant.findUnique({
      where: { userId: row.userId },
      select: { id: true, provider: true },
    });
    const existingConnection: LinkConnectionView | null = existing
      ? {
          id: existing.id,
          provider: existing.provider,
          provider_name: providerDisplayName(existing.provider),
        }
      : null;
    const base: LinkCurrentView = {
      request_id: row.id,
      status: row.status as LinkCurrentView['status'],
      expires_at: row.expiresAt.toISOString(),
      existing_connection: existingConnection,
      ...(existingConnection ? { warning: LINK_MESSAGES.existing_warning } : {}),
    };
    if (row.status === 'issued' || !row.phrase) return base;
    const provider = row.provider ?? 'other';
    const providerName = linkProviderDisplayName(provider);
    return {
      ...base,
      phrase: row.phrase,
      provider,
      provider_name: providerName,
      provider_verified: row.providerVerified,
      confirmation: linkConfirmation(
        providerName,
        row.phrase,
        LINK_CAPABILITIES,
        row.providerVerified,
      ),
      capabilities: LINK_CAPABILITIES,
    };
  }

  private unidentifiedFailure(reason: string): void {
    const count = (this.unidentified.get(reason) ?? 0) + 1;
    this.unidentified.set(reason, count);
    if (this.unidentified.size > 100) this.unidentified.clear();
    this.logger.warn(
      JSON.stringify({
        event: 'connection_link.unidentified_failure',
        reason,
        count,
      }),
    );
  }
}
