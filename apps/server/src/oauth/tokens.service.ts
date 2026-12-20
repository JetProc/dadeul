import { withKoreanParticle } from '@dadeul/room-protocol';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomSecret, sha256, verifyPkce } from '../auth/crypto.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { OAuthClient, PendingOAuthCode, Prisma } from '../generated/prisma/client.js';
import { RateLimiter } from '../mcp/rate-limiter.js';
import { ConnectionLinkService } from '../pairing/link.service.js';
import { confirmPairingRotation, lockAgentGrant } from '../pairing/rotation.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CimdFetcher } from './cimd-fetcher.js';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  CIMD_FETCHES_PER_HOST_PER_MINUTE,
  CIMD_FETCHES_PER_MINUTE,
  CODE_TTL_SECONDS,
  mcpResource,
  OAuthRateLimit,
  poppyCompanyOrigin,
  publicBaseUrl,
  REFRESH_TOKEN_TTL_SECONDS,
} from './oauth.config.js';
import { isChatGptDirectoryCallback, providerDisplayName } from './providers.js';
import { isPoppyRedirectUri } from './redirect-uris.js';
import { parsePoppyScopes, type Scope } from './scopes.js';
import {
  AssertionFailure,
  type AssertionInput,
  poppyAssertionClientId,
  verifyAssertion,
} from './verify-assertion.js';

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
const REPLACEMENT_CONFLICT_MESSAGE = '현재 연결을 확인하고 다시 시도해 주세요.';

/** RFC 6749 §5.2 / RFC 8707 token endpoint error. */
export class TokenError extends Error {
  constructor(
    readonly error:
      | 'invalid_client'
      | 'invalid_grant'
      | 'invalid_target'
      | 'invalid_request'
      | 'invalid_scope',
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
  /** Room the connection is bound to (spec 035); null/absent for legacy non-link connections. */
  roomId?: string | null;
  tier?: 'full' | 'read_only';
}

/** A valid MCP token whose OAuth client does not match the verified Session. */
export class AccessSessionMismatch extends Error {}

type SignedCode = PendingOAuthCode & { client: OAuthClient };
type CodeExchange = AssertionInput & {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  resource: string | undefined;
  clientId: string | undefined;
};

/**
 * Connections (grants), authorization codes and tokens (FR-004, FR-005). Every secret is random
 * and only its SHA-256 hash is stored.
 */
@Injectable()
export class TokensService {
  private readonly revokePerHost: RateLimiter;
  private readonly revokeTotal: RateLimiter;

  constructor(
    @Inject(CimdFetcher) private readonly cimd: CimdFetcher,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ConnectionLinkService) private readonly links?: ConnectionLinkService,
    @Inject(PersonalAiGateService) private readonly gate?: PersonalAiGateService,
  ) {
    const now = () => this.clock.now().getTime();
    this.revokePerHost = new RateLimiter(CIMD_FETCHES_PER_HOST_PER_MINUTE, now);
    this.revokeTotal = new RateLimiter(CIMD_FETCHES_PER_MINUTE, now);
  }

  private readonly logger = new Logger('AgentConnections');

