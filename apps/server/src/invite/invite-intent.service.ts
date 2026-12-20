import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { authCookie, readCookie } from '../auth/cookies.js';
import { randomSecret, safeEqual, sha256 } from '../auth/crypto.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const INVITE_INTENT_COOKIE = 'dadeul_invite_intent';
export const INVITE_INTENT_TTL_SECONDS = 30 * 60;

export class InviteIntentUnavailable extends NotFoundException {
  constructor(readonly stale = false) {
    super({ error: 'invite_intent_unavailable' });
    this.name = 'InviteIntentUnavailable';
  }
}

@Injectable()
export class InviteIntentService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
  ) {}

  private hash(value: string): string {
    return sha256(value);
  }

  /** Bind an unauthenticated intent to the signed-in user after login (FR-020/FR-022). */
  async bindUser(token: string, userId: string): Promise<void> {
    const now = this.clock.now();
    await this.prisma.inviteIntent.updateMany({
      where: {
        tokenHash: this.hash(token),
        userId: null,
        consumedAt: null,
        expiresAt: { gt: now },
      },
      data: { userId },
    });
  }

  /** Store an opaque intent for any submitted code without looking up a room. */
  async create(
    rawCode: string,
    userId: string | null = null,
  ): Promise<{ token: string; cookie: string; expiresAt: Date }> {
    const now = this.clock.now();
    const token = randomSecret(32);
    const expiresAt = new Date(now.getTime() + INVITE_INTENT_TTL_SECONDS * 1000);
    await this.prisma.inviteIntent.create({
      data: {
        tokenHash: this.hash(token),
        inviteCodeHash: this.hash(rawCode),
        userId,
        createdAt: now,
        expiresAt,
      },
    });
    return {
      token,
      cookie: authCookie(INVITE_INTENT_COOKIE, token, INVITE_INTENT_TTL_SECONDS),
      expiresAt,
    };
  }

  tokenFromCookie(header: string | undefined): string | undefined {
    return readCookie(header, INVITE_INTENT_COOKIE);
  }

  /** Validate an intent inside the join transaction and consume it atomically. */
  async consumeForJoin(
    tx: import('../generated/prisma/client.js').Prisma.TransactionClient,
    token: string | undefined,
    userId: string,
    rawInviteCode: string,
    now: Date = this.clock.now(),
  ): Promise<void> {
    if (!token) return;
    const row = await tx.inviteIntent.findUnique({ where: { tokenHash: this.hash(token) } });
    if (!row) throw new InviteIntentUnavailable(true);
    if (row.consumedAt !== null || row.expiresAt.getTime() <= now.getTime())
      throw new InviteIntentUnavailable(true);
    if (
      (row.userId !== null && row.userId !== userId) ||
      !safeEqual(row.inviteCodeHash, this.hash(rawInviteCode))
    )
      throw new InviteIntentUnavailable();
    const consumed = await tx.inviteIntent.updateMany({
      where: {
        id: row.id,
        consumedAt: null,
        expiresAt: { gt: now },
        OR: [{ userId: null }, { userId }],
      },
      data: { consumedAt: now, userId },
    });
    if (consumed.count !== 1) throw new InviteIntentUnavailable(true);
  }

  async assertIntentForJoin(
    db: import('../generated/prisma/client.js').Prisma.TransactionClient | PrismaService,
    token: string | undefined,
    userId: string,
    rawInviteCode: string,
    now: Date = this.clock.now(),
  ): Promise<'none' | 'consume' | 'stale'> {
    if (!token) return 'none';
    const row = await db.inviteIntent.findUnique({ where: { tokenHash: this.hash(token) } });
    // Missing rows (already purged) and consumed/expired lingering cookies do not block a direct
    // invite-code join; the stale cookie is cleared after the join succeeds.
    if (!row) return 'stale';
    if (row.consumedAt !== null || row.expiresAt.getTime() <= now.getTime()) return 'stale';
    if (
      (row.userId !== null && row.userId !== userId) ||
      !safeEqual(row.inviteCodeHash, this.hash(rawInviteCode))
    )
      throw new InviteIntentUnavailable();
    return 'consume';
  }

  /**
   * Resolve only after authentication and the active personal AI connection have been checked.
   * No room is read before those checks pass (FR-022/023/024).
   */
  async resolve(
    token: string | undefined,
    userId: string,
    submittedCode: string | undefined,
  ): Promise<{ status: 'ready'; room_name: string; expires_at: string }> {
    if (!(await this.gate.hasAccountGate(this.prisma, userId))) throw new InviteIntentUnavailable();
    if (!token) throw new InviteIntentUnavailable();
    const now = this.clock.now();
    const row = await this.prisma.inviteIntent.findUnique({
      where: { tokenHash: this.hash(token) },
    });
    if (!row) throw new InviteIntentUnavailable();
    if (row.consumedAt !== null || row.expiresAt.getTime() <= now.getTime())
      throw new InviteIntentUnavailable(true);
    if (row.userId !== null && row.userId !== userId) throw new InviteIntentUnavailable();
    if (submittedCode !== undefined && !safeEqual(row.inviteCodeHash, this.hash(submittedCode)))
      throw new InviteIntentUnavailable();
    // Bind the intent to this authenticated user once resolution succeeds.
    if (row.userId === null) {
      const bound = await this.prisma.inviteIntent.updateMany({
        where: { id: row.id, userId: null, consumedAt: null, expiresAt: { gt: now } },
        data: { userId },
      });
      if (bound.count !== 1) throw new InviteIntentUnavailable();
    }
    // The code hash is checked against a candidate code if supplied; otherwise compare hashes
    // against invite codes only after the authenticated gate has passed.
    const room =
      submittedCode !== undefined
        ? await this.prisma.room.findUnique({ where: { inviteCode: submittedCode } })
        : await this.findRoomByCodeHash(row.inviteCodeHash);
    if (!room) throw new InviteIntentUnavailable();
    const { reviewAccounts } = await import('../auth/review-accounts.js');
    if (reviewAccounts().some((account) => account.roomId === room.id))
      throw new InviteIntentUnavailable();
    return {
      status: 'ready',
      room_name: room.name,
      expires_at: row.expiresAt.toISOString(),
    };
  }

  private async findRoomByCodeHash(inviteCodeHash: string) {
    const rooms: { id: string; name: string; inviteCode: string }[] =
      await this.prisma.room.findMany({
        select: { id: true, name: true, inviteCode: true },
      });
    return rooms.find((room) => safeEqual(this.hash(room.inviteCode), inviteCodeHash)) ?? null;
  }

  async purgeExpired(): Promise<void> {
    const now = this.clock.now();
    await this.prisma.inviteIntent.deleteMany({
      where: { OR: [{ expiresAt: { lte: now } }, { consumedAt: { lte: now } }] },
    });
  }
}
