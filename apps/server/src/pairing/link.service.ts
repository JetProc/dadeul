import {
  JOIN_CAPABILITIES_FULL,
  JOIN_CAPABILITIES_READ_ONLY,
  JOIN_MESSAGES,
  joinConfirmationA,
  joinConfirmationB,
  joinSentence,
  normalizeJoinService,
} from '@dadeul/room-protocol';
import { Inject, Injectable } from '@nestjs/common';
import { ConnectionEventsService } from '../audit/connection-events.service.js';
import { randomSecret, safeEqual, sha256 } from '../auth/crypto.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { ConnectionLink, Prisma } from '../generated/prisma/client.js';
import { PROVIDER_DISPLAY_NAMES, providerConfig, providerDisplayName } from '../oauth/providers.js';
import { SUPPORTED_SCOPES } from '../oauth/scopes.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoomAccess, reopenQuestions } from '../privacy/question-start.js';
import { AnomalyService, type SourceSignals } from './anomaly.js';
import { deriveJoinCode, joinLink, newJoinNonce } from './join-secret.js';
import { LINK_TTL_SECONDS } from './link.config.js';
import { buildPairingTokens, type PairingTokenBody } from './pairing-tokens.js';

export type LinkFailureReason =
  | 'link_invalid'
  | 'link_locked'
  | 'code_mismatch'
  | 'approval_pending'
  | 'rate_limited'
  | 'tier_conflict'
  | 'not_requested'
  | 'connection_changed'
  | 'anomaly';

export class LinkFailure extends Error {
  constructor(
    readonly reason: LinkFailureReason,
    readonly status = 400,
  ) {
    super(reason);
    this.name = 'LinkFailure';
  }
}

export class LinkNotFound extends Error {
  constructor() {
    super('link_not_found');
    this.name = 'LinkNotFound';
  }
}

/** Known provider ids: configured providers plus the named launch services. */
export function normalizeProvider(raw: unknown): string {
  if (typeof raw !== 'string') return 'other';
  // The guide's display names (`듀엣`) name the same provider as their ids (P3). Label only.
  const named = normalizeJoinService(raw);
  if (named !== 'other') return named;
  const id = raw.trim().toLowerCase();
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(id) || id === 'other') return 'other';
  const known = new Set([
    ...Object.keys(providerConfig()),
    ...Object.keys(PROVIDER_DISPLAY_NAMES),
    'claude',
    'chatgpt',
    'gemini',
  ]);
  known.delete('other');
  return known.has(id) ? id : 'other';
}

export function providerNameOf(provider: string | null | undefined): string {
  if (!provider || provider === 'other') return '기타 AI';
  return providerDisplayName(provider);
}

export interface LinkCurrentView {
  request_id: string;
  room_id: string | null;
  room_name: string;
  status: 'issued' | 'full_pending' | 'full_approved' | 'read_only_approved' | 'locked' | 'revoked';
  expires_at: string;
  user_code: string;
  tier?: string;
  provider?: string;
  provider_name?: string;
  provider_verified?: boolean;
  confirmation?: string;
  capabilities?: string;
  include?: string[];
  read_only_expires_at?: string;
  existing_connection: {
    id: string;
    provider: string;
    provider_name: string;
  } | null;
  warning?: string;
  alert?: string;
  alert_kind?: 'link_locked' | 'anomaly_disconnected';
}

export interface LinkIssued {
  request_id: string;
  room_id: string | null;
  link: string;
  sentence: string;
  expires_at: string;
}

export interface LinkRequested {
  request_id: string;
  user_code: string;
  confirmation: string;
  capabilities: string;
  provider_name: string;
  provider_verified: false;
  claim_key: string;
  expires_at: string;
}

/**
 * Link-based connection state machine (spec 035). GET/HEAD previews never touch this service.
 * Only token/key hashes, nonces and coarse audit refs are stored; secrets are never logged.
 */