  /**
   * The owner approved the client: issue a one-time code on a new connection. An account has one
   * connection whatever the provider (spec 022 FR-001): an earlier connection of the same provider
   * is replaced in the same transaction, its codes and tokens refused at once. A change of
   * provider requires the confirmed grant id. `externalAccountId` is only for values the server verified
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
          await tx.$queryRaw`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`;
          const existing = await tx.agentGrant.findUnique({
            where: { userId: input.userId },
            select: { id: true, provider: true },
          });
          if (!replacementAllowed(existing, input.provider, input.replaceId))
            throw new ConnectionConflict('provider_connected', REPLACEMENT_CONFLICT_MESSAGE);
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
        await this.links?.cancelForUser(input.userId, 'connected', false);
        await this.gate?.emitChanged(input.userId);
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

  /** Keep the existing connection until the approved client successfully exchanges its code. */
  async approveSigned(input: {
    userId: string;
    replaceId?: string | undefined;
    clientRowId: string;
    provider: string;
    scopes: Scope[];
    strictScope: boolean;
    poppyRequired: boolean;
    codeChallenge: string;
    redirectUri: string;
    resources: string[];
  }): Promise<string> {
    const existing = await this.currentFor(input.userId);
    if (!replacementAllowed(existing, input.provider, input.replaceId))
      throw new ConnectionConflict('provider_connected', REPLACEMENT_CONFLICT_MESSAGE);
    const code = randomSecret();
    const { clientRowId, replaceId, ...approval } = input;
    await this.prisma.pendingOAuthCode.create({
      data: {
        ...approval,
        clientId: clientRowId,
        replaceId: replaceId ?? null,
        codeHash: sha256(code),
        expiresAt: this.after(CODE_TTL_SECONDS),
      },
    });
    return code;
  }

  /** The account's connection, if any, for the consent screen's replacement notice. */
  async currentFor(userId: string): Promise<{ provider: string; id: string } | null> {
    return this.prisma.agentGrant.findUnique({
      where: { userId },
      select: { id: true, provider: true },
    });
  }

  /** `grant_type=authorization_code`. A reused code also deletes the connection it created. */
  async exchangeCode(input: CodeExchange): Promise<TokenResponse> {
    const codeHash = sha256(input.code);
    const pending = await this.prisma.pendingOAuthCode.findUnique({
      where: { codeHash },
      include: { client: true },
    });
    if (pending) return this.exchangeSignedCode(pending, input);
    const row = await this.prisma.oAuthCode.findUnique({
      where: { codeHash },
      include: { grant: { include: { client: true } } },
    });
    if (!row) {
      if (!input.resource && !input.assertion) throw new TokenError('invalid_request');
      throw new TokenError('invalid_grant', 'unknown_code');
    }
    const client = row.grant.client;
    const defaultTarget =
      input.resource === undefined &&
      !row.grant.poppy &&
      client &&
      input.clientId === client.clientId &&
      row.resource === mcpResource() &&
      isChatGptDirectoryCallback(client, row.redirectUri);
    const resource = defaultTarget ? row.resource : input.resource;
    if (!row.grant.poppy && !resource) throw new TokenError('invalid_request');
    await this.authenticate(row.grant.client, input, row.grant.poppy ? 'poppy' : 'legacy');
    if (row.consumedAt) {
      await this.prisma.agentGrant.deleteMany({ where: { id: row.grantId } });
      await this.gate?.emitChanged(row.grant.userId);
      throw new TokenError('invalid_grant', 'code_reused');
    }
    if (row.expiresAt <= this.clock.now()) throw new TokenError('invalid_grant', 'expired_code');
    if (input.clientId !== undefined && row.grant.client?.clientId !== input.clientId)
      throw new TokenError('invalid_grant', 'client_mismatch');
    if (row.redirectUri !== input.redirectUri)
      throw new TokenError('invalid_grant', 'redirect_mismatch');
    if (!verifyPkce(input.codeVerifier, row.codeChallenge))
      throw new TokenError('invalid_grant', 'pkce_failed');
    if (row.resource !== resource) throw new TokenError('invalid_target');

    const consumed = await this.prisma.oAuthCode.updateMany({
      where: { id: row.id, consumedAt: null },
      data: { consumedAt: this.clock.now() },
    });
    if (consumed.count !== 1) throw new TokenError('invalid_grant');
    const tokens = await this.issue(
      this.prisma,
      row.grantId,
      row.grant.scopes,
      row.resource,
      randomSecret(12),
    );
    await this.gate?.emitChanged(row.grant.userId);
    return tokens;
  }

