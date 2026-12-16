import { Inject, Injectable } from '@nestjs/common';
import { ConnectionEventsService } from '../audit/connection-events.service.js';
import { randomSecret, sha256 } from '../auth/crypto.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { mcpResource } from '../oauth/oauth.config.js';
import { SUPPORTED_SCOPES } from '../oauth/scopes.js';
import { conflictMessages } from '../oauth/tokens.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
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
  ) {}

  /**
   * A new code for the owner's chosen provider. Any earlier unused code of the owner stops working
   * (US3.5). Refused when another provider is connected (US4.2).
   */
  async issue(
    userId: string,
    provider: PairingProvider,
  ): Promise<{ code: string; expires_at: string; connect_url: string }> {
    const existing = await this.prisma.agentGrant.findUnique({
      where: { userId },
      select: { provider: true },
    });
    if (existing && existing.provider !== provider)
      throw new PairingConflict(
        existing.provider,
        conflictMessages.providerConnected(existing.provider),
      );
    const code = newPairingCode();
    const expiresAt = this.after(PAIRING_CODE_TTL_SECONDS);
    await this.prisma.$transaction([
      this.prisma.pairingCode.deleteMany({ where: { userId, consumedAt: null } }),
      this.prisma.pairingCode.create({
        data: { userId, provider, codeHash: sha256(code), expiresAt },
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
        if (existing && existing.provider !== row.provider)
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
            tokens: { createMany: { data: tokens.rows } },
          },
        });
      });
    } catch (error) {
      if (error instanceof CodeInvalid || isUniqueViolation(error))
        return fail(error instanceof CodeInvalid ? error.reason : 'conflict');
      throw error;
    }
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

  /**
   * Rotate a refresh token (FR-013, US5.2). A token that was already rotated means it leaked:
   * the whole connection is deleted (US5.3).
   */
  async refresh(rawToken: unknown): Promise<PairingTokens> {
    if (typeof rawToken !== 'string' || rawToken.length === 0 || rawToken.length > 256)
      throw new RefreshInvalid('malformed');
    const row = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: sha256(rawToken) },
      include: { grant: { select: { userId: true, provider: true, transport: true } } },
    });
    if (row?.kind !== 'refresh' || row.grant.transport !== 'pairing_code')
      throw new RefreshInvalid('unknown');
    const reuse = async (): Promise<never> => {
      await this.prisma.agentGrant.deleteMany({ where: { id: row.grantId } });
      await this.events.record({
        ownerId: row.grant.userId,
        kind: 'refresh_reuse_detected',
        provider: row.grant.provider,
        transport: 'pairing_code',
      });
      throw new RefreshInvalid('reused');
    };
    if (row.revokedAt) return reuse();
    if (row.expiresAt <= this.clock.now()) throw new RefreshInvalid('expired');
    const rotated = await this.prisma.oAuthToken.updateMany({
      where: { id: row.id, revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
    if (rotated.count !== 1) return reuse();
    const tokens = this.newTokens(row.familyId);
    await this.prisma.oAuthToken.createMany({
      data: tokens.rows.map((t) => ({ ...t, grantId: row.grantId })),
    });
    await this.events.record({
      ownerId: row.grant.userId,
      kind: 'token_refreshed',
      provider: row.grant.provider,
      transport: 'pairing_code',
    });
    return tokens.body;
  }

  /** Why an access token was refused: `token_expired` for an expired one we issued (US5.1). */
  async accessFailure(token: string): Promise<'token_expired' | 'invalid_token'> {
    if (!token || token.length > 256) return 'invalid_token';
    const row = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: sha256(token) },
      select: { kind: true, expiresAt: true, revokedAt: true },
    });
    return row?.kind === 'access' && !row.revokedAt && row.expiresAt <= this.clock.now()
      ? 'token_expired'
      : 'invalid_token';
  }

  /** Delete codes used or expired over a day ago (key entities). */
  async purgeExpired(): Promise<void> {
    const cutoff = new Date(this.clock.now().getTime() - PAIRING_CODE_RETENTION_SECONDS * 1000);
    await this.prisma.pairingCode.deleteMany({
      where: { OR: [{ consumedAt: { lt: cutoff } }, { expiresAt: { lt: cutoff } }] },
    });
  }

  private newTokens(familyId = randomSecret(12)) {
    const access = randomSecret();
    const refresh = randomSecret();
    const accessExpires = this.after(PAIRING_ACCESS_TTL_SECONDS);
    const resource = mcpResource();
    return {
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
          expiresAt: this.after(PAIRING_REFRESH_TTL_SECONDS),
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
