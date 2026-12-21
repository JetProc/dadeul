import {
  filterForScope,
  isCardExpired,
  type OutputContext,
  type PrivateCard,
  parseRoomPrivacySettings,
  resolveScope,
} from '@dadeul/privacy-guard';
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Other-room messages the filter compares against: newest 20 per room (spec 011 D-15). */
export const OTHER_ROOM_MESSAGE_LIMIT = 20;
/** ...and only those from the last 7 days (D-15). */
export const OTHER_ROOM_WINDOW_DAYS = 7;
const WINDOW_MS = OTHER_ROOM_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/** The speaker whose message is checked. */
export interface Speaker {
  roomId: string;
  ownerId: string;
}

export interface BuiltContext {
  context: OutputContext;
  /** The owner's card in this room has expired (D-16: a proxy must not speak). */
  cardExpired: boolean;
}

/**
 * Builds the output filter's context from data the server has checked itself (spec 011 FR-004):
 * - `card`: the private part of the speaker's owner's unexpired card in this room only.
 * - `otherRoomTexts`: messages from the owner's other rooms, narrowed by what the owner's agent
 *   may read there (visibility scope), then the newest 20 per room within 7 days (D-15).
 * - `allow`: server messages already shown in this room.
 */
@Injectable()
export class OutputContextBuilder {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async build(speaker: Speaker): Promise<BuiltContext> {
    const now = this.clock.now();
    const [card, otherRoomTexts, allow] = await Promise.all([
      this.prisma.delegationCard.findUnique({
        where: { roomId_userId: { roomId: speaker.roomId, userId: speaker.ownerId } },
        select: { privatePart: true, validUntil: true },
      }),
      this.otherRoomTexts(speaker, now),
      this.roomPublicTexts(speaker.roomId),
    ]);
    const context: OutputContext = { otherRoomTexts, allow };
    if (!card?.validUntil) return { context, cardExpired: false };
    if (isCardExpired({ valid_until: card.validUntil.toISOString() }, now)) {
      return { context, cardExpired: true };
    }
    context.card = card.privatePart as unknown as PrivateCard;
    return { context, cardExpired: false };
  }

  private async otherRoomTexts(speaker: Speaker, now: Date): Promise<string[]> {
    const memberships = await this.prisma.roomMember.findMany({
      where: { userId: speaker.ownerId, roomId: { not: speaker.roomId } },
      select: {
        roomId: true,
        privacy: true,
        room: { select: { fullRoomForbidden: true } },
      },
    });
    const since = new Date(now.getTime() - WINDOW_MS);
    // Agents have no ids of their own yet; mentioning the owner is what counts.
    const owner = { userId: speaker.ownerId, agentId: speaker.ownerId };
    const perRoom = await Promise.all(
      memberships.map(async ({ roomId, privacy, room }) => {
        const settings = parseRoomPrivacySettings({
          ...(privacy ?? {}),
          fullRoomConsentAt: privacy?.fullRoomConsentAt?.toISOString() ?? null,
        });
        const scope = resolveScope(settings, {
          fullRoomForbidden: room.fullRoomForbidden,
        });
        const rows = await this.prisma.message.findMany({
          where: {
            roomId,
            createdAt: { gt: since },
            ...(scope === 'full_room'
              ? {}
              : scope === 'mentions'
                ? { mentions: { has: speaker.ownerId } }
                : {
                    OR: [
                      { kind: { in: ['request', 'vote', 'confirmation', 'system'] } },
                      { mentions: { has: speaker.ownerId } },
                      { mentionAll: true },
                    ],
                  }),
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: OTHER_ROOM_MESSAGE_LIMIT,
          select: { text: true, kind: true, mentions: true, mentionAll: true },
        });
        // Same rule again in code, so the query cannot widen what the scope allows.
        return filterForScope(rows, scope, owner).map((m) => m.text);
      }),
    );
    return perRoom.flat();
  }

  private async roomPublicTexts(roomId: string): Promise<string[]> {
    const rows = await this.prisma.message.findMany({
      where: { roomId, authorKind: 'system' },
      select: { text: true },
    });
    return rows.map((r) => r.text);
  }
}
