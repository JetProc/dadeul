import { Inject, Injectable } from '@nestjs/common';
import { ConnectionEventsService } from '../audit/connection-events.service.js';
import { randomSecret, sha256 } from '../auth/crypto.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { mcpResource } from '../oauth/oauth.config.js';
import { SUPPORTED_SCOPES } from '../oauth/scopes.js';
import { conflictMessages } from '../oauth/tokens.service.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AnomalyService, type SourceSignals } from './anomaly.js';
import {
  agentApiBaseUrl,
  connectDocUrl,
  newPairingCode,
  normalizePairingCode,
  PAIRING_ACCESS_TTL_SECONDS,
  PAIRING_CODE_MAX_FAILURES,
  PAIRING_CODE_RETENTION_SECONDS,
  PAIRING_CODE_TTL_SECONDS,
  PAIRING_REFRESH_TTL_SECONDS,
  type PairingProvider,
} from './pairing.config.js';
import { confirmPairingRotation, lockAgentGrant } from './rotation.js';

/** Issue refused (FR-010): another provider is connected (022 FR-001). */
export class PairingConflict extends Error {
  constructor(
    readonly provider: string,
    message: string,
  ) {
    super(message);
    this.name = 'PairingConflict';
  }
}

/** Every exchange failure looks the same to the caller (US3.7). The reason is for the audit only. */
export class CodeInvalid extends Error {
  constructor(readonly reason: string) {
    super('code_invalid');
    this.name = 'CodeInvalid';
  }
}

/** Refresh refused (FR-013). */
export class RefreshInvalid extends Error {
  constructor(readonly reason: string) {
    super('invalid_grant');
    this.name = 'RefreshInvalid';
  }
}

/** `POST /pair/exchange` and `POST /pair/refresh` success body (contracts/pairing.md). */
export interface PairingTokens {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  expires_at: string;
  refresh_token: string;
  mcp_url: string;
  api_base_url: string;
}

/**
 * One-time connection codes and the connections and tokens made from them (spec 023 FR-010 to
 * FR-013). Codes and tokens are random; only their SHA-256 hashes are stored, and neither is ever
 * logged or recorded (FR-020).
 */
