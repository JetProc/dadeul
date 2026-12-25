import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { isDirectoryReviewException } from '../auth/review-accounts.js';
import { RealtimeService } from '../chat/realtime.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AiConnectionRequiredException } from './personal-ai-gate.errors.js';

type Db = Prisma.TransactionClient | PrismaService;

export interface AiGate {
  connected: boolean;
  activeGrantCount: number;
}

export type GrantConnectionStatus = 'active' | 'expired' | 'revoked';

export interface GrantConnectionState {
  active: boolean;
  status: GrantConnectionStatus;
}

export interface GateToken {
  kind: 'access' | 'refresh';
  revokedAt: Date | null;
  expiresAt: Date;
  pairingState: 'pending' | 'superseded' | null;
}

export interface GateGrant {
  id: string;
  transport: 'mcp_oauth' | 'pairing_code' | 'connection_link';
  pairingRefreshExpiresAt: Date | null;
}

export interface GateLink {
  status: string;
  revokedAt: Date | null;
}

type LinkRow = { grantId: string | null; status: string; revokedAt: Date | null };

/**
 * Deterministic canonical judgement of one personal AI connection (spec 046 FR-001/FR-002).
 * OAuthClient rows, unexchanged codes and links, read-only approvals and connection events are
 * deliberately not inputs: only an AgentGrant plus its stored tokens and derived link can qualify.
 */
export function isActivePersonalAiConnection(
  grant: GateGrant,
  tokens: readonly GateToken[],
  links: readonly GateLink[],
  now: Date,
): boolean {
  if (
    grant.transport !== 'mcp_oauth' &&
    grant.transport !== 'pairing_code' &&
    grant.transport !== 'connection_link'
  )
    return false;
  if (
    links.some(
      (link) => link.revokedAt !== null || link.status === 'revoked' || link.status === 'locked',
    )
  )
    return false;
  const tokenLive = (token: GateToken) =>
    token.revokedAt === null &&
    token.expiresAt.getTime() > now.getTime() &&
    token.pairingState !== 'superseded';
  if (tokens.some((token) => token.kind === 'access' && tokenLive(token))) return true;
  const refreshWindow =
    grant.transport === 'mcp_oauth' ||
    (grant.pairingRefreshExpiresAt !== null &&
      grant.pairingRefreshExpiresAt.getTime() > now.getTime());
  return refreshWindow && tokens.some((token) => token.kind === 'refresh' && tokenLive(token));
}

export function connectionStateOf(
  grant: GateGrant,
  tokens: readonly GateToken[],
  links: readonly GateLink[],
  now: Date,
): GrantConnectionState {
  if (isActivePersonalAiConnection(grant, tokens, links, now))
    return { active: true, status: 'active' };
  if (
    links.some(
      (link) => link.revokedAt !== null || link.status === 'revoked' || link.status === 'locked',
    )
  )
    return { active: false, status: 'revoked' };
  if (tokens.length === 0) return { active: false, status: 'expired' };
  const current = tokens.filter((token) => token.pairingState !== 'superseded');
  // Superseded-only rows are an explicitly revoked/retired pairing state.
  if (current.length === 0) return { active: false, status: 'revoked' };
  // A normal rotation leaves older rows with revokedAt set. The current pair naturally
  // expiring (revokedAt still null) is expired, not revoked.
  if (current.some((token) => token.revokedAt === null))
    return { active: false, status: 'expired' };
  return { active: false, status: 'revoked' };
}

@Injectable()
export class PersonalAiGateService {
  private readonly logger = new Logger('PersonalAiGate');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {}

  private async load(db: Db, userId: string) {
    const grants = await db.agentGrant.findMany({
      where: { userId },
      select: {
        id: true,
        userId: true,
        transport: true,
        pairingRefreshExpiresAt: true,
        tokens: {
          select: { kind: true, revokedAt: true, expiresAt: true, pairingState: true },
        },
      },
    });
    const ids = grants.map((grant) => grant.id);
    const links: LinkRow[] =
      ids.length === 0
        ? []
        : await db.connectionLink.findMany({
            where: { grantId: { in: ids } },
            select: { grantId: true, status: true, revokedAt: true },
          });
    return { grants, links };
  }

  async evaluate(db: Db, userId: string, now: Date = this.clock.now()): Promise<AiGate> {
    const { grants, links } = await this.load(db, userId);
    let activeGrantCount = 0;
    for (const grant of grants) {
      const ownLinks = links.filter((link) => link.grantId === grant.id);
      if (isActivePersonalAiConnection(grant, grant.tokens, ownLinks, now)) activeGrantCount += 1;
    }
    return { connected: activeGrantCount > 0, activeGrantCount };
  }

