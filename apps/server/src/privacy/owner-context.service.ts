import {
  CONFIRMABLE_ITEMS,
  LocationDisclosure,
  type OwnerContext,
  ownerContext,
  type PublicCard,
  splitMemoriesForRoom,
  TimeDisclosure,
  unconfirmedItems,
} from '@dadeul/privacy-guard';
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AiGuardService } from '../ai-guard/ai-guard.service.js';
import { AI_GUARD_POLICY_VERSION, GuardRefusedError } from '../ai-guard/ai-guard.types.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom, memberPrivacy } from './privacy-settings.service.js';

const [TIME, LOCATION] = CONFIRMABLE_ITEMS;

export const ConfirmContextItem = z.discriminatedUnion('item', [
  z.strictObject({ item: z.literal(TIME), level: z.enum(TimeDisclosure) }),
  z.strictObject({ item: z.literal(LOCATION), level: z.enum(LocationDisclosure) }),
]);
export type ConfirmContextItem = z.infer<typeof ConfirmContextItem>;

/** What an owner's own AI may read about its owner in one room (spec 041 US7). */
@Injectable()
export class OwnerContextService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
    @Inject(AiGuardService) private readonly guard: AiGuardService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Compute from what is stored now; nothing is kept. Private card parts are never selected. */
  private async compute(
    tx: Prisma.TransactionClient,
    ownerId: string,
    roomId: string,
  ): Promise<OwnerContext> {
    const now = this.clock.now();
    const { settings, confirmed } = await memberPrivacy(tx, roomId, ownerId);
    const row = await tx.delegationCard.findUnique({
      where: { roomId_userId: { roomId, userId: ownerId } },
      select: { publicPart: true, validUntil: true, manualPublicPart: true },
    });
    const items = await tx.memoryItem.findMany({
      where: { ownerId, visibility: 'room', visibilityRoomId: roomId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    });
    const { shared } = splitMemoriesForRoom(items, {
      roomId,
      ownerId,
      ownerIsMember: true,
      levels: settings.levels,
      now,
    });
    const card = (part: Prisma.JsonValue | undefined) =>
      (part ?? null) as unknown as PublicCard<string | null> | null;
    return ownerContext({
      levels: settings.levels,
      confirmed,
      cards: {
        manual: card(row?.manualPublicPart),
        delegated: row?.validUntil && row.validUntil > now ? card(row.publicPart) : null,
      },
      memories: shared.map(({ id, category, content }) => ({ id, topic: category, text: content })),
      now,
    });
  }

  private view(ownerId: string, roomId: string, tx: Prisma.TransactionClient) {
    return this.compute(tx, ownerId, roomId).then(async ({ context, excluded, unconfirmed }) => ({
      allowed: await this.gate.canAccessAgentRoom(tx, ownerId, roomId, this.clock.now()),
      context,
      excluded,
      unconfirmed,
    }));
  }

  /** The owner's own view of what the tool would give, without the external check (FR-021). */
  preview(ownerId: string, roomId: string) {
    return this.db.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      return this.view(ownerId, roomId, tx);
    });
  }

  /** Record that the owner wants their AI to read a default-open item (FR-022). */
  confirm(ownerId: string, roomId: string, input: ConfirmContextItem, auth: AuthUser) {
    return this.db.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      const { settings, confirmed } = await memberPrivacy(tx, roomId, ownerId);
      await this.gate.assertAccountGate(tx, ownerId, this.clock.now(), { auth, roomId });
      if (settings.levels[input.item] !== input.level) throw new ConflictException('level_changed');
      if (unconfirmedItems(settings.levels, confirmed).some(({ item }) => item === input.item)) {
        const aiConfirmedItems = [...confirmed, input.item];
        await tx.roomPrivacySetting.upsert({
          where: { roomId_userId: { roomId, userId: ownerId } },
          create: { roomId, userId: ownerId, levels: { ...settings.levels }, aiConfirmedItems },
          update: { aiConfirmedItems },
        });
      }
      return this.view(ownerId, roomId, tx);
    });
  }

  /**
   * `context.read` (FR-018). The external check runs outside the room lock. Everything is then
   * read again under the lock and must equal what was checked; the audit entry commits with it.
   * Null when this connection may not read the room.
   */
  async readForAgent(ownerId: string, roomId: string, grantId: string) {
    const current = async (tx: Prisma.TransactionClient) => {
      await lockRoom(tx, roomId);
      const allowed = await this.gate.canAccessAgentRoom(tx, ownerId, roomId, this.clock.now(), {
        grantId,
      });
      return allowed ? this.compute(tx, ownerId, roomId) : null;
    };
    const same = (a: OwnerContext, b: OwnerContext) =>
      JSON.stringify([a.context, a.used]) === JSON.stringify([b.context, b.used]);

    for (let attempt = 0; attempt < 2; attempt++) {
      const checked = await this.db.$transaction(current);
      if (!checked) return null;
      await this.check(ownerId, roomId, checked.context);
      const result = await this.db.$transaction(async (tx) => {
        const latest = await current(tx);
        if (!latest) return 'gone';
        if (!same(checked, latest)) return 'changed';
        await this.audit.record(
          {
            kind: 'read',
            roomId,
            ownerId,
            answerer: 'agent',
            messageIds: [],
            ownContext: latest.used,
          },
          tx,
        );
        return 'recorded';
      });
      if (result === 'gone') return null;
      if (result === 'recorded') return checked.context;
    }
    throw new GuardRefusedError('unavailable');
  }

  /** A refusal goes to the owner's log only: the room gets no notice (FR-016). */
  private async check(
    ownerId: string,
    roomId: string,
    { card, memories }: OwnerContext['context'],
  ): Promise<void> {
    const verdict = await this.guard.checkOutput({
      path: 'context_read',
      roomId,
      ownerId,
      requesterId: ownerId,
      text: JSON.stringify({ card, memories }),
    });
    if (verdict.verdict === 'allow') return;
    await this.audit.record({
      kind: 'denied',
      action: 'guard',
      rule: 'ai_guard',
      stage: verdict.stage,
      code: verdict.code,
      verdict: verdict.verdict,
      policyVersion: AI_GUARD_POLICY_VERSION,
      roomId,
      ownerId,
      answerer: 'agent',
    });
    throw new GuardRefusedError(
      verdict.verdict === 'block'
        ? 'blocked'
        : verdict.verdict === 'limit'
          ? 'limit'
          : 'unavailable',
    );
  }
}