@Injectable()
export class ConnectionLinkService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ConnectionEventsService) private readonly events: ConnectionEventsService,
    @Inject(AnomalyService) private readonly anomaly: AnomalyService,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
  ) {}

  async issue(userId: string, roomId: string | null, signals?: SourceSignals): Promise<LinkIssued> {
    if (signals) {
      const active = await this.prisma.connectionLink.findFirst({
        where: {
          userId,
          status: {
            in: ['issued', 'full_pending', 'full_approved', 'read_only_approved', 'full_claimed'],
          },
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (active) {
        const verdict = this.anomaly.observe({
          linkId: active.id,
          role: 'owner',
          signals,
          credential: true,
        });
        if (verdict.blocked) {
          await this.anomaly.enforce({
            linkId: active.id,
            ownerId: userId,
            reason: verdict.reason ?? 'anomaly',
            signals,
          });
          throw new LinkFailure('anomaly', 403);
        }
      }
    }
    if (roomId !== null) {
      const member = await this.prisma.roomMember.findUnique({
        where: { roomId_userId: { roomId, userId } },
        select: { roomId: true },
      });
      if (!member) throw new LinkNotFound();
    }
    const secret = randomSecret(32);
    const linkCodeNonce = newJoinNonce();
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      const now = this.clock.now();
      const active = await tx.connectionLink.findMany({
        where: {
          userId,
          status: { in: ['issued', 'full_pending', 'full_approved', 'read_only_approved'] },
        },
      });
      for (const old of active) {
        await this.revokeRowIn(
          tx,
          old,
          now,
          old.status === 'read_only_approved' ? 'read_only_revoked' : 'link_cancelled',
          'reissued',
        );
      }
      const existing = await tx.agentGrant.findUnique({
        where: { userId },
        select: { id: true, version: true },
      });
      const created = await tx.connectionLink.create({
        data: {
          userId,
          roomId,
          secretHash: sha256(secret),
          expiresAt: new Date(now.getTime() + LINK_TTL_SECONDS * 1000),
          status: 'issued',
          linkCodeNonce,
          existingGrantId: existing?.id ?? null,
          existingGrantVersion: existing?.version ?? null,
          createdAt: now,
        },
      });
      await this.events.record(
        {
          ownerId: userId,
          kind: 'link_issued',
          requestId: created.id,
          ...(roomId !== null ? { roomId } : {}),
          transport: 'connection_link',
        },
        tx,
      );
      return created;
    });
    if (signals) {
      this.anomaly.observe({ linkId: row.id, role: 'owner', signals });
      this.anomaly.establish({ linkId: row.id, role: 'owner', signals });
    }
    const link = joinLink(secret);
    return {
      request_id: row.id,
      room_id: roomId,
      link,
      sentence: joinSentence(link),
      expires_at: row.expiresAt.toISOString(),
    };
  }

  async current(userId: string): Promise<LinkCurrentView | null> {
    await this.expireDueForUser(userId);
    const rows = await this.prisma.connectionLink.findMany({
      where: {
        userId,
        status: { in: ['issued', 'full_pending', 'full_approved', 'read_only_approved'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 1,
    });
    const row = rows[0];
    if (!row) {
      // Lock/anomaly alert survives after the link is no longer active, bound to that link row
      // only so a new link never inherits an old alert.
      const latest = await this.prisma.connectionLink.findFirst({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      });
      if (!latest || (latest.status !== 'locked' && latest.status !== 'revoked')) return null;
      const alertEvent = await this.prisma.agentConnectionEvent.findFirst({
        where: {
          ownerId: userId,
          requestId: latest.id,
          kind: { in: ['link_locked', 'anomaly_disconnected'] },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (!alertEvent) return null;
      const base = await this.view(latest);
      return {
        ...base,
        alert:
          alertEvent.kind === 'link_locked' ? JOIN_MESSAGES.link_locked : JOIN_MESSAGES.anomaly,
        alert_kind: alertEvent.kind === 'link_locked' ? 'link_locked' : 'anomaly_disconnected',
      };
    }
    const now = this.clock.now();
    if (row.status === 'read_only_approved') {
      if (!row.readOnlyExpiresAt || row.readOnlyExpiresAt <= now) return null;
    }
    return this.view(row);
  }

  /** Public link page reads the row without mutating or consuming it. */
  async inspect(
    token: unknown,
  ): Promise<{ id: string; user_code: string; status: string; expiresAt: Date } | null> {
    if (typeof token !== 'string' || token.length < 16 || token.length > 256) return null;
    const row = await this.prisma.connectionLink.findUnique({
      where: { secretHash: sha256(token) },
      select: { id: true, status: true, expiresAt: true, linkCodeNonce: true },
    });
    if (!row) return null;
    if (row.status !== 'issued' || row.expiresAt <= this.clock.now()) return null;
    return {
      id: row.id,
      user_code: row.linkCodeNonce ? deriveJoinCode('b', row.id, row.linkCodeNonce) : '',
      status: row.status,
      expiresAt: row.expiresAt,
    };
  }

  async exchange(
    rawToken: unknown,
    rawProvider: unknown,
    signals: SourceSignals,
  ): Promise<LinkRequested> {
    if (typeof rawToken !== 'string' || rawToken.length < 16 || rawToken.length > 256)
      throw new LinkFailure('link_invalid');
    const found = await this.prisma.connectionLink.findUnique({
      where: { secretHash: sha256(rawToken) },
      select: { id: true, userId: true },
    });
    if (!found) throw new LinkFailure('link_invalid');
    const before = await this.prisma.connectionLink.findUnique({
      where: { id: found.id },
      select: { status: true, expiresAt: true },
    });
    if (before && before.status === 'issued' && before.expiresAt > this.clock.now()) {
      const verdict = this.anomaly.observe({ linkId: found.id, role: 'assistant', signals });
      if (verdict.blocked) {
        await this.anomaly.enforce({
          linkId: found.id,
          ownerId: found.userId,
          reason: verdict.reason ?? 'anomaly',
          signals,
        });
        throw new LinkFailure('anomaly', 403);
      }
    }

    let lockedGrantOwner: string | null = null;
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${found.userId} FOR UPDATE`;
      const now = this.clock.now();
      const row = await tx.connectionLink.findUnique({ where: { id: found.id } });
      if (!row) return { kind: 'invalid' as const };
      if (row.status === 'read_only_approved') {
        await this.events.record(
          {
            ownerId: row.userId,
            kind: 'tier_conflict',
            reason: 'read_only_approved',
            requestId: row.id,
            ...(row.roomId !== null ? { roomId: row.roomId } : {}),
            transport: 'connection_link',
          },
          tx,
        );
        return { kind: 'invalid' as const };
      }
      if (
        row.status === 'full_pending' ||
        row.status === 'full_approved' ||
        row.status === 'full_claimed'
      ) {
        // First-exchange lock: a second POST exchange revokes everything derived from this link.
        const updated = await tx.connectionLink.updateMany({
          where: { id: row.id, status: { in: ['full_pending', 'full_approved', 'full_claimed'] } },
          data: {
            status: 'locked',
            lockedAt: now,
            revokedAt: now,
            claimKeyHash: null,
            requestCodeNonce: null,
            replyRefHash: null,
            replyExpiresAt: null,
          },
        });
        if (updated.count === 1) {
          if (row.grantId) {
            await tx.agentGrant.deleteMany({ where: { id: row.grantId, userId: row.userId } });
            lockedGrantOwner = row.userId;
          }
          await tx.replyPrepare.updateMany({
            where: { linkId: row.id, consumedAt: null, invalidatedAt: null },
            data: { invalidatedAt: now },
          });
          await this.events.record(
            {
              ownerId: row.userId,
              kind: 'link_locked',
              reason: 'second_exchange',
              requestId: row.id,
              ...(row.roomId !== null ? { roomId: row.roomId } : {}),
              transport: 'connection_link',
            },
            tx,
          );
        }
        return { kind: 'invalid' as const };
      }
      if (row.status !== 'issued' || row.expiresAt <= now) {
        if (row.expiresAt <= now && (row.status === 'issued' || row.status === 'full_pending')) {
          await tx.connectionLink.updateMany({
            where: { id: row.id, status: row.status },
            data: { status: 'revoked', revokedAt: now, claimKeyHash: null, requestCodeNonce: null },
          });
          await this.events.record(
            {
              ownerId: row.userId,
              kind: 'link_expired',
              reason: 'expired',
              requestId: row.id,
              ...(row.roomId !== null ? { roomId: row.roomId } : {}),
              transport: 'connection_link',
            },
            tx,
          );
        }
        return { kind: 'invalid' as const };
      }
      const claimKey = randomSecret(32);
      const requestNonce = newJoinNonce();
      const provider = normalizeProvider(rawProvider);
      const updated = await tx.connectionLink.updateMany({
        where: { id: row.id, status: 'issued', expiresAt: { gt: now } },
        data: {
          status: 'full_pending',
          tier: 'full',
          claimKeyHash: sha256(claimKey),
          requestCodeNonce: requestNonce,
          codeAttempts: 0,
          provider,
          providerVerified: false,
        },
      });
      if (updated.count !== 1) return { kind: 'invalid' as const };
      await this.events.record(
        {
          ownerId: row.userId,
          kind: 'link_requested',
          provider,
          requestId: row.id,
          ...(row.roomId !== null ? { roomId: row.roomId } : {}),
          transport: 'connection_link',
        },
        tx,
      );
      return { kind: 'ok' as const, claimKey, requestNonce, provider, expiresAt: row.expiresAt };
    });
    if (lockedGrantOwner) await this.gate.emitChanged(lockedGrantOwner);
    if (result.kind !== 'ok') throw new LinkFailure('link_invalid');
    const code = deriveJoinCode('a', found.id, result.requestNonce);
    const providerName = providerNameOf(result.provider);
    this.anomaly.establish({ linkId: found.id, role: 'assistant', signals });
    return {
      request_id: found.id,
      user_code: code,
      confirmation: joinConfirmationA(providerName),
      capabilities: JOIN_CAPABILITIES_FULL,
      provider_name: providerName,
      provider_verified: false,
      claim_key: result.claimKey,
      expires_at: result.expiresAt.toISOString(),
    };
  }

  async decide(
    userId: string,
    requestId: string,
    approve: boolean,
    rawUserCode: unknown,
    signals: SourceSignals,
  ): Promise<
    { status: 'approved'; view: Omit<LinkCurrentView, 'user_code'> } | { status: 'rejected' }
  > {
    const row = await this.prisma.connectionLink.findUnique({ where: { id: requestId } });
    if (!row || row.userId !== userId) throw new LinkNotFound();
    if (!approve) {
      if (row.status !== 'full_pending') throw new LinkFailure('link_invalid');
      await this.prisma.$transaction(async (tx) => {
        const now = this.clock.now();
        const updated = await tx.connectionLink.updateMany({
          where: { id: row.id, userId, status: 'full_pending' },
          data: {
            status: 'revoked',
            revokedAt: now,
            claimKeyHash: null,
            requestCodeNonce: null,
          },
        });
        if (updated.count === 1) {
          await this.events.record(
            {
              ownerId: userId,
              kind: 'link_rejected',
              reason: 'rejected',
              requestId: row.id,
              ...(row.roomId !== null ? { roomId: row.roomId } : {}),
              ...(row.provider ? { provider: row.provider } : {}),
              transport: 'connection_link',
            },
            tx,
          );
        }
      });
      return { status: 'rejected' };
    }
    const now = this.clock.now();
    if (row.expiresAt <= now) {
      await this.expireRow(row, 'expired');
      throw new LinkFailure('link_invalid');
    }
    if (row.status === 'read_only_approved') {
      await this.recordTierConflict(row, 'read_only_approved');
      throw new LinkFailure('link_invalid');
    }
    if (row.status !== 'full_pending' && row.status !== 'full_approved')
      throw new LinkFailure('link_invalid');
    const verdict = this.anomaly.observe({
      linkId: row.id,
      role: 'owner',
      signals,
      credential: true,
    });
    if (verdict.blocked) {
      await this.anomaly.enforce({
        linkId: row.id,
        ownerId: userId,
        reason: verdict.reason ?? 'anomaly',
        signals,
      });
      throw new LinkFailure('anomaly', 403);
    }
    const expected = row.requestCodeNonce
      ? deriveJoinCode('a', row.id, row.requestCodeNonce)
      : null;
    const code = typeof rawUserCode === 'string' ? rawUserCode.trim() : '';
    if (!expected || !/^\d{4}$/.test(code) || !safeEqual(code, expected)) {
      await this.recordCodeMismatch(row, userId);
      throw new LinkFailure('code_mismatch');
    }
    if (row.status === 'full_approved') {
      const view = await this.view(row);
      const { user_code: _code, ...safe } = view;
      return { status: 'approved', view: safe };
    }
    const existing = await this.prisma.agentGrant.findUnique({
      where: { userId },
      select: { id: true, version: true },
    });
    if (
      (row.existingGrantId ?? null) !== (existing?.id ?? null) ||
      (row.existingGrantVersion ?? null) !== (existing?.version ?? null)
    ) {
      await this.rejectChanged(row);
      throw new LinkFailure('connection_changed');
    }
    if (row.roomId !== null) {
      const member = await this.prisma.roomMember.findUnique({
        where: { roomId_userId: { roomId: row.roomId, userId } },
        select: { roomId: true },
      });
      if (!member) {
        await this.rejectChanged(row);
        throw new LinkFailure('connection_changed');
      }
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const count = await tx.connectionLink.updateMany({
        where: { id: row.id, userId, status: 'full_pending', expiresAt: { gt: now } },
        data: { status: 'full_approved', approvedAt: now, codeAttempts: 0 },
      });
      if (count.count !== 1) return false;
      await this.events.record(
        {
          ownerId: userId,
          kind: 'link_approved',
          requestId: row.id,
          ...(row.roomId !== null ? { roomId: row.roomId } : {}),
          ...(row.provider ? { provider: row.provider } : {}),
          transport: 'connection_link',
        },
        tx,
      );
      return true;
    });
    if (!updated) throw new LinkFailure('link_invalid');
    this.anomaly.establish({ linkId: row.id, role: 'owner', signals });
    const fresh = await this.prisma.connectionLink.findUniqueOrThrow({ where: { id: row.id } });
    const view = await this.view(fresh);
    const { user_code: _code, ...safe } = view;
    return { status: 'approved', view: safe };
  }

  async claim(rawClaimKey: unknown, signals: SourceSignals): Promise<PairingTokenBody> {
    if (typeof rawClaimKey !== 'string' || rawClaimKey.length === 0 || rawClaimKey.length > 256)
      throw new LinkFailure('link_invalid');
    const candidate = await this.prisma.connectionLink.findUnique({
      where: { claimKeyHash: sha256(rawClaimKey) },
      select: { id: true, userId: true, roomId: true },
    });
    if (!candidate) throw new LinkFailure('link_invalid');
    const verdict = this.anomaly.observe({ linkId: candidate.id, role: 'assistant', signals });
    if (verdict.blocked) {
      await this.anomaly.enforce({
        linkId: candidate.id,
        ownerId: candidate.userId,
        reason: verdict.reason ?? 'anomaly',
        signals,
      });
      throw new LinkFailure('anomaly', 403);
    }
    const result = await this.prisma.$transaction(
      async (
        tx,
      ): Promise<
        | { kind: 'tokens'; body: PairingTokenBody }
        | { kind: 'pending' }
        | { kind: 'invalid'; reason: LinkFailureReason }
      > => {
        // The room before the user, like every other change of AI access in a room.
        if (candidate.roomId !== null) await lockRoomAccess(tx, candidate.roomId);
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${candidate.userId} FOR UPDATE`;
        const now = this.clock.now();
        const row = await tx.connectionLink.findUnique({ where: { id: candidate.id } });
        if (!row) return { kind: 'invalid', reason: 'link_invalid' };
        if (
          row.expiresAt <= now &&
          (row.status === 'full_pending' || row.status === 'full_approved')
        ) {
          await tx.connectionLink.updateMany({
            where: { id: row.id },
            data: { status: 'revoked', revokedAt: now, claimKeyHash: null, requestCodeNonce: null },
          });
          await this.events.record(
            {
              ownerId: row.userId,
              kind: 'link_expired',
              reason: 'expired',
              requestId: row.id,
              ...(row.roomId !== null ? { roomId: row.roomId } : {}),
              transport: 'connection_link',
            },
            tx,
          );
          return { kind: 'invalid', reason: 'link_invalid' };
        }
        if (row.status === 'full_pending') return { kind: 'pending' };
        if (row.status !== 'full_approved') return { kind: 'invalid', reason: 'link_invalid' };
        const member =
          row.roomId === null
            ? null
            : await tx.roomMember.findUnique({
                where: { roomId_userId: { roomId: row.roomId, userId: row.userId } },
                select: { roomId: true },
              });
        if (row.roomId !== null && !member) {
          await tx.connectionLink.updateMany({
            where: { id: row.id },
            data: { status: 'revoked', revokedAt: now, claimKeyHash: null, requestCodeNonce: null },
          });
          await this.events.record(
            {
              ownerId: row.userId,
              kind: 'link_rejected',
              reason: 'room_lost',
              requestId: row.id,
              ...(row.roomId !== null ? { roomId: row.roomId } : {}),
              transport: 'connection_link',
            },
            tx,
          );
          return { kind: 'invalid', reason: 'link_invalid' };
        }
        const existing = await tx.agentGrant.findUnique({
          where: { userId: row.userId },
          select: { id: true, version: true },
        });
        if (
          (row.existingGrantId ?? null) !== (existing?.id ?? null) ||
          (row.existingGrantVersion ?? null) !== (existing?.version ?? null)
        ) {
          await tx.connectionLink.updateMany({
            where: { id: row.id },
            data: { status: 'revoked', revokedAt: now, claimKeyHash: null, requestCodeNonce: null },
          });
          await this.events.record(
            {
              ownerId: row.userId,
              kind: 'link_rejected',
              reason: 'connection_changed',
              requestId: row.id,
              ...(row.roomId !== null ? { roomId: row.roomId } : {}),
              transport: 'connection_link',
            },
            tx,
          );
          return { kind: 'invalid', reason: 'connection_changed' };
        }
        const provider = row.provider ?? 'other';
        const tokens = buildPairingTokens(now, row.roomId);
        if (row.roomId !== null) await reopenQuestions(tx, row.roomId, row.userId, now);
        if (existing) await tx.agentGrant.delete({ where: { id: existing.id } });
        const grant = await tx.agentGrant.create({
          data: {
            userId: row.userId,
            clientId: null,
            provider,
            transport: 'connection_link',
            providerVerified: false,
            externalAccountId: null,
            scopes: [...SUPPORTED_SCOPES],
            roomId: null,
            version: 1,
            lastUsedAt: null,
            pairingRefreshExpiresAt: tokens.refreshExpires,
            tokens: { createMany: { data: tokens.rows } },
          },
          select: { id: true },
        });
        if (row.roomId !== null) {
          await tx.agentRoomBinding.create({
            data: { grantId: grant.id, userId: row.userId, roomId: row.roomId },
          });
        }
        await tx.connectionLink.update({
          where: { id: row.id },
          data: {
            status: 'full_claimed',
            claimedAt: now,
            grantId: grant.id,
            claimKeyHash: null,
            requestCodeNonce: null,
            codeAttempts: 0,
            linkCodeNonce: null,
          },
        });
        await this.events.record(
          {
            ownerId: row.userId,
            kind: 'credential_claimed',
            provider,
            requestId: row.id,
            ...(row.roomId !== null ? { roomId: row.roomId } : {}),
            transport: 'connection_link',
          },
          tx,
        );
        if (existing)
          await this.events.record(
            {
              ownerId: row.userId,
              kind: 'link_replaced',
              provider,
              requestId: row.id,
              ...(row.roomId !== null ? { roomId: row.roomId } : {}),
              transport: 'connection_link',
            },
            tx,
          );
        return { kind: 'tokens', body: tokens.body };
      },
      { isolationLevel: 'ReadCommitted' },
    );
    if (result.kind === 'pending') throw new LinkFailure('approval_pending', 409);
    if (result.kind === 'invalid') throw new LinkFailure('link_invalid', 400);
    await this.gate.emitChanged(candidate.userId);
    this.anomaly.establish({ linkId: candidate.id, role: 'assistant', signals });
    return result.body;
  }

  /** Serialize with issue and claim; only the selected unclaimed link may be revoked. */
  async cancel(userId: string, id: string): Promise<boolean> {
    const changed = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      const now = this.clock.now();
      const target: Prisma.ConnectionLinkWhereInput = {
        id,
        userId,
        revokedAt: null,
        OR: [
          { status: { in: ['issued', 'full_pending', 'full_approved'] }, expiresAt: { gt: now } },
          { status: 'read_only_approved', readOnlyExpiresAt: { gt: now } },
        ],
      };
      const row = await tx.connectionLink.findFirst({ where: target });
      if (!row) return false;
      return this.revokeRowIn(
        tx,
        row,
        now,
        row.status === 'read_only_approved' ? 'read_only_revoked' : 'link_cancelled',
        'cancelled',
        { ...target, status: row.status },
      );
    });
    if (changed) await this.gate.emitChanged(userId);
    return changed;
  }

  /** Account-wide cleanup is reserved for actual connection changes. */
  async cancelForUser(
    userId: string,
    reason: 'connected' | 'disconnected',
    emit = true,
  ): Promise<void> {
    const statuses = [
      'issued',
      'full_pending',
      'full_approved',
      'read_only_approved',
      'full_claimed',
    ];
    const changed = await this.prisma.$transaction(async (tx) => {
      const now = this.clock.now();
      const active = await tx.connectionLink.findMany({
        where: { userId, status: { in: statuses } },
      });
      for (const row of active) {
        await this.revokeRowIn(
          tx,
          row,
          now,
          row.status === 'read_only_approved' ? 'read_only_revoked' : 'link_cancelled',
          reason,
        );
        // Connection changes also remove the old grant, its tokens and room bindings (046 FR-014).
        if (row.grantId) await tx.agentGrant.deleteMany({ where: { id: row.grantId, userId } });
      }
      return active.length > 0;
    });
    if (emit && changed) await this.gate.emitChanged(userId);
  }

  /** Revoke room-bound pending links and room access when its owner leaves that room. */
  async revokeForRoomMembership(userId: string, roomId: string): Promise<void> {
    const now = this.clock.now();
    const active = await this.prisma.connectionLink.findMany({
      where: {
        userId,
        roomId,
        status: { in: ['issued', 'full_pending', 'full_approved', 'read_only_approved'] },
      },
    });
    await this.prisma.$transaction(async (tx) => {
      for (const row of active) {
        await tx.connectionLink.updateMany({
          where: { id: row.id, status: { notIn: ['revoked', 'locked'] } },
          data: {
            status: 'revoked',
            revokedAt: now,
            claimKeyHash: null,
            requestCodeNonce: null,
            replyRefHash: null,
            replyExpiresAt: null,
          },
        });
      }
      await tx.agentRoomBinding.deleteMany({ where: { userId, roomId } });
      await tx.agentGrant.updateMany({ where: { userId, roomId }, data: { roomId: null } });
    });
  }

  /** Lazily revoke expired links/requests for an owner. */
  async expireDueForUser(userId: string): Promise<void> {
    const now = this.clock.now();
    const due = await this.prisma.connectionLink.findMany({
      where: {
        userId,
        status: { in: ['issued', 'full_pending', 'full_approved'] },
        expiresAt: { lte: now },
      },
    });
    for (const row of due) await this.expireRow(row, 'expired');
    const readOnlyDue = await this.prisma.connectionLink.findMany({
      where: {
        userId,
        status: 'read_only_approved',
        readOnlyExpiresAt: { lte: now },
      },
    });
    for (const row of readOnlyDue) await this.expireReadOnlyRow(row);
  }

  async purgeExpired(): Promise<void> {
    const now = this.clock.now();
    // Clear one-time data at 23h so an hourly cleanup always removes it within the 24h promise.
    const retention = new Date(now.getTime() - 23 * 60 * 60 * 1000);
    await this.prisma.replyPrepare.deleteMany({
      where: { OR: [{ expiresAt: { lte: retention } }, { invalidatedAt: { lte: retention } }] },
    });
    await this.prisma.replyConsumption.deleteMany({ where: { consumedAt: { lte: retention } } });
    const due = await this.prisma.connectionLink.findMany({
      where: {
        OR: [
          {
            status: { in: ['issued', 'full_pending', 'full_approved'] },
            expiresAt: { lte: now },
          },
          {
            status: 'read_only_approved',
            readOnlyExpiresAt: { lte: now },
          },
          {
            status: { in: ['read_only_approved', 'revoked', 'locked'] },
            createdAt: { lte: retention },
          },
        ],
      },
    });
    for (const row of due) {
      if (
        row.status === 'issued' ||
        row.status === 'full_pending' ||
        row.status === 'full_approved'
      ) {
        await this.expireRow(row, 'expired');
        if (row.expiresAt <= retention)
          await this.prisma.connectionLink.deleteMany({ where: { id: row.id } });
      } else if (row.status === 'read_only_approved') {
        await this.expireReadOnlyRow(row);
        if (row.readOnlyExpiresAt && row.readOnlyExpiresAt <= retention)
          await this.prisma.connectionLink.deleteMany({ where: { id: row.id } });
      } else if (row.createdAt <= retention) {
        await this.prisma.connectionLink.deleteMany({ where: { id: row.id } });
      }
    }
    // Keep a claimed link row while its derived credential lives (up to 30 days of refresh),
    // because refresh and agent API anomaly checks resolve the link through grantId.
    const claimed = await this.prisma.connectionLink.findMany({
      where: { status: 'full_claimed' },
    });
    for (const row of claimed) {
      if (row.createdAt > retention) continue;
      const grant = row.grantId
        ? await this.prisma.agentGrant.findUnique({
            where: { id: row.grantId },
            select: { pairingRefreshExpiresAt: true },
          })
        : null;
      if (!grant || (grant.pairingRefreshExpiresAt && grant.pairingRefreshExpiresAt <= now)) {
        await this.prisma.connectionLink.deleteMany({ where: { id: row.id } });
        continue;
      }
      if (
        row.secretHash !== null ||
        row.linkCodeNonce !== null ||
        row.requestCodeNonce !== null ||
        row.claimKeyHash !== null ||
        row.viewPassHash !== null ||
        row.replyRefHash !== null ||
        row.replyExpiresAt !== null ||
        row.replyConsumedAt !== null ||
        row.codeAttempts !== 0
      ) {
        await this.prisma.connectionLink.updateMany({
          where: { id: row.id, status: 'full_claimed' },
          data: {
            secretHash: null,
            linkCodeNonce: null,
            requestCodeNonce: null,
            claimKeyHash: null,
            viewPassHash: null,
            replyRefHash: null,
            replyExpiresAt: null,
            replyConsumedAt: null,
            codeAttempts: 0,
          },
        });
      }
    }
  }

  private async expireRow(row: ConnectionLink, reason: string): Promise<void> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.connectionLink.updateMany({
        where: {
          id: row.id,
          status: { in: ['issued', 'full_pending', 'full_approved'] },
          expiresAt: { lte: now },
        },
        data: { status: 'revoked', revokedAt: now, claimKeyHash: null, requestCodeNonce: null },
      });
      if (updated.count !== 1) return;
      await this.events.record(
        {
          ownerId: row.userId,
          kind: 'link_expired',
          reason,
          requestId: row.id,
          ...(row.roomId !== null ? { roomId: row.roomId } : {}),
          transport: 'connection_link',
        },
        tx,
      );
    });
  }

  async expireReadOnlyRow(row: ConnectionLink): Promise<void> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.connectionLink.updateMany({
        where: { id: row.id, status: 'read_only_approved', readOnlyExpiresAt: { lte: now } },
        data: { status: 'revoked', revokedAt: now, replyRefHash: null, replyExpiresAt: null },
      });
      if (updated.count === 1) {
        await tx.replyPrepare.updateMany({
          where: { linkId: row.id, consumedAt: null, invalidatedAt: null },
          data: { invalidatedAt: now },
        });
        await this.events.record(
          {
            ownerId: row.userId,
            kind: 'read_only_expired',
            reason: 'expired',
            requestId: row.id,
            ...(row.roomId !== null ? { roomId: row.roomId } : {}),
            transport: 'connection_link',
          },
          tx,
        );
      }
    });
  }

  private async revokeRowIn(
    tx: Prisma.TransactionClient,
    row: ConnectionLink,
    now: Date,
    kind: 'link_cancelled' | 'read_only_revoked' | 'link_rejected',
    reason: string,
    where: Prisma.ConnectionLinkWhereInput = {
      id: row.id,
      status: { notIn: ['revoked', 'locked'] },
    },
  ): Promise<boolean> {
    const updated = await tx.connectionLink.updateMany({
      where,
      data: {
        status: 'revoked',
        revokedAt: now,
        claimKeyHash: null,
        requestCodeNonce: null,
        replyRefHash: null,
        replyExpiresAt: null,
      },
    });
    if (updated.count === 1) {
      await tx.replyPrepare.updateMany({
        where: { linkId: row.id, consumedAt: null, invalidatedAt: null },
        data: { invalidatedAt: now },
      });
      await this.events.record(
        {
          ownerId: row.userId,
          kind,
          reason,
          requestId: row.id,
          ...(row.roomId !== null ? { roomId: row.roomId } : {}),
          ...(row.provider ? { provider: row.provider } : {}),
          transport: 'connection_link',
        },
        tx,
      );
    }
    return updated.count === 1;
  }

  private async recordCodeMismatch(row: ConnectionLink, userId: string): Promise<void> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.connectionLink.update({
        where: { id: row.id },
        data: { codeAttempts: { increment: 1 } },
        select: { codeAttempts: true },
      });
      await this.events.record(
        {
          ownerId: userId,
          kind: 'link_code_mismatch',
          reason: 'code_mismatch',
          requestId: row.id,
          ...(row.roomId !== null ? { roomId: row.roomId } : {}),
          ...(row.provider ? { provider: row.provider } : {}),
          transport: 'connection_link',
        },
        tx,
      );
      if (updated.codeAttempts >= 5) {
        await tx.connectionLink.updateMany({
          where: { id: row.id },
          data: {
            status: 'revoked',
            revokedAt: now,
            claimKeyHash: null,
            requestCodeNonce: null,
            replyRefHash: null,
            replyExpiresAt: null,
          },
        });
        await tx.replyPrepare.updateMany({
          where: { linkId: row.id, consumedAt: null, invalidatedAt: null },
          data: { invalidatedAt: now },
        });
        await tx.connectionLink.updateMany({
          where: { id: row.id },
          data: { status: 'revoked' },
        });
      }
    });
    const fresh = await this.prisma.connectionLink.findUnique({ where: { id: row.id } });
    if (fresh && fresh.codeAttempts >= 5) throw new LinkFailure('rate_limited', 429);
  }

  private async recordTierConflict(row: ConnectionLink, reason: string): Promise<void> {
    await this.events.record({
      ownerId: row.userId,
      kind: 'tier_conflict',
      reason,
      requestId: row.id,
      ...(row.roomId !== null ? { roomId: row.roomId } : {}),
      transport: 'connection_link',
    });
  }

  private async rejectChanged(row: ConnectionLink): Promise<void> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.connectionLink.updateMany({
        where: { id: row.id, status: { notIn: ['revoked', 'locked'] } },
        data: { status: 'revoked', revokedAt: now, claimKeyHash: null, requestCodeNonce: null },
      });
      if (updated.count === 1)
        await this.events.record(
          {
            ownerId: row.userId,
            kind: 'link_rejected',
            reason: 'connection_changed',
            requestId: row.id,
            ...(row.roomId !== null ? { roomId: row.roomId } : {}),
            ...(row.provider ? { provider: row.provider } : {}),
            transport: 'connection_link',
          },
          tx,
        );
    });
  }

  private async view(row: ConnectionLink): Promise<LinkCurrentView> {
    const existing = await this.prisma.agentGrant.findUnique({
      where: { userId: row.userId },
      select: { id: true, provider: true },
    });
    const room =
      row.roomId === null
        ? null
        : await this.prisma.room.findUnique({
            where: { id: row.roomId },
            select: { name: true },
          });
    const existingConnection = existing
      ? {
          id: existing.id,
          provider: existing.provider,
          provider_name: providerDisplayName(existing.provider),
        }
      : null;
    const isReadOnly = row.status === 'read_only_approved';
    const provider = row.provider ?? 'other';
    const providerName = providerNameOf(row.provider ?? provider);
    const userCode = isReadOnly
      ? row.linkCodeNonce
        ? deriveJoinCode('b', row.id, row.linkCodeNonce)
        : ''
      : row.requestCodeNonce
        ? deriveJoinCode('a', row.id, row.requestCodeNonce)
        : row.linkCodeNonce
          ? deriveJoinCode('b', row.id, row.linkCodeNonce)
          : '';
    return {
      request_id: row.id,
      room_id: row.roomId,
      room_name: room?.name ?? '',
      status: row.status as LinkCurrentView['status'],
      expires_at: row.expiresAt.toISOString(),
      user_code: userCode,
      ...(row.tier ? { tier: row.tier } : {}),
      ...(row.status === 'issued'
        ? {}
        : {
            provider,
            provider_name: providerName,
            provider_verified: false,
            confirmation: isReadOnly
              ? joinConfirmationB(providerName)
              : joinConfirmationA(providerName),
            capabilities: isReadOnly ? JOIN_CAPABILITIES_READ_ONLY : JOIN_CAPABILITIES_FULL,
          }),
      ...(isReadOnly
        ? {
            include: [...row.include],
            ...(row.readOnlyExpiresAt
              ? { read_only_expires_at: row.readOnlyExpiresAt.toISOString() }
              : {}),
          }
        : {}),
      existing_connection: existingConnection,
      ...(existingConnection ? { warning: JOIN_MESSAGES.existing_warning } : {}),
    };
  }
}