  async statusForGrant(
    userId: string,
    grantId: string,
    now: Date = this.clock.now(),
    db: Db = this.prisma,
  ): Promise<GrantConnectionState> {
    const grant = await db.agentGrant.findFirst({
      where: { id: grantId, userId },
      select: {
        id: true,
        transport: true,
        pairingRefreshExpiresAt: true,
        tokens: {
          select: { kind: true, revokedAt: true, expiresAt: true, pairingState: true },
        },
      },
    });
    if (!grant) return { active: false, status: 'revoked' };
    const links = await db.connectionLink.findMany({
      where: { grantId },
      select: { status: true, revokedAt: true },
    });
    return connectionStateOf(grant, grant.tokens, links, now);
  }

  /** Active grant ids, optionally restricted to one grant. Never uses AgentGrant.roomId. */
  async activeGrantIds(db: Db, userId: string, now: Date = this.clock.now()): Promise<string[]> {
    const { grants, links } = await this.load(db, userId);
    return grants
      .filter((grant) =>
        isActivePersonalAiConnection(
          grant,
          grant.tokens,
          links.filter((link) => link.grantId === grant.id),
          now,
        ),
      )
      .map((grant) => grant.id);
  }

  /**
   * Members whose personal AI is in the room for display: an active connection AND an explicit
   * binding to this room (FR-011), the same pair `canAccessAgentRoom` checks. Read-only, no locks;
   * write paths keep using the locked checks.
   */
  async roomAiMemberIds(
    db: Db,
    roomId: string,
    userIds: readonly string[],
    now: Date = this.clock.now(),
  ): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const bound = await db.agentRoomBinding.findMany({
      where: { roomId, userId: { in: [...userIds] }, revokedAt: null },
      select: {
        userId: true,
        grant: {
          select: {
            id: true,
            userId: true,
            transport: true,
            pairingRefreshExpiresAt: true,
            tokens: {
              select: { kind: true, revokedAt: true, expiresAt: true, pairingState: true },
            },
          },
        },
      },
    });
    const grantIds = bound.map((b) => b.grant.id);
    const links: LinkRow[] =
      grantIds.length === 0
        ? []
        : await db.connectionLink.findMany({
            where: { grantId: { in: grantIds } },
            select: { grantId: true, status: true, revokedAt: true },
          });
    return new Set(
      bound
        .filter((b) =>
          isActivePersonalAiConnection(
            b.grant,
            b.grant.tokens,
            links.filter((link) => link.grantId === b.grant.id),
            now,
          ),
        )
        .map((b) => b.userId),
    );
  }

  private async lockConnectionRows(db: Db, userId: string): Promise<void> {
    // Serialize write guards with grant/token/link revocations in the same transaction.
    await db.$queryRaw`SELECT id FROM agent_grants WHERE user_id = ${userId} FOR SHARE`;
    await db.$queryRaw`
      SELECT t.id FROM oauth_tokens t
      JOIN agent_grants g ON g.id = t.grant_id
      WHERE g.user_id = ${userId}
      FOR SHARE OF t
    `;
    await db.$queryRaw`SELECT id FROM connection_links WHERE user_id = ${userId} FOR SHARE`;
  }

  async isGrantActive(
    db: Db,
    userId: string,
    grantId: string,
    now: Date = this.clock.now(),
  ): Promise<boolean> {
    return (await this.activeGrantIds(db, userId, now)).includes(grantId);
  }

  /** Human action gate: active personal connection only; no room binding is required. */
  async assertAccountGate(
    db: Db,
    userId: string,
    now: Date = this.clock.now(),
    options: { auth?: AuthUser; roomId?: string } = {},
  ): Promise<void> {
    if (options.auth && options.roomId && isDirectoryReviewException(options.auth, options.roomId))
      return;
    await this.lockConnectionRows(db, userId);
    const gate = await this.evaluate(db, userId, now);
    if (!gate.connected) throw new AiConnectionRequiredException();
  }

  async hasAccountGate(
    db: Db,
    userId: string,
    now: Date = this.clock.now(),
    options: { auth?: AuthUser; roomId?: string } = {},
  ): Promise<boolean> {
    if (options.auth && options.roomId && isDirectoryReviewException(options.auth, options.roomId))
      return true;
    return (await this.evaluate(db, userId, now)).connected;
  }

  /**
   * AI/agent room access: active personal connection AND an active explicit binding for that
   * room AND current membership. `AgentGrant.roomId` is never consulted.
   */
  async activeGrantIdForRoom(
    db: Db,
    userId: string,
    roomId: string,
    now: Date = this.clock.now(),
    options: { grantId?: string } = {},
  ): Promise<string | null> {
    await this.lockConnectionRows(db, userId);
    const active = await this.activeGrantIds(db, userId, now);
    const allowed = options.grantId ? active.filter((id) => id === options.grantId) : active;
    if (allowed.length === 0) return null;
    const [binding, member] = await Promise.all([
      db.agentRoomBinding.findFirst({
        where: { userId, roomId, grantId: { in: allowed }, revokedAt: null },
        select: { grantId: true },
      }),
      db.roomMember.findUnique({
        where: { roomId_userId: { roomId, userId } },
        select: { roomId: true },
      }),
    ]);
    return binding !== null && member !== null ? binding.grantId : null;
  }

  async canAccessAgentRoom(
    db: Db,
    userId: string,
    roomId: string,
    now: Date = this.clock.now(),
    options: { grantId?: string; auth?: AuthUser } = {},
  ): Promise<boolean> {
    if (options.auth && isDirectoryReviewException(options.auth, roomId)) return true;
    return (
      (await this.activeGrantIdForRoom(db, userId, roomId, now, {
        ...(options.grantId ? { grantId: options.grantId } : {}),
      })) !== null
    );
  }

  /** Human write authorization rechecked inside a locked transaction. */
  async canAccessHumanRoom(
    db: Db,
    userId: string,
    roomId: string,
    now: Date = this.clock.now(),
    options: { auth?: AuthUser } = {},
  ): Promise<boolean> {
    if (options.auth && isDirectoryReviewException(options.auth, roomId)) return true;
    await this.lockConnectionRows(db, userId);
    const gate = await this.evaluate(db, userId, now);
    if (!gate.connected) return false;
    const member = await db.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId } },
      select: { roomId: true },
    });
    return member !== null;
  }

  async assertAgentRoomAccess(
    db: Db,
    userId: string,
    roomId: string,
    now: Date = this.clock.now(),
    options: { grantId?: string; auth?: AuthUser } = {},
  ): Promise<void> {
    if (!(await this.canAccessAgentRoom(db, userId, roomId, now, options)))
      throw new AiConnectionRequiredException();
  }

  /** Publish the derived state to only this user's sockets after a committed state change. */
  async emitChanged(userId: string): Promise<void> {
    try {
      const now = this.clock.now();
      const aiGate = await this.evaluate(this.prisma, userId, now);
      this.realtime.emitToUser(userId, 'ai.connection.changed', {
        aiGate,
        changedAt: now.toISOString(),
      });
    } catch {
      this.logger.warn(JSON.stringify({ event: 'ai_gate.event_failed', reason: 'emit_failed' }));
    }
  }
}

