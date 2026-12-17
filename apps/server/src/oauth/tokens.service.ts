import { withKoreanParticle } from '@dadeul/room-protocol';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomSecret, sha256, verifyPkce } from '../auth/crypto.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma } from '../generated/prisma/client.js';
import { confirmPairingRotation, lockPairingGrant } from '../pairing/rotation.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CimdFetcher } from './cimd-fetcher.js';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  CODE_TTL_SECONDS,
  publicBaseUrl,
  REFRESH_TOKEN_TTL_SECONDS,
} from './oauth.config.js';
import { providerDisplayName } from './providers.js';
import type { Scope } from './scopes.js';
import { AssertionFailure, type AssertionInput, verifyAssertion } from './verify-assertion.js';

/**
 * Approval refused by the connection policy (spec 022 FR-001, FR-003). `message` is shown to the
 * user and names only the provider's display name (FR-011).
 */
export class ConnectionConflict extends Error {
  constructor(
    readonly reason: 'provider_connected' | 'external_account_connected',
    readonly message: string,
  ) {
    super(message);
    this.name = 'ConnectionConflict';
  }
}

export const conflictMessages = {
  providerConnected: (provider: string) =>
    `이미 ${withKoreanParticle(providerDisplayName(provider), '이/가')} 연결되어 있습니다. 연결 목록에서 해제한 뒤 연결하세요`,
  externalAccountConnected:
    '이 외부 계정은 이미 다른 다들 계정에 연결되어 있습니다. 그 계정에서 먼저 해제하세요',
};

/** `last_used_at` is written at most once a minute per connection (spec 022 US4.4). */
const LAST_USED_GRANULARITY_MS = 60 * 1000;

/** RFC 6749 §5.2 / RFC 8707 token endpoint error. */
export class TokenError extends Error {
  constructor(
    readonly error: 'invalid_client' | 'invalid_grant' | 'invalid_target' | 'invalid_request',
    readonly detail?:
      | 'unknown_code'
      | 'code_reused'
      | 'expired_code'
      | 'client_mismatch'
      | 'redirect_mismatch'
      | 'pkce_failed',
  ) {
    super(error);
    this.name = 'TokenError';
  }
}

export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

/** A valid access token's owner and permissions. */
export interface AgentPrincipal {
  userId: string;
  grantId: string;
  /** The OAuthClient row id. Null for a connection made with a one-time code (spec 023). */
  clientRowId: string | null;
  /** Lowercase provider id of the connection (spec 022). */
  provider: string;
  /** False when the provider is only what the owner picked (spec 023 FR-016). */
  providerVerified: boolean;
  scopes: Scope[];
  resource: string;
}

/**
 * Connections (grants), authorization codes and tokens (FR-004, FR-005). Every secret is random
 * and only its SHA-256 hash is stored.
 */
