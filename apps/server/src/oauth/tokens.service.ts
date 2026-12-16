import { Inject, Injectable } from '@nestjs/common';
import { randomSecret, sha256, verifyPkce } from '../auth/crypto.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  CODE_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
} from './oauth.config.js';
import type { Scope } from './scopes.js';

/** RFC 6749 §5.2 / RFC 8707 token endpoint error. */
export class TokenError extends Error {
  constructor(readonly error: 'invalid_grant' | 'invalid_target' | 'invalid_request') {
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
  /** The OAuthClient row id. */
  clientRowId: string;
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
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * The owner approved the client: issue a one-time code on a new, not yet active connection. An
   * earlier connection to the same client keeps working until this code is exchanged.
   */
  async approve(input: {
    userId: string;
    clientRowId: string;
    scopes: Scope[];
    codeChallenge: string;
    redirectUri: string;
    resource: string;
  }): Promise<string> {
    const code = randomSecret();
    await this.prisma.$transaction(async (tx) => {
      await tx.agentGrant.create({
        data: {
          userId: input.userId,
          clientId: input.clientRowId,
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
    return code;
  }

  /** `grant_type=authorization_code`. A reused code also deletes the connection it created. */
  async exchangeCode(input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    resource: string;
    clientId: string;
  }): Promise<TokenResponse> {
    const row = await this.prisma.oAuthCode.findUnique({
      where: { codeHash: sha256(input.code) },
      include: { grant: { include: { client: true } } },
    });
    if (!row) throw new TokenError('invalid_grant');
    if (row.consumedAt) {
      await this.prisma.agentGrant.deleteMany({ where: { id: row.grantId } });
      throw new TokenError('invalid_grant');
    }
    if (
      row.expiresAt <= this.clock.now() ||
      row.grant.client.clientId !== input.clientId ||
      row.redirectUri !== input.redirectUri ||
      !verifyPkce(input.codeVerifier, row.codeChallenge)
    )
      throw new TokenError('invalid_grant');
    if (row.resource !== input.resource) throw new TokenError('invalid_target');

    const consumed = await this.prisma.oAuthCode.updateMany({
      where: { id: row.id, consumedAt: null },
      data: { consumedAt: this.clock.now() },
    });
    if (consumed.count !== 1) throw new TokenError('invalid_grant');
    // The new connection replaces any earlier one between this user and client (spec edge case).
    await this.prisma.agentGrant.deleteMany({
      where: { userId: row.grant.userId, clientId: row.grant.clientId, id: { not: row.grantId } },
    });
    return this.issue(row.grantId, row.grant.scopes as Scope[], row.resource, randomSecret(12));
  }

  /**
   * `grant_type=refresh_token`. Rotates the token; presenting an already-rotated token is treated
   * as theft and deletes the whole connection (US3.3).
   */
  async refresh(input: {
    refreshToken: string;
    resource: string | undefined;
    clientId: string | undefined;
  }): Promise<TokenResponse> {
    const row = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: sha256(input.refreshToken) },
      include: { grant: { include: { client: true } } },
    });
    if (row?.kind !== 'refresh') throw new TokenError('invalid_grant');
    if (row.revokedAt) {
      await this.prisma.agentGrant.deleteMany({ where: { id: row.grantId } });
      throw new TokenError('invalid_grant');
    }
    if (
      row.expiresAt <= this.clock.now() ||
      (input.clientId !== undefined && input.clientId !== row.grant.client.clientId)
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

  /** RFC 7009: any token of a connection ends the whole connection. Unknown tokens are ignored. */
  async revoke(token: string, clientId: string | undefined): Promise<void> {
    const row = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { grant: { include: { client: true } } },
    });
    if (!row) return;
    if (clientId !== undefined && clientId !== row.grant.client.clientId) return;
    await this.prisma.agentGrant.deleteMany({ where: { id: row.grantId } });
  }

  /** Resolve a bearer access token, or null if unknown, expired, revoked or not an access token. */
  async verifyAccess(token: string): Promise<AgentPrincipal | null> {
    if (!token || token.length > 256) return null;
    const row = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { grant: true },
    });
    if (row?.kind !== 'access' || row.revokedAt || row.expiresAt <= this.clock.now()) return null;
    return {
      userId: row.grant.userId,
      grantId: row.grantId,
      clientRowId: row.grant.clientId,
      scopes: row.grant.scopes as Scope[],
      resource: row.resource,
    };
  }

  /** The owner's connections, for the management screen. */
  listForUser(userId: string) {
    // Connections whose code was never exchanged have no tokens and are not shown.
    return this.prisma.agentGrant.findMany({
      where: { userId, tokens: { some: {} } },
      include: { client: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Owner disconnects: deletes the connection and every token. Returns false if not theirs. */
  async disconnect(userId: string, grantId: string): Promise<boolean> {
    const deleted = await this.prisma.agentGrant.deleteMany({ where: { id: grantId, userId } });
    return deleted.count === 1;
  }

  /** Delete expired codes and tokens. */
  async purgeExpired(): Promise<void> {
    const now = this.clock.now();
    await this.prisma.oAuthCode.deleteMany({ where: { expiresAt: { lte: now } } });
    await this.prisma.oAuthToken.deleteMany({ where: { expiresAt: { lte: now } } });
    // Approvals whose code expired unused, and connections whose tokens all expired.
    await this.prisma.agentGrant.deleteMany({
      where: { codes: { none: {} }, tokens: { none: {} } },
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
