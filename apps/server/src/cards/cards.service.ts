import { randomUUID } from 'node:crypto';
import {
  cardFieldNames,
  coarsenCard,
  type DisclosureLevels,
  type DisclosurePreview,
  type PrivateCard,
  type PublicCard,
  previewDisclosure,
  reprojectDelegatedCard,
  reprojectManualCard,
  restoreCard,
} from '@dadeul/privacy-guard';
import type { CardUpdateInput, CardUpdateOutput, ManualSituationCard } from '@dadeul/room-protocol';
import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { Prisma } from '../generated/prisma/client.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CardLevelsChanged, lockRoom, memberPrivacy } from '../privacy/privacy-settings.service.js';

/** Longest validity a card may ask for (spec 014 E1). */
export const MAX_CARD_VALIDITY_MS = 14 * 24 * 60 * 60 * 1000;
/** How often expired cards are deleted (spec 014 E1). */
export const CARD_PURGE_INTERVAL_MS = 60 * 60 * 1000;

/** Why a card was refused. Codes only: never the values that were sent (spec 014 FR-008). */
export type CardRefusal = 'room_mismatch' | 'expired' | 'validity_too_long';

export type CardUpdateResult =
  { ok: true; output: CardUpdateOutput } | { ok: false; code: CardRefusal };

/** A member's card as other members may see it (spec 014 US4, contract `GET /rooms/:id/cards`). */
export interface PublicCardView {
  user_id: string;
  valid_until: string;
  public: PublicCard;
}

/**
 * Delegation cards (spec 014): stored split by the owner's disclosure levels, never as sent.
 * The private part is read only inside this service; nothing here returns it.
 */
