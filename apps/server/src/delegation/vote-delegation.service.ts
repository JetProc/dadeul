import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { isReviewer } from '../auth/review-accounts.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma, VoteDelegation } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom } from '../privacy/privacy-settings.service.js';
import { SchedulingService } from '../scheduling/scheduling.service.js';
import { confirmDelegation, judgeDelegatedExecution } from './permissions.js';

const PROPOSAL_MS = 10 * 60_000;
type Db = Prisma.TransactionClient;
type Result = 'proposed' | 'confirmed' | 'executed' | 'revoked' | 'rejected' | 'invalidated';

@Injectable()
export class VoteDelegationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VoteDelegationService.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SchedulingService) private readonly scheduling: SchedulingService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit() {
    const purge = () => {
      void this.purge().catch(() => this.logger.warn('Vote delegation expiry failed'));
    };
    purge();
    this.timer = setInterval(purge, 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async purge() {
    const now = this.clock.now();
    await this.prisma.voteDelegation.deleteMany({
      where: {
        OR: [
          { expiresAt: { lte: now } },
          { approved: false, createdAt: { lte: new Date(now.getTime() - PROPOSAL_MS) } },
        ],
      },
    });
  }

  /** Create a bounded proposal from selections made in the owner's own session. */
  propose(
    auth: AuthUser,
    roomId: string,
    input: { requestId: string; candidateId: string; expiresAt: Date },
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockOwner(tx, auth.userId);
      await lockRoom(tx, roomId);
      const now = await this.requireSession(tx, auth);
      const context = await this.context(tx, roomId, auth.userId);
      const candidate = await this.target(tx, roomId, input.requestId, input.candidateId);
      if (!(input.expiresAt > now) || input.expiresAt > context.cardExpiresAt)
        throw new ConflictException('Invalid expiration');

      const key = { roomId, ownerId: auth.userId, requestId: input.requestId };
      await tx.voteDelegation.deleteMany({ where: { ...key, expiresAt: { lte: now } } });
      const previous = await tx.voteDelegation.findFirst({ where: { ...key, approved: true } });
      await tx.voteDelegation.deleteMany({ where: { ...key, approved: false } });
      const row = await tx.voteDelegation.create({
        data: {
          ...key,
          previousPermissionId: previous?.id,
          sessionId: auth.sessionId,
          membershipVersion: Number(context.versions.membership),
          cardVersion: new Date(context.versions.card),
          candidateId: candidate.id,
          createdAt: now,
          expiresAt: input.expiresAt,
        },
      });
      await this.record(tx, row, 'proposed');
      return {
        id: row.id,
        roomId,
        members: context.members,
        requestId: row.requestId,
        candidateId: row.candidateId,
        start: candidate.start,
        end: candidate.end,
        expiresAt: row.expiresAt,
        previous: previous
          ? { id: previous.id, candidateId: previous.candidateId, expiresAt: previous.expiresAt }
          : null,
        actions: ['vote'],
        publicFields: [],
      };
    });
  }

  decide(auth: AuthUser, roomId: string, id: string, approve: boolean) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockOwner(tx, auth.userId);
      await lockRoom(tx, roomId);
      const now = await this.requireSession(tx, auth);
      const row = await tx.voteDelegation.findFirst({
        where: { id, roomId, ownerId: auth.userId, sessionId: auth.sessionId, approved: false },
      });
      if (!row) throw new NotFoundException();
      if (approve) {
        const context = await this.context(tx, roomId, auth.userId);
        await this.target(tx, roomId, row.requestId, row.candidateId);
        const previous = await tx.voteDelegation.findFirst({
          where: {
            roomId,
            ownerId: auth.userId,
            requestId: row.requestId,
            approved: true,
            expiresAt: { gt: now },
          },
        });
        const candidate = this.policyGrant(row, row.previousPermissionId);
        const confirmed = confirmDelegation(
          { ...candidate, createdAt: row.createdAt.getTime() },
          {
            candidateId: id,
            ownerId: auth.userId,
            source: 'owner_confirmation',
            previousDelegationConfirmed: false,
          },
          {
            ...context,
            versions: { ...context.versions, permission: previous?.id ?? 'none' },
            cardExpiresAt: context.cardExpiresAt.getTime(),
          },
          now.getTime(),
        );
        if (!confirmed) throw new ConflictException('Proposal no longer valid');
        await tx.voteDelegation.deleteMany({
          where: { roomId, ownerId: auth.userId, requestId: row.requestId, approved: true },
        });
        const updated = await tx.voteDelegation.updateMany({
          where: { id, approved: false },
          data: { approved: true, previousPermissionId: null },
        });
        if (updated.count !== 1) throw new ConflictException('Proposal no longer valid');
      } else {
        await tx.voteDelegation.delete({ where: { id } });
      }
      await this.record(tx, row, approve ? 'confirmed' : 'rejected');
    });
  }

  async execute(auth: AuthUser, roomId: string, id: string) {
    const requestId = await this.prisma.$transaction(async (tx) => {
      await this.lockOwner(tx, auth.userId);
      await lockRoom(tx, roomId);
      const now = await this.requireSession(tx, auth);
      const row = await tx.voteDelegation.findFirst({
        where: { id, roomId, ownerId: auth.userId, approved: true },
      });
      if (!row) throw new NotFoundException();
      const context = await this.context(tx, roomId, auth.userId);
      const candidate = await this.target(tx, roomId, row.requestId, row.candidateId);
      const permission = judgeDelegatedExecution(
        this.policyGrant(row, row.id),
        {
          ownerId: auth.userId,
          topic: row.requestId,
          actions: ['vote'],
          fields: [],
          externalAction: false,
        },
        {
          ...context,
          versions: { ...context.versions, permission: id },
          cardExpiresAt: context.cardExpiresAt.getTime(),
        },
        now.getTime(),
      );
      if (permission !== 'consume_once') throw new ConflictException('Permission no longer valid');
      const consumed = await tx.voteDelegation.deleteMany({ where: { id, approved: true } });
      if (consumed.count !== 1) throw new ConflictException('Permission no longer valid');
      const outcome = await this.scheduling.agentVoteIn(
        tx,
        auth.userId,
        roomId,
        row.requestId,
        candidate,
        '다들',
        now,
      );
      if (outcome.code !== null || !outcome.changed)
        throw new ConflictException('Vote cannot be delegated');
      const pending = await tx.voteDelegation.findUnique({
        where: {
          roomId_ownerId_requestId_approved: {
            roomId,
            ownerId: auth.userId,
            requestId: row.requestId,
            approved: false,
          },
        },
      });
      if (pending?.previousPermissionId === id) {
        const invalidated = await tx.voteDelegation.deleteMany({ where: { id: pending.id } });
        if (invalidated.count === 1) await this.record(tx, pending, 'invalidated');
      }
      await this.record(tx, row, 'executed');
      return row.requestId;
    });
    this.scheduling.notifyAgentVote(roomId, requestId);
  }

  /** Lock rooms, in a stable order, before removing either a pending proposal or a grant. */
  revoke(auth: AuthUser, target?: { roomId: string; requestId: string }) {
    return this.prisma.$transaction(async (tx) => {
      // Serialize owner-wide revocation with proposal creation, even when no rows yet exist.
      await this.lockOwner(tx, auth.userId);
      const where = { ownerId: auth.userId, ...target };
      const rooms = await tx.voteDelegation.findMany({
        where,
        select: { roomId: true },
        distinct: ['roomId'],
        orderBy: { roomId: 'asc' },
      });
      for (const room of rooms) await lockRoom(tx, room.roomId);
      await this.requireSession(tx, auth);
      const rows = await tx.voteDelegation.findMany({ where });
      for (const row of rows) {
        const removed = await tx.voteDelegation.deleteMany({ where: { id: row.id } });
        if (removed.count === 1) await this.record(tx, row, 'revoked');
      }
    });
  }

  private async lockOwner(tx: Db, ownerId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`vote-delegation:${ownerId}`}, 0))`;
  }

  private async requireSession(tx: Db, auth: AuthUser) {
    if (isReviewer(auth.userId)) throw new ForbiddenException();
    const now = this.clock.now();
    const rows = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM sessions WHERE id = ${auth.sessionId} AND user_id = ${auth.userId}
      AND expires_at > ${now} FOR SHARE
    `;
    if (rows.length !== 1) throw new ForbiddenException();
    return now;
  }

  private async context(tx: Db, roomId: string, ownerId: string) {
    const room = await tx.room.findUnique({
      where: { id: roomId },
      select: {
        delegationMembershipVersion: true,
        members: {
          orderBy: { userId: 'asc' },
          select: { userId: true, user: { select: { displayName: true } } },
        },
      },
    });
    if (!room?.members.some((member) => member.userId === ownerId)) throw new NotFoundException();
    const card = await tx.delegationCard.findUnique({
      where: { roomId_userId: { roomId, userId: ownerId } },
      select: { updatedAt: true, validUntil: true },
    });
    if (!card?.validUntil) throw new ConflictException('No current card');
    return {
      roomId,
      members: room.members.map(({ userId, user }) => ({ userId, displayName: user.displayName })),
      publicFields: [],
      cardExpiresAt: card.validUntil,
      versions: {
        membership: String(room.delegationMembershipVersion),
        card: card.updatedAt.toISOString(),
      },
    };
  }

  private async target(tx: Db, roomId: string, requestId: string, candidateId: string) {
    const candidate = await tx.requestCandidate.findFirst({
      where: { id: candidateId, requestId, request: { roomId, status: 'voting' } },
    });
    if (!candidate) throw new NotFoundException();
    return candidate;
  }

  private policyGrant(row: VoteDelegation, permissionId: string | null) {
    return {
      id: row.id,
      ownerId: row.ownerId,
      scope: {
        roomId: row.roomId,
        topic: row.requestId,
        actions: ['vote' as const],
        publicFields: [],
        mode: 'once' as const,
        expiresAt: row.expiresAt.getTime(),
      },
      versions: {
        permission: permissionId ?? 'none',
        membership: String(row.membershipVersion),
        card: row.cardVersion.toISOString(),
      },
    };
  }

  private record(tx: Db, row: VoteDelegation, result: Result) {
    return this.audit.record(
      {
        kind: 'delegation_vote',
        ownerId: row.ownerId,
        roomId: row.roomId,
        answerer: 'proxy',
        delegationId: row.id,
        requestId: row.requestId,
        cardVersion: row.cardVersion.toISOString(),
        membershipVersion: row.membershipVersion,
        result,
      },
      tx,
    );
  }
}