@Injectable()
export class PairingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ConnectionEventsService) private readonly events: ConnectionEventsService,
    @Inject(AnomalyService) private readonly anomaly: AnomalyService,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
  ) {}

  /**
   * A new code for the owner's chosen provider. Any earlier unused code of the owner stops working
   * (US3.5). Refused when another provider is connected (US4.2).
   */
  async issue(
    userId: string,
    provider: PairingProvider,
    replaceId?: string,
  ): Promise<{ code: string; expires_at: string; connect_url: string }> {
    const existing = await this.prisma.agentGrant.findUnique({
      where: { userId },
      select: { id: true, provider: true },
    });
    if (
      replaceId !== undefined
        ? existing?.id !== replaceId
        : existing && existing.provider !== provider
    )
      throw new PairingConflict(
        existing?.provider ?? provider,
        conflictMessages.providerConnected(existing?.provider ?? provider),
      );
    const code = newPairingCode();
    const expiresAt = this.after(PAIRING_CODE_TTL_SECONDS);
    await this.prisma.$transaction([
      this.prisma.pairingCode.deleteMany({ where: { userId, consumedAt: null } }),
      this.prisma.pairingCode.create({
        data: { userId, provider, replaceId: replaceId ?? null, codeHash: sha256(code), expiresAt },
      }),
    ]);
    await this.events.record({
      ownerId: userId,
      kind: 'code_issued',
      provider,
      transport: 'pairing_code',
    });
    return { code, expires_at: expiresAt.toISOString(), connect_url: connectDocUrl() };
  }

  /**
   * Use a code once (FR-011, FR-012). Consuming is a single conditional update, so of two
   * concurrent exchanges only one wins (US3.3). A code whose owner has meanwhile connected another
   * provider is used up and refused (US4.2). The same provider's connection is replaced in the same
   * transaction (US4.1).
   */
  async exchange(rawCode: unknown, clientName: string | undefined): Promise<PairingTokens> {
    const code = normalizePairingCode(rawCode);
    if (!code) throw new CodeInvalid('malformed');
    const now = this.clock.now();
    const row = await this.prisma.pairingCode.findUnique({ where: { codeHash: sha256(code) } });
    if (!row) throw new CodeInvalid('unknown');
    const fail = async (reason: string): Promise<never> => {
      const updated = await this.prisma.pairingCode.update({
        where: { id: row.id },
        data: { failedAttempts: { increment: 1 } },
        select: { failedAttempts: true },
      });
      if (updated.failedAttempts >= PAIRING_CODE_MAX_FAILURES)
        await this.prisma.pairingCode.updateMany({
          where: { id: row.id, consumedAt: null },
          data: { consumedAt: now },
        });
      await this.events.record({
        ownerId: row.userId,
        kind: 'code_exchange_failed',
        provider: row.provider,
        transport: 'pairing_code',
        reason,
        ...(clientName ? { clientName } : {}),
      });
      throw new CodeInvalid(reason);
    };
    if (row.consumedAt) return fail('consumed');
    if (row.expiresAt <= now) return fail('expired');
    if (row.failedAttempts >= PAIRING_CODE_MAX_FAILURES) return fail('locked');

    const consumed = await this.prisma.pairingCode.updateMany({
      where: { id: row.id, consumedAt: null, expiresAt: { gt: now } },
      data: { consumedAt: now },
    });
    if (consumed.count !== 1) return fail('consumed');

    const tokens = this.newTokens();
    let replaced = false;
    try {
      await this.prisma.$transaction(async (tx) => {
        const existing = await tx.agentGrant.findUnique({
          where: { userId: row.userId },
          select: { id: true, provider: true },
        });
        if (
          row.replaceId !== null
            ? existing?.id !== row.replaceId
            : existing && existing.provider !== row.provider
        )
          throw new CodeInvalid('provider_connected');
        if (existing) {
          await tx.agentGrant.delete({ where: { id: existing.id } });
          replaced = true;
        }
        await tx.agentGrant.create({
          data: {
            userId: row.userId,
            clientId: null,
            provider: row.provider,
            transport: 'pairing_code',
            providerVerified: false,
            externalAccountId: null,
            scopes: [...SUPPORTED_SCOPES],
            lastUsedAt: null,
            pairingRefreshExpiresAt: tokens.refreshExpires,
            tokens: { createMany: { data: tokens.rows } },
          },
        });
      });
    } catch (error) {
      if (error instanceof CodeInvalid || isUniqueViolation(error))
        return fail(error instanceof CodeInvalid ? error.reason : 'conflict');
      throw error;
    }
    await this.gate.emitChanged(row.userId);
    if (replaced)
      await this.events.record({
        ownerId: row.userId,
        kind: 'replaced',
        provider: row.provider,
        transport: 'pairing_code',
      });
    await this.events.record({
      ownerId: row.userId,
      kind: 'code_exchanged',
      provider: row.provider,
      transport: 'pairing_code',
      ...(clientName ? { clientName } : {}),
    });
    return tokens.body;
  }

  /** Issue a pending pair, or confirm the pending pair first if it supplied the refresh token. */
  async refresh(rawToken: unknown, signals?: SourceSignals): Promise<PairingTokens> {
    if (typeof rawToken !== 'string' || rawToken.length === 0 || rawToken.length > 256)
      throw new RefreshInvalid('malformed');
    const candidate = await this.prisma.oAuthToken.findUnique({
      where: {
        tokenHash: sha256(rawToken),
        kind: 'refresh',
        grant: { transport: { in: ['pairing_code', 'connection_link'] } },
      },
      select: { id: true, grantId: true, grant: { select: { userId: true } } },
    });
    if (!candidate) throw new RefreshInvalid('unknown');
    const { id, grantId } = candidate;
    const ownerId = candidate.grant.userId;
    if (signals) {
      const link = await this.prisma.connectionLink.findFirst({
        where: { grantId },
        select: { id: true, userId: true },
      });
      if (link) {
        const verdict = this.anomaly.observe({
          linkId: link.id,
          role: 'assistant',
          signals,
          credential: true,
        });
        if (verdict.blocked) {
          await this.anomaly.enforce({
            linkId: link.id,
            ownerId: link.userId,
            reason: verdict.reason ?? 'anomaly',
            signals,
          });
          throw new RefreshInvalid('anomaly');
        }
      }
    }
    const result = await this.prisma.$transaction(
      async (tx) => {
        if (!(await lockAgentGrant(tx, grantId))) return new RefreshInvalid('unknown');
        const row = await tx.oAuthToken.findUnique({ where: { id }, include: { grant: true } });
        if (!row || row.pairingState === 'superseded') return new RefreshInvalid('unknown');
        const now = this.clock.now();
        const deadline = row.grant.pairingRefreshExpiresAt;
        if (!deadline || deadline <= now) return new RefreshInvalid('expired');

        const event = {
          ownerId: row.grant.userId,
          provider: row.grant.provider,
          transport: row.grant.transport,
        };
        if (row.revokedAt) {
          await tx.agentGrant.delete({ where: { id: grantId } });
          await this.events.record({ ...event, kind: 'refresh_reuse_detected' }, tx);
          return new RefreshInvalid('reused');
        }
        if (row.expiresAt <= now) return new RefreshInvalid('expired');
        if (row.pairingState === 'pending') {
          await confirmPairingRotation(tx, grantId, now);
        } else {
          await tx.oAuthToken.updateMany({
            where: { grantId, pairingState: 'pending' },
            data: { pairingState: 'superseded' },
          });
        }

        const tokens = this.newTokens(now);
        await tx.oAuthToken.update({ where: { id }, data: { expiresAt: tokens.refreshExpires } });
        await tx.agentGrant.update({
          where: { id: grantId },
          data: { pairingRefreshExpiresAt: tokens.refreshExpires },
        });
        await tx.oAuthToken.createMany({
          data: tokens.rows.map((token) => ({ ...token, grantId, pairingState: 'pending' })),
        });
        await this.events.record({ ...event, kind: 'token_refreshed' }, tx);
        return tokens.body;
      },
      { isolationLevel: 'ReadCommitted' },
    );
    // Throw after committing so confirmed reuse keeps the disconnection and its audit entry.
    if (result instanceof RefreshInvalid) {
      await this.gate.emitChanged(ownerId);
      throw result;
    }
    await this.gate.emitChanged(ownerId);
    return result;
  }

  /** Why an access token was refused: `token_expired` for an expired one we issued (US5.1). */
  async accessFailure(token: string): Promise<'token_expired' | 'invalid_token'> {
    if (!token || token.length > 256) return 'invalid_token';
    const row = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: sha256(token) },
      select: { kind: true, expiresAt: true, revokedAt: true, pairingState: true },
    });
    return row?.kind === 'access' &&
      !row.revokedAt &&
      row.pairingState !== 'superseded' &&
      row.expiresAt <= this.clock.now()
      ? 'token_expired'
      : 'invalid_token';
  }

  /** Retain retired refresh hashes until their connection expires, so old reuse is detectable. */
  async purgeExpired(): Promise<void> {
    const now = this.clock.now();
    const cutoff = new Date(now.getTime() - PAIRING_CODE_RETENTION_SECONDS * 1000);
    await this.prisma.pairingCode.deleteMany({
      where: { OR: [{ consumedAt: { lt: cutoff } }, { expiresAt: { lt: cutoff } }] },
    });
    // Spec 046: natural expiry keeps grants, tokens and room bindings so the canonical
    // evaluation can report expired and a reconnect/refresh can recover explicit room consent.
  }

  private newTokens(now = this.clock.now()) {
    const access = randomSecret();
    const refresh = randomSecret();
    const familyId = randomSecret(12);
    const accessExpires = new Date(now.getTime() + PAIRING_ACCESS_TTL_SECONDS * 1000);
    const refreshExpires = new Date(now.getTime() + PAIRING_REFRESH_TTL_SECONDS * 1000);
    const resource = mcpResource();
    return {
      refreshExpires,
      rows: [
        {
          tokenHash: sha256(access),
          kind: 'access' as const,
          familyId,
          resource,
          expiresAt: accessExpires,
        },
        {
          tokenHash: sha256(refresh),
          kind: 'refresh' as const,
          familyId,
          resource,
          expiresAt: refreshExpires,
        },
      ],
      body: {
        access_token: access,
        token_type: 'Bearer' as const,
        expires_in: PAIRING_ACCESS_TTL_SECONDS,
        expires_at: accessExpires.toISOString(),
        refresh_token: refresh,
        mcp_url: mcpResource(),
        api_base_url: agentApiBaseUrl(),
      },
    };
  }

  private after(seconds: number): Date {
    return new Date(this.clock.now().getTime() + seconds * 1000);
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'P2002';
}