@Injectable()
export class CardsService extends CardLevelsChanged implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('CardsService');
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
  ) {
    super();
  }

  onModuleInit() {
    this.timer = setInterval(() => void this.purgeExpired(), CARD_PURGE_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /**
   * `card.update` for the owner's agent (FR-001–FR-004). The caller has checked scope and
   * membership. Refusals and stores are recorded for the owner (018).
   */
  async update(
    ownerId: string,
    input: CardUpdateInput,
    grantId?: string,
  ): Promise<CardUpdateResult> {
    const { room_id: roomId, card } = input;
    return this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      const now = this.clock.now();
      await this.gate.assertAgentRoomAccess(tx, ownerId, roomId, now, {
        ...(grantId ? { grantId } : {}),
      });
      const { settings } = await memberPrivacy(tx, roomId, ownerId);
      const refusal = this.refusalOf(input, now);
      if (refusal) {
        await this.audit.record(
          {
            kind: 'denied',
            // Not a refused message (018 FR-002): the owner sees a refused card.
            action: 'card_update',
            rule: refusal,
            roomId,
            ownerId,
            answerer: 'agent',
          },
          tx,
        );
        this.log(roomId, ownerId, refusal);
        return { ok: false as const, code: refusal };
      }
      const parts = coarsenCard(card, settings.levels);
      const row = await this.store(tx, roomId, ownerId, parts, new Date(card.valid_until));
      await this.audit.record(
        {
          kind: 'card_update',
          cardVersion: row.updatedAt.toISOString(),
          roomId,
          ownerId,
          answerer: 'agent',
        },
        tx,
      );
      const names = cardFieldNames(parts);
      this.log(roomId, ownerId, 'stored', names);
      return {
        ok: true as const,
        output: {
          room_id: roomId,
          valid_until: card.valid_until,
          public_fields: names.public,
          private_fields: names.private,
        },
      };
    });
  }

  /** Split the stored card again in the settings transaction (spec 014 E3, FR-006). */
  async apply(
    tx: Prisma.TransactionClient,
    roomId: string,
    userId: string,
    levels: DisclosureLevels,
  ): Promise<void> {
    const row = await tx.delegationCard.findUnique({
      where: { roomId_userId: { roomId, userId } },
    });
    if (!row) return;
    if (row.manualOwnerId && row.manualPublicPart && row.manualPrivatePart) {
      const narrowed = reprojectManualCard(
        {
          public: row.manualPublicPart as unknown as PublicCard<null>,
          private: row.manualPrivatePart as unknown as PrivateCard<null>,
        },
        levels,
      );
      await tx.delegationCard.update({
        where: { roomId_userId: { roomId, userId } },
        data: {
          ...this.manualParts(narrowed),
          manualVersion: randomUUID(),
          updatedAt: row.updatedAt,
        },
      });
    }
    if (!row.validUntil) return;
    const parts = reprojectDelegatedCard(
      {
        public: row.publicPart as unknown as PublicCard,
        private: row.privatePart as unknown as PrivateCard,
      },
      levels,
    );
    await this.store(tx, roomId, userId, parts, row.validUntil);
  }

  /** The owner's own preview of every disclosure level (spec 051 FR-001). Changes nothing. */
  async preview(userId: string, roomId: string): Promise<{ items: DisclosurePreview }> {
    return this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      await memberPrivacy(tx, roomId, userId);
      const now = this.clock.now();
      const row = await tx.delegationCard.findUnique({
        where: { roomId_userId: { roomId, userId } },
      });
      const delegated =
        row?.validUntil && row.validUntil > now
          ? {
              public: row.publicPart as unknown as PublicCard,
              private: row.privatePart as unknown as PrivateCard,
            }
          : null;
      const manual =
        row?.manualPublicPart && row.manualPrivatePart
          ? {
              public: row.manualPublicPart as unknown as PublicCard<null>,
              private: row.manualPrivatePart as unknown as PrivateCard<null>,
            }
          : null;
      return { items: previewDisclosure({ delegated, manual }, now) };
    });
  }

  /** Unexpired public parts of a room's cards, for members (US4, FR-007). */
  async listPublic(userId: string, roomId: string): Promise<{ cards: PublicCardView[] }> {
    const member = await this.prisma.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId } },
      select: { roomId: true },
    });
    if (!member) throw new NotFoundException();
    const rows = await this.prisma.delegationCard.findMany({
      where: { roomId, validUntil: { gt: this.clock.now() } },
      select: { userId: true, publicPart: true, validUntil: true },
      orderBy: { userId: 'asc' },
    });
    return {
      cards: rows.flatMap((r) =>
        r.validUntil
          ? [
              {
                user_id: r.userId,
                valid_until: r.validUntil.toISOString(),
                public: r.publicPart as unknown as PublicCard,
              },
            ]
          : [],
      ),
    };
  }

  async readManual(userId: string, roomId: string) {
    return this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      const { settings } = await memberPrivacy(tx, roomId, userId);
      const row = await tx.delegationCard.findUnique({
        where: { roomId_userId: { roomId, userId } },
        select: { manualPublicPart: true, manualPrivatePart: true, manualVersion: true },
      });
      if (!row?.manualPublicPart || !row.manualPrivatePart) {
        return { card: null, public: null, version: null, levels: settings.levels };
      }
      const pub = row.manualPublicPart as unknown as PublicCard<null>;
      const priv = row.manualPrivatePart as unknown as PrivateCard<null>;
      const { room_id: _room, valid_until: _expiry, ...card } = restoreCard(pub, priv);
      return { card, public: pub, version: row.manualVersion, levels: settings.levels };
    });
  }

  async saveManual(userId: string, roomId: string, card: ManualSituationCard, auth?: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      const { settings } = await memberPrivacy(tx, roomId, userId);
      await this.gate.assertAccountGate(tx, userId, this.clock.now(), {
        ...(auth ? { auth } : {}),
        roomId,
      });
      const parts = coarsenCard({ ...card, room_id: roomId, valid_until: null }, settings.levels);
      const existing = await tx.delegationCard.findUnique({
        where: { roomId_userId: { roomId, userId } },
        select: { updatedAt: true },
      });
      const data = {
        ...this.manualParts(parts),
        manualOwnerId: userId,
        manualVersion: randomUUID(),
      };
      await tx.delegationCard.upsert({
        where: { roomId_userId: { roomId, userId } },
        create: { roomId, userId, publicPart: {}, privatePart: {}, ...data },
        update: { ...data, updatedAt: existing?.updatedAt },
      });
    });
  }

  async deleteManual(userId: string, roomId: string) {
    await this.prisma.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      await memberPrivacy(tx, roomId, userId);
      const row = await tx.delegationCard.findUnique({
        where: { roomId_userId: { roomId, userId } },
      });
      if (!row?.manualOwnerId) return;
      if (row.validUntil) {
        await tx.delegationCard.update({
          where: { roomId_userId: { roomId, userId } },
          data: {
            manualOwnerId: null,
            manualVersion: null,
            manualPublicPart: Prisma.DbNull,
            manualPrivatePart: Prisma.DbNull,
            updatedAt: row.updatedAt,
          },
        });
      } else {
        await tx.delegationCard.delete({ where: { roomId_userId: { roomId, userId } } });
      }
    });
  }

  private manualParts(parts: { public: PublicCard<null>; private: PrivateCard<null> }) {
    return {
      manualPublicPart: parts.public as unknown as Prisma.InputJsonValue,
      manualPrivatePart: parts.private as unknown as Prisma.InputJsonValue,
    };
  }

  /** Delete expired cards (FR-005). Returns how many were deleted. */
  async purgeExpired(): Promise<number> {
    try {
      const now = this.clock.now();
      const where = { validUntil: { lte: now } };
      const [deleted, cleared] = await this.prisma.$transaction([
        this.prisma.delegationCard.deleteMany({ where: { ...where, manualOwnerId: null } }),
        this.prisma.delegationCard.updateMany({
          where: { ...where, manualOwnerId: { not: null } },
          data: { validUntil: null, publicPart: {}, privatePart: {} },
        }),
      ]);
      return deleted.count + cleared.count;
    } catch {
      this.logger.error(JSON.stringify({ event: 'cards.purge_failed' }));
      return 0;
    }
  }

  private refusalOf(input: CardUpdateInput, now: Date): CardRefusal | null {
    if (input.card.room_id !== input.room_id) return 'room_mismatch';
    const until = Date.parse(input.card.valid_until);
    if (until <= now.getTime()) return 'expired';
    if (until - now.getTime() > MAX_CARD_VALIDITY_MS) return 'validity_too_long';
    return null;
  }

  private store(
    tx: Prisma.TransactionClient,
    roomId: string,
    userId: string,
    parts: { public: PublicCard; private: PrivateCard },
    validUntil: Date,
  ) {
    const data = {
      publicPart: parts.public as unknown as Prisma.InputJsonValue,
      privatePart: parts.private as unknown as Prisma.InputJsonValue,
      validUntil,
    };
    return tx.delegationCard.upsert({
      where: { roomId_userId: { roomId, userId } },
      create: { roomId, userId, ...data },
      update: data,
      select: { updatedAt: true },
    });
  }

  /** Ids, result code and field names only (spec 014 로그). */
  private log(
    roomId: string,
    userId: string,
    result: string,
    names?: { public: string[]; private: string[] },
  ) {
    this.logger.log(
      JSON.stringify({
        event: 'cards.update',
        room_id: roomId,
        user_id: userId,
        result,
        ...(names ? { public_fields: names.public, private_fields: names.private } : {}),
      }),
    );
  }
}