@Injectable()
export class TokensService {
  constructor(
    @Inject(CimdFetcher) private readonly cimd: CimdFetcher,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private readonly logger = new Logger('AgentConnections');

  /**
   * The owner approved the client: issue a one-time code on a new connection. An account has one
   * connection whatever the provider (spec 022 FR-001): an earlier connection of the same provider
   * is replaced in the same transaction, its codes and tokens refused at once; one of another
   * provider makes this approval fail. `externalAccountId` is only for values the server verified
   * with the provider (FR-003). Concurrent approvals for one account end with a single connection
   * thanks to the unique `user_id` (US1.4).
   */
  async approve(input: {
    userId: string;
    replaceId?: string | undefined;
    clientRowId: string;
    provider: string;
    externalAccountId?: string;
    scopes: Scope[];
    codeChallenge: string;
    redirectUri: string;
    resource: string;
  }): Promise<string> {
    const code = randomSecret();
    for (let attempt = 0; ; attempt++) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const existing = await tx.agentGrant.findUnique({
            where: { userId: input.userId },
            select: { id: true, provider: true },
          });
          if (
            input.replaceId !== undefined
              ? existing?.id !== input.replaceId
              : existing && existing.provider !== input.provider
          )
            throw new ConnectionConflict(
              'provider_connected',
              '현재 연결을 확인하고 다시 시도해 주세요.',
            );
          if (input.externalAccountId !== undefined) {
            const taken = await tx.agentGrant.findFirst({
              where: {
                provider: input.provider,
                externalAccountId: input.externalAccountId,
                userId: { not: input.userId },
              },
              select: { id: true },
            });
            if (taken)
              throw new ConnectionConflict(
                'external_account_connected',
                conflictMessages.externalAccountConnected,
              );
          }
          if (existing) await tx.agentGrant.delete({ where: { id: existing.id } });
          // 013 FR-003a: a connected client is kept long after its connections end.
          await tx.oAuthClient.update({
            where: { id: input.clientRowId },
            data: { lastUsedAt: this.clock.now() },
          });
          await tx.agentGrant.create({
            data: {
              userId: input.userId,
              clientId: input.clientRowId,
              provider: input.provider,
              transport: 'mcp_oauth',
              externalAccountId: input.externalAccountId ?? null,
              scopes: input.scopes,
              codes: {
                create: {
                  codeHash: sha256(code),
                  codeChallenge: input.codeChallenge,
                  redirectUri: input.redirectUri,
                  resource: input.resource,
                  expiresAt: this.after(CODE_TTL_SECONDS),
                },
              },
            },
          });
        });
        this.logger.log(
          JSON.stringify({ event: 'agent_connection.approved', provider: input.provider }),
        );
        return code;
      } catch (error) {
        // Lost a race on the unique user_id or external account: decide again on fresh data.
        if (attempt < 2 && isUniqueViolation(error)) continue;
        if (isUniqueViolation(error))
          throw new ConnectionConflict(
            'external_account_connected',
            conflictMessages.externalAccountConnected,
          );
        throw error;
      }
    }
  }

  /** The account's connection, if any, for the consent screen's replacement notice. */
  async currentFor(userId: string): Promise<{ provider: string; id: string } | null> {
    return this.prisma.agentGrant.findUnique({
      where: { userId },
      select: { id: true, provider: true },
    });
  }

  /** `grant_type=authorization_code`. A reused code also deletes the connection it created. */
  async exchangeCode(
    input: AssertionInput & {
      code: string;
      codeVerifier: string;
      redirectUri: string;
      resource: string;
      clientId: string | undefined;
    },
  ): Promise<TokenResponse> {
    const row = await this.prisma.oAuthCode.findUnique({
      where: { codeHash: sha256(input.code) },
      include: { grant: { include: { client: true } } },
    });
    if (!row) throw new TokenError('invalid_grant', 'unknown_code');
    await this.authenticate(row.grant.client, input);
    if (row.consumedAt) {
      await this.prisma.agentGrant.deleteMany({ where: { id: row.grantId } });
      throw new TokenError('invalid_grant', 'code_reused');
    }
    if (row.expiresAt <= this.clock.now()) throw new TokenError('invalid_grant', 'expired_code');
    if (input.clientId !== undefined && row.grant.client?.clientId !== input.clientId)
      throw new TokenError('invalid_grant', 'client_mismatch');
    if (row.redirectUri !== input.redirectUri)
      throw new TokenError('invalid_grant', 'redirect_mismatch');
    if (!verifyPkce(input.codeVerifier, row.codeChallenge))
      throw new TokenError('invalid_grant', 'pkce_failed');
    if (row.resource !== input.resource) throw new TokenError('invalid_target');

    const consumed = await this.prisma.oAuthCode.updateMany({
      where: { id: row.id, consumedAt: null },
      data: { consumedAt: this.clock.now() },
    });
    if (consumed.count !== 1) throw new TokenError('invalid_grant');
    return this.issue(row.grantId, row.grant.scopes as Scope[], row.resource, randomSecret(12));
  }

  /**
   * `grant_type=refresh_token`. Rotates the token; presenting an already-rotated token is treated
   * as theft and deletes the whole connection (US3.3).
   */
  async refresh(
    input: AssertionInput & {
      refreshToken: string;
      resource: string | undefined;
      clientId: string | undefined;
    },
  ): Promise<TokenResponse> {
    const row = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: sha256(input.refreshToken) },
      include: { grant: { include: { client: true } } },
    });
    // Connections made with a one-time code refresh at /pair/refresh (spec 023 FR-013).
    if (row?.kind !== 'refresh' || row.grant.transport !== 'mcp_oauth')
      throw new TokenError('invalid_grant');
    await this.authenticate(row.grant.client, input);
    if (row.revokedAt) {
      await this.prisma.agentGrant.deleteMany({ where: { id: row.grantId } });
      throw new TokenError('invalid_grant');
    }
    if (
      row.expiresAt <= this.clock.now() ||
      (input.clientId !== undefined && input.clientId !== row.grant.client?.clientId)
    )
      throw new TokenError('invalid_grant');
    if (input.resource !== undefined && input.resource !== row.resource)
      throw new TokenError('invalid_target');

    const rotated = await this.prisma.oAuthToken.updateMany({
      where: { id: row.id, revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
    if (rotated.count !== 1) {
      await this.prisma.agentGrant.deleteMany({ where: { id: row.grantId } });
      throw new TokenError('invalid_grant');
    }
    return this.issue(row.grantId, row.grant.scopes as Scope[], row.resource, row.familyId);
  }

  /** RFC 7009: revoke a connection. Code connections accept only a currently usable token. */
  async revoke(
    token: string,
    clientId: string | undefined,
    input: AssertionInput = {},
  ): Promise<void> {
    const row = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { grant: { include: { client: true } } },
    });
    if (!row) return;
    try {
      await this.authenticate(row.grant.client, input);
    } catch (error) {
      if (error instanceof TokenError) return;
      throw error;
    }
    if (clientId !== undefined && clientId !== row.grant.client?.clientId) return;
    if (row.grant.transport === 'pairing_code') {
      await this.prisma.$transaction(
        async (tx) => {
          if (!(await lockPairingGrant(tx, row.grantId))) return;
          const current = await tx.oAuthToken.findUnique({ where: { id: row.id } });
          if (
            !current ||
            current.revokedAt ||
            current.pairingState === 'superseded' ||
            current.expiresAt <= this.clock.now()
          )
            return;
          await tx.agentGrant.delete({ where: { id: row.grantId } });
        },
        { isolationLevel: 'ReadCommitted' },
      );
      return;
    }
    await this.prisma.agentGrant.deleteMany({ where: { id: row.grantId } });
  }

  /** Resolve a bearer access token, or null if unknown, expired, revoked or not an access token. */
  async verifyAccess(token: string, resource: string): Promise<AgentPrincipal | null> {
    if (!token || token.length > 256) return null;
    const row = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { grant: true },
    });
    if (row?.kind !== 'access' || row.resource !== resource) return null;
    if (row.grant.transport !== 'pairing_code') return this.acceptAccess(this.prisma, row);

    return this.prisma.$transaction(
      async (tx) => {
        if (!(await lockPairingGrant(tx, row.grantId))) return null;
        const current = await tx.oAuthToken.findUnique({
          where: { id: row.id },
          include: { grant: true },
        });
        return current ? this.acceptAccess(tx, current) : null;
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  private async acceptAccess(
    db: Prisma.TransactionClient,
    row: Prisma.OAuthTokenGetPayload<{ include: { grant: true } }>,
  ): Promise<AgentPrincipal | null> {
    const now = this.clock.now();
    if (row.revokedAt || row.expiresAt <= now || row.pairingState === 'superseded') return null;
    if (row.pairingState === 'pending') await confirmPairingRotation(db, row.grantId, now);
    // Spec 022 US4.4: record use, written at most once a minute.
    const lastUsed = row.grant.lastUsedAt;
    if (!lastUsed || now.getTime() - lastUsed.getTime() >= LAST_USED_GRANULARITY_MS)
      await db.agentGrant.updateMany({
        where: { id: row.grantId },
        data: { lastUsedAt: now },
      });
    return {
      userId: row.grant.userId,
      grantId: row.grantId,
      clientRowId: row.grant.clientId,
      provider: row.grant.provider,
      providerVerified: row.grant.providerVerified,
      scopes: row.grant.scopes as Scope[],
      resource: row.resource,
    };
  }

  /** The owner's connections, for the management screen. */
  listForUser(userId: string) {
    // Connections whose code was never exchanged have no tokens and are not shown.
    return this.prisma.agentGrant.findMany({
      where: { userId, tokens: { some: {} } },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Owner disconnects: deletes the connection and every token. Returns false if not theirs. */
  async disconnect(userId: string, grantId: string): Promise<boolean> {
    const deleted = await this.prisma.agentGrant.deleteMany({ where: { id: grantId, userId } });
    return deleted.count === 1;
  }

  /** Delete expired codes and tokens. */
  private async authenticate(
    client: { clientId: string; jwksUri: string | null } | null,
    input: AssertionInput,
  ) {
    const jwksUri = client?.jwksUri;
    if (!jwksUri) {
      if (input.assertion !== undefined || input.assertionType !== undefined)
        throw new TokenError('invalid_client');
      return;
    }
    try {
      const claims = await verifyAssertion(
        input,
        client.clientId,
        publicBaseUrl(),
        this.clock.now(),
        () => this.cimd.fetchJson(jwksUri),
      );
      const result = await this.prisma.oAuthAssertion.createMany({
        data: {
          id: sha256(JSON.stringify([client.clientId, claims.jti])),
          expiresAt: new Date(claims.exp * 1000),
        },
        skipDuplicates: true,
      });
      if (!result.count) throw new AssertionFailure('jti_reuse');
    } catch (error) {
      this.logger.warn(
        'client_assertion_rejected reason=' +
          (error instanceof AssertionFailure
            ? error.message
            : 'invalid_assertion_or_internal_error'),
      );
      throw new TokenError('invalid_client');
    }
  }

  async purgeExpired(): Promise<void> {
    await this.prisma.oAuthAssertion.deleteMany({
      where: { expiresAt: { lte: this.clock.now() } },
    });
    const now = this.clock.now();
    await this.prisma.oAuthCode.deleteMany({ where: { expiresAt: { lte: now } } });
    await this.prisma.oAuthToken.deleteMany({
      where: { expiresAt: { lte: now }, grant: { transport: 'mcp_oauth' } },
    });
    // Approvals whose code expired unused, and connections whose tokens all expired.
    await this.prisma.agentGrant.deleteMany({
      where: { transport: 'mcp_oauth', codes: { none: {} }, tokens: { none: {} } },
    });
  }

  private async issue(
    grantId: string,
    scopes: Scope[],
    resource: string,
    familyId: string,
  ): Promise<TokenResponse> {
    const access = randomSecret();
    const refresh = randomSecret();
    await this.prisma.oAuthClient.updateMany({
      where: { grants: { some: { id: grantId } } },
      data: { lastUsedAt: this.clock.now() },
    });
    await this.prisma.oAuthToken.createMany({
      data: [
        {
          tokenHash: sha256(access),
          grantId,
          kind: 'access',
          familyId,
          resource,
          expiresAt: this.after(ACCESS_TOKEN_TTL_SECONDS),
        },
        {
          tokenHash: sha256(refresh),
          grantId,
          kind: 'refresh',
          familyId,
          resource,
          expiresAt: this.after(REFRESH_TOKEN_TTL_SECONDS),
        },
      ],
    });
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refresh,
      scope: scopes.join(' '),
    };
  }

  private after(seconds: number): Date {
    return new Date(this.clock.now().getTime() + seconds * 1000);
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'P2002';
}