/** Pure transaction helper for paths that do not inject the Nest service (auto replies). */
export async function userHasAgentRoomAccess(
  db: Db,
  userId: string,
  roomId: string,
  now: Date,
  grantId?: string,
): Promise<boolean> {
  const grants = await db.agentGrant.findMany({
    where: { userId },
    select: {
      id: true,
      transport: true,
      pairingRefreshExpiresAt: true,
      tokens: { select: { kind: true, revokedAt: true, expiresAt: true, pairingState: true } },
    },
  });
  if (grants.length === 0) return false;
  const links: LinkRow[] = await db.connectionLink.findMany({
    where: { grantId: { in: grants.map((grant) => grant.id) } },
    select: { grantId: true, status: true, revokedAt: true },
  });
  const active = grants
    .filter((grant) =>
      isActivePersonalAiConnection(
        grant,
        grant.tokens,
        links.filter((link) => link.grantId === grant.id),
        now,
      ),
    )
    .map((grant) => grant.id)
    .filter((id) => grantId === undefined || id === grantId);
  if (active.length === 0) return false;
  const [binding, member] = await Promise.all([
    db.agentRoomBinding.findFirst({
      where: { userId, roomId, grantId: { in: active }, revokedAt: null },
      select: { id: true },
    }),
    db.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId } },
      select: { roomId: true },
    }),
  ]);
  return binding !== null && member !== null;
}

/** Pure transaction helper for requester human access (retry/direct situation paths). */
export async function userHasHumanRoomAccess(
  db: Db,
  userId: string,
  roomId: string,
  now: Date,
): Promise<boolean> {
  const grants = await db.agentGrant.findMany({
    where: { userId },
    select: {
      id: true,
      transport: true,
      pairingRefreshExpiresAt: true,
      tokens: { select: { kind: true, revokedAt: true, expiresAt: true, pairingState: true } },
    },
  });
  if (grants.length === 0) return false;
  const links: LinkRow[] = await db.connectionLink.findMany({
    where: { grantId: { in: grants.map((grant) => grant.id) } },
    select: { grantId: true, status: true, revokedAt: true },
  });
  const active = grants.some((grant) =>
    isActivePersonalAiConnection(
      grant,
      grant.tokens,
      links.filter((link) => link.grantId === grant.id),
      now,
    ),
  );
  if (!active) return false;
  const member = await db.roomMember.findUnique({
    where: { roomId_userId: { roomId, userId } },
    select: { roomId: true },
  });
  return member !== null;
}
