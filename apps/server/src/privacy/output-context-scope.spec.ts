import { describe, expect, it } from 'vitest';
import type { Clock } from '../common/clock.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { OutputContextBuilder } from './output-context.js';

const now = new Date('2026-12-18T00:00:00Z');
const clock: Clock = { now: () => now };
const levels = { time: 'availability', location: 'station', budget: 'none', food: 'none' };

interface FixtureMessage {
  id: string;
  roomId: string;
  text: string;
  kind: string;
  mentions: string[];
}
const otherMessages: FixtureMessage[] = [
  { id: 'm1', roomId: 'other', text: '시스템 공지', kind: 'system', mentions: [] },
  { id: 'm2', roomId: 'other', text: '투표 카드', kind: 'vote', mentions: [] },
  { id: 'm3', roomId: 'other', text: '일반 대화', kind: 'chat', mentions: [] },
  { id: 'm4', roomId: 'other', text: '멘션된 대화', kind: 'chat', mentions: ['owner'] },
];

function builderFor(
  privacy: { scope: string; fullRoomConsentAt: Date | null; levels: typeof levels } | null,
  fullRoomForbidden = false,
) {
  const prisma = {
    delegationCard: { findUnique: async () => null },
    roomMember: {
      findMany: async () => [
        {
          roomId: 'other',
          privacy: privacy ? { ...privacy, levels } : null,
          room: { fullRoomForbidden },
        },
      ],
    },
    message: {
      findMany: async (args: {
        where: {
          roomId: string;
          kind?: { in: string[] };
          mentions?: { has: string };
          OR?: [{ kind: { in: string[] } }, { mentions: { has: string } }];
        };
        take?: number;
      }) => {
        if (args.where.roomId === 'here') return [];
        return otherMessages
          .filter((m) => {
            if (args.where.kind?.in && !args.where.kind.in.includes(m.kind)) return false;
            if (args.where.mentions?.has && !m.mentions.includes(args.where.mentions.has))
              return false;
            if (args.where.OR) {
              const kindOk = args.where.OR[0].kind.in.includes(m.kind);
              const mentionOk = m.mentions.includes(args.where.OR[1].mentions.has);
              if (!kindOk && !mentionOk) return false;
            }
            return true;
          })
          .slice(0, args.take)
          .map((m) => ({ text: m.text, kind: m.kind, mentions: m.mentions }));
      },
    },
  };
  return new OutputContextBuilder(prisma as unknown as PrismaService, clock);
}

const speaker = { roomId: 'here', ownerId: 'owner' };
const scopeDefaults = { levels };

describe('OutputContextBuilder other-room privacy scope (spec 010/011)', () => {
  it('uses the owner’s stored mentions scope in another room', async () => {
    const builder = builderFor({ ...scopeDefaults, scope: 'mentions', fullRoomConsentAt: null });
    const { context } = await builder.build(speaker);
    expect(context.otherRoomTexts).toEqual(['멘션된 대화']);
  });

  it('uses full_room only when the owner consented and the room owner allows it', async () => {
    const builder = builderFor({
      ...scopeDefaults,
      scope: 'full_room',
      fullRoomConsentAt: now,
    });
    const { context } = await builder.build(speaker);
    expect(context.otherRoomTexts).toEqual([
      '시스템 공지',
      '투표 카드',
      '일반 대화',
      '멘션된 대화',
    ]);
  });

  it('falls back to schedule_signals when the room owner forbids full_room', async () => {
    const builder = builderFor(
      { ...scopeDefaults, scope: 'full_room', fullRoomConsentAt: now },
      true,
    );
    const { context } = await builder.build(speaker);
    expect(context.otherRoomTexts).toEqual(['시스템 공지', '투표 카드', '멘션된 대화']);
  });

  it('falls back to the default scope for missing or corrupt stored settings', async () => {
    const builder = builderFor(null);
    const { context } = await builder.build(speaker);
    expect(context.otherRoomTexts).toEqual(['시스템 공지', '투표 카드', '멘션된 대화']);
  });
});