  private async exchangeSignedCode(row: SignedCode, input: CodeExchange): Promise<TokenResponse> {
    if (input.clientId !== undefined && input.clientId !== row.client.clientId)
      throw new TokenError('invalid_grant', 'client_mismatch');
    const poppy = await this.authenticate(
      row.client,
      input,
      row.poppyRequired ? 'poppy' : 'either',
    );
    if (!row.client.jwksUri) throw new TokenError('invalid_client');
    if (row.expiresAt <= this.clock.now()) throw new TokenError('invalid_grant', 'expired_code');
    if (row.redirectUri !== input.redirectUri)
      throw new TokenError('invalid_grant', 'redirect_mismatch');
    if (
      (poppy && !/^[A-Za-z0-9._~-]{43,128}$/.test(input.codeVerifier)) ||
      !verifyPkce(input.codeVerifier, row.codeChallenge)
    )
      throw new TokenError('invalid_grant', 'pkce_failed');
    if (poppy && !row.strictScope) throw new TokenError('invalid_scope');
    if (poppy && !isPoppyRedirectUri(row.redirectUri, row.client.clientId))
      throw new TokenError('invalid_grant', 'redirect_mismatch');
    if (!poppy && !input.resource) throw new TokenError('invalid_request');
    const resource = poppy ? this.poppyResource(input.resource, row.resources) : mcpResource();
    if (!poppy && input.resource !== resource) throw new TokenError('invalid_target');

    const tokens = await this.prisma
      .$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${row.userId} FOR UPDATE`;
        const now = this.clock.now();
        const consumed = await tx.pendingOAuthCode.deleteMany({
          where: { codeHash: row.codeHash, expiresAt: { gt: now } },
        });
        if (!consumed.count) throw new TokenError('invalid_grant');

        const existing = await tx.agentGrant.findUnique({ where: { userId: row.userId } });
        if (!replacementAllowed(existing, row.provider, row.replaceId))
          throw new TokenError('invalid_grant');
        if (existing) {
          const removed = await tx.agentGrant.deleteMany({ where: { id: existing.id } });
          if (!removed.count) throw new TokenError('invalid_grant');
        }
        const grant = await tx.agentGrant.create({
          data: {
            userId: row.userId,
            clientId: row.clientId,
            provider: row.provider,
            scopes: row.scopes,
            poppy,
            poppyResources: poppy ? row.resources : [],
            codes: {
              create: {
                codeHash: row.codeHash,
                codeChallenge: row.codeChallenge,
                redirectUri: row.redirectUri,
                resource,
                expiresAt: row.expiresAt,
                consumedAt: now,
              },
            },
          },
        });
        return this.issue(tx, grant.id, row.scopes, resource, randomSecret(12), poppy);
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw new TokenError('invalid_grant');
        throw error;
      });
    await this.gate?.emitChanged(row.userId);
    this.logger.log(JSON.stringify({ event: 'agent_connection.approved', provider: row.provider }));
    return tokens;
  }

  /**
   * `grant_type=refresh_token`. Rotates the token; presenting an already-rotated token is treated
   * as theft and deletes the whole connection (US3.3).
   */
  async refresh(
    input: AssertionInput & {
      refreshToken: string;
      resource: string | undefined;
      scope?: string | undefined;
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
    if (input.clientId !== undefined && input.clientId !== row.grant.client?.clientId)
      throw new TokenError('invalid_grant');
    await this.authenticate(row.grant.client, input, row.grant.poppy ? 'poppy' : 'legacy');
    if (row.revokedAt) {
      await this.prisma.agentGrant.deleteMany({ where: { id: row.grantId } });
      await this.gate?.emitChanged(row.grant.userId);
      throw new TokenError('invalid_grant');
    }
    if (row.expiresAt <= this.clock.now()) throw new TokenError('invalid_grant');
    const poppy = row.grant.poppy;
    if (!poppy && input.resource !== undefined && input.resource !== row.resource)
      throw new TokenError('invalid_target');
    const resource = poppy
      ? this.poppyResource(input.resource, row.grant.poppyResources)
      : row.resource;
    const scopes =
      poppy && input.scope !== undefined ? parsePoppyScopes(input.scope) : row.grant.scopes;
    if (!scopes?.every((scope) => row.grant.scopes.includes(scope)))
      throw new TokenError('invalid_scope');

    const result = await this.prisma.$transaction(async (tx) => {
      if (!(await lockAgentGrant(tx, row.grantId))) return null;
      const rotated = await tx.oAuthToken.updateMany({
        where: { id: row.id, revokedAt: null },
        data: { revokedAt: this.clock.now() },
      });
      if (!rotated.count) return null;
      return this.issue(tx, row.grantId, scopes, resource, row.familyId, poppy);
    });
    if (!result) {
      await this.prisma.agentGrant.deleteMany({ where: { id: row.grantId } });
      await this.gate?.emitChanged(row.grant.userId);
      throw new TokenError('invalid_grant');
    }
    await this.gate?.emitChanged(row.grant.userId);
    return result;
  }

  /** Cancel pending link approvals in the same transaction as a connection revocation. */
  private async cancelPendingLinksIn(
    tx: Prisma.TransactionClient,
    userId: string,
    now: Date,
  ): Promise<void> {
    const links = await tx.connectionLink.findMany({
      where: {
        userId,
        status: { in: ['issued', 'full_pending', 'full_approved', 'read_only_approved'] },
      },
      select: { id: true, status: true, provider: true, roomId: true },
    });
    if (links.length === 0) return;
    const ids = links.map((link) => link.id);
    await tx.connectionLink.updateMany({
      where: { id: { in: ids }, status: { notIn: ['revoked', 'locked'] } },
      data: {
        status: 'revoked',
        revokedAt: now,
        claimKeyHash: null,
        requestCodeNonce: null,
        replyRefHash: null,
        replyExpiresAt: null,
      },
    });
    for (const link of links) {
      await tx.replyPrepare.updateMany({
        where: { linkId: link.id, consumedAt: null, invalidatedAt: null },
        data: { invalidatedAt: now },
      });
      await tx.agentConnectionEvent.create({
        data: {
          ownerId: userId,
          kind: link.status === 'read_only_approved' ? 'read_only_revoked' : 'link_cancelled',
          reason: 'revoked',
          requestId: link.id,
          ...(link.provider ? { provider: link.provider } : {}),
          ...(link.roomId ? { roomId: link.roomId } : {}),
          transport: 'connection_link',
        },
      });
    }
  }

  /** RFC 7009: revoke a connection. Code connections accept only a currently usable token. */
  async revoke(
    token: string,
    clientId: string | undefined,
    input: AssertionInput = {},
  ): Promise<void> {
    const poppyClientId = poppyAssertionClientId(input.assertion);
    if (poppyClientId !== undefined) {
      const client = await this.prisma.oAuthClient.findUnique({
        where: { clientId: clientId ?? poppyClientId },
      });
      if (!client?.poppyMetadata) throw new TokenError('invalid_client');
      const wait =
        this.revokeTotal.take('all') || this.revokePerHost.take(new URL(client.clientId).host);
      if (wait) throw new OAuthRateLimit(wait, 'temporarily_unavailable');
      // Authenticate even for an unknown or already-revoked token (RFC 7009).
      await this.authenticate(client, input, 'poppy');
      const tokenHash = sha256(token);
      const row = await this.prisma.oAuthToken.findUnique({
        where: { tokenHash, grant: { poppy: true, clientId: client.id } },
        select: { grantId: true, revokedAt: true, grant: { select: { userId: true } } },
      });
      let poppyChanged = false;
      if (row && !row.revokedAt)
        await this.prisma.$transaction(async (tx) => {
          if (!(await lockAgentGrant(tx, row.grantId))) return;
          const deleted = await tx.agentGrant.deleteMany({
            where: { id: row.grantId, tokens: { some: { tokenHash, revokedAt: null } } },
          });
          if (deleted.count > 0) {
            await this.cancelPendingLinksIn(tx, row.grant.userId, this.clock.now());
            poppyChanged = true;
          }
        });
      if (poppyChanged && row) await this.gate?.emitChanged(row.grant.userId);
      return;
    }
    const row = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { grant: { include: { client: true } } },
    });
    if (!row || row.grant.poppy) return;
    try {
      await this.authenticate(row.grant.client, input, 'legacy');
    } catch (error) {
      if (error instanceof TokenError) return;
      throw error;
    }
    if (clientId !== undefined && clientId !== row.grant.client?.clientId) return;
    if (row.grant.transport === 'pairing_code' || row.grant.transport === 'connection_link') {
      let changed = false;
      await this.prisma.$transaction(
        async (tx) => {
          if (!(await lockAgentGrant(tx, row.grantId))) return;
          const current = await tx.oAuthToken.findUnique({ where: { id: row.id } });
          if (
            !current ||
            current.revokedAt ||
            current.pairingState === 'superseded' ||
            current.expiresAt <= this.clock.now()
          )
            return;
          await tx.agentGrant.delete({ where: { id: row.grantId } });
          await this.cancelPendingLinksIn(tx, row.grant.userId, this.clock.now());
          changed = true;
        },
        { isolationLevel: 'ReadCommitted' },
      );
      if (changed) await this.gate?.emitChanged(row.grant.userId);
      return;
    }
    let legacyChanged = false;
    await this.prisma.$transaction(async (tx) => {
      const deleted = await tx.agentGrant.deleteMany({ where: { id: row.grantId } });
      if (deleted.count > 0) {
        await this.cancelPendingLinksIn(tx, row.grant.userId, this.clock.now());
        legacyChanged = true;
      }
    });
    if (legacyChanged) await this.gate?.emitChanged(row.grant.userId);
  }

  /** Resolve a bearer access token, or null if unknown, expired, revoked or not an access token. */
  async verifyAccess(
    token: string,
    resource: string,
    options: { channel?: 'mcp' | 'rest'; sessionClientId?: string } = {},
  ): Promise<AgentPrincipal | null> {
    if (!token || token.length > 256) return null;
    const row = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { grant: { include: { client: { select: { clientId: true } } } } },
    });
    if (row?.kind !== 'access' || row.resource !== resource) return null;
    if (row.revokedAt || row.expiresAt <= this.clock.now() || row.pairingState === 'superseded')
      return null;
    if (row.grant.poppy && options.channel === 'rest') return null;
    if (
      (row.grant.poppy && options.sessionClientId === undefined) ||
      (options.sessionClientId !== undefined &&
        row.grant.client?.clientId !== options.sessionClientId)
    )
      throw new AccessSessionMismatch();
    let principal: AgentPrincipal | null;
    if (row.grant.transport !== 'pairing_code' && row.grant.transport !== 'connection_link')
      principal = await this.acceptAccess(this.prisma, row);
    else
      principal = await this.prisma.$transaction(
        async (tx) => {
          if (!(await lockAgentGrant(tx, row.grantId))) return null;
          const current = await tx.oAuthToken.findUnique({
            where: { id: row.id },
            include: { grant: true },
          });
          return current ? this.acceptAccess(tx, current) : null;
        },
        { isolationLevel: 'ReadCommitted' },
      );
    if (
      principal &&
      this.gate &&
      !(await this.gate.isGrantActive(
        this.prisma,
        principal.userId,
        principal.grantId,
        this.clock.now(),
      ))
    )
      return null;
    return principal;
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
    const link = await db.connectionLink.findFirst({
      where: { grantId: row.grantId },
      select: { roomId: true },
    });
    return {
      userId: row.grant.userId,
      grantId: row.grantId,
      clientRowId: row.grant.clientId,
      provider: row.grant.provider,
      providerVerified: row.grant.providerVerified,
      scopes: (row.grant.poppy ? row.scopes : row.grant.scopes) as Scope[],
      resource: row.resource,
      // Display hint only (explicit link target), never used as an AI room permission.
      roomId: link?.roomId ?? null,
      tier: 'full',
    };
  }

  /** The owner's connections, for the management screen. */
  async saveProfile(
    userId: string,
    id: string,
    profile: import('@dadeul/room-protocol').AiProfile,
  ) {
    const result = await this.prisma.agentGrant.updateMany({
      where: {
        id,
        userId,
        tokens: { some: { revokedAt: null, expiresAt: { gt: this.clock.now() } } },
      },
      data: { profile },
    });
    return result.count === 1;
  }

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
    client: OAuthClient | null,
    input: AssertionInput,
    mode: 'legacy' | 'poppy' | 'either',
  ): Promise<boolean> {
    const jwksUri = client?.jwksUri;
    if (!jwksUri) {
      if (mode !== 'legacy' || input.assertion !== undefined || input.assertionType !== undefined)
        throw new TokenError('invalid_client');
      return false;
    }
    try {
      const claims = await verifyAssertion(
        input,
        client.clientId,
        publicBaseUrl(),
        this.clock.now(),
        () => this.cimd.fetchJson(jwksUri),
        {
          poppyRequired: mode === 'poppy',
          registeredAlgorithm: mode === 'legacy' ? 'RS256' : client.signingAlgorithm,
        },
      );
      if (claims.poppy && (!client.poppyMetadata || !poppyCompanyOrigin()))
        throw new AssertionFailure('bad_poppy_metadata');
      if (!claims.poppy && new URL(jwksUri).origin !== new URL(client.clientId).origin)
        throw new AssertionFailure('bad_jwks_origin');
      const result = await this.prisma.oAuthAssertion.createMany({
        data: {
          id: sha256(JSON.stringify([client.clientId, claims.jti])),
          expiresAt: new Date(claims.exp * 1000),
        },
        skipDuplicates: true,
      });
      if (!result.count) throw new AssertionFailure('jti_reuse');
      return claims.poppy;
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
    await this.prisma.pendingOAuthCode.deleteMany({ where: { expiresAt: { lte: now } } });
    await this.prisma.oAuthCode.deleteMany({ where: { expiresAt: { lte: now } } });
    // Spec 046: natural token expiry never deletes grants, tokens or room bindings.
    // Only codes and assertions expire; an approval that never produced a grant is inert.
  }

  private async issue(
    db: Prisma.TransactionClient,
    grantId: string,
    scopes: string[],
    resource: string,
    familyId: string,
    poppy = false,
  ): Promise<TokenResponse> {
    const access = randomSecret();
    const refresh = randomSecret();
    await db.oAuthClient.updateMany({
      where: { grants: { some: { id: grantId } } },
      data: { lastUsedAt: this.clock.now() },
    });
    await db.oAuthToken.createMany({
      data: [
        {
          tokenHash: sha256(access),
          grantId,
          kind: 'access',
          familyId,
          resource,
          scopes: poppy ? scopes : [],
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

  private poppyResource(requested: string | undefined, allowed: string[]): string {
    const resource = requested ?? publicBaseUrl();
    if (
      (resource !== publicBaseUrl() && resource !== mcpResource()) ||
      (allowed.length > 0 && !allowed.includes(resource))
    )
      throw new TokenError('invalid_target');
    return resource;
  }

  private after(seconds: number): Date {
    return new Date(this.clock.now().getTime() + seconds * 1000);
  }
}

function replacementAllowed(
  existing: { id: string; provider: string } | null,
  provider: string,
  replaceId: string | null | undefined,
): boolean {
  return replaceId == null
    ? !existing || existing.provider === provider
    : existing?.id === replaceId;
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'P2002';
}
