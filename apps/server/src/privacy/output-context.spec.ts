import { Test } from '@nestjs/testing';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  OTHER_ROOM_MESSAGE_LIMIT,
  OTHER_ROOM_WINDOW_DAYS,
  OutputContextBuilder,
} from './output-context.js';

// All personal data here is made up. Needs a database, like the e2e specs.

const DAY_MS = 24 * 60 * 60 * 1000;
const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)('OutputContextBuilder (database, spec 011 US3)', () => {
  let prisma: PrismaService;
  let builder: OutputContextBuilder;
  const now = new Date();
  const clock: Clock = { now: () => now };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [PrismaService, OutputContextBuilder, { provide: CLOCK, useValue: clock }],
    }).compile();
    prisma = moduleRef.get(PrismaService);
    builder = moduleRef.get(OutputContextBuilder);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const tag = () => Math.random().toString(36).slice(2, 10);

  async function user() {
    return prisma.user.create({ data: { displayName: `합성-${tag()}` } });
  }

  async function room(...userIds: string[]) {
    return prisma.room.create({
      data: {
        name: '합성 방',
        inviteCode: `code-${tag()}`,
        members: { create: userIds.map((userId) => ({ userId })) },
      },
    });
  }

  async function card(roomId: string, userId: string, privatePart: object, validMs = DAY_MS) {
    await prisma.delegationCard.create({
      data: {
        roomId,
        userId,
        publicPart: {},
        privatePart: privatePart as Prisma.InputJsonValue,
        validUntil: new Date(now.getTime() + validMs),
      },
    });
  }

  it("US3.1 uses only the speaker owner's card in this room", async () => {
    const [a, b] = [await user(), await user()];
    const here = await room(a.id, b.id);
    const there = await room(a.id);
    await card(here.id, a.id, { room_id: here.id, budget: { per_person_max: 40000 } });
    await card(here.id, b.id, { room_id: here.id, budget: { per_person_max: 55000 } });
    await card(there.id, a.id, { room_id: there.id, budget: { per_person_max: 77000 } });
    const { context, cardExpired } = await builder.build({ roomId: here.id, ownerId: a.id });
    expect(cardExpired).toBe(false);
    expect(context.card).toEqual({ room_id: here.id, budget: { per_person_max: 40000 } });
    expect(JSON.stringify(context)).not.toMatch(/55000|77000/);
  });

  it('US3.2 leaves out an expired card and says so', async () => {
    const a = await user();
    const here = await room(a.id);
    await card(here.id, a.id, { room_id: here.id, budget: { per_person_max: 40000 } }, -1);
    const { context, cardExpired } = await builder.build({ roomId: here.id, ownerId: a.id });
    expect(cardExpired).toBe(true);
    expect(context.card).toBeUndefined();
  });

  it('US3.3 takes the newest 20 visible messages per other room within 7 days, not this room', async () => {
    const [a, b] = [await user(), await user()];
    const here = await room(a.id);
    const there = await room(a.id, b.id);
    const notMine = await room(b.id);
    const at = (msAgo: number) => new Date(now.getTime() - msAgo);
    const rows: Prisma.MessageCreateManyInput[] = [];
    for (let i = 0; i < OTHER_ROOM_MESSAGE_LIMIT + 1; i++) {
      rows.push({
        roomId: there.id,
        authorKind: 'system',
        kind: 'system',
        text: `알림-${i}`,
        createdAt: at((i + 1) * 60 * 1000),
      });
    }
    rows.push(
      {
        roomId: there.id,
        userId: b.id,
        authorKind: 'human',
        kind: 'chat',
        text: '멘션-오래됨',
        mentions: [a.id],
        createdAt: at(OTHER_ROOM_WINDOW_DAYS * DAY_MS + 1000),
      },
      {
        roomId: there.id,
        userId: b.id,
        authorKind: 'human',
        kind: 'chat',
        text: '잡담-범위밖',
        createdAt: at(1000),
      },
      {
        roomId: here.id,
        authorKind: 'system',
        kind: 'system',
        text: '이 방 알림',
        createdAt: at(1000),
      },
      {
        roomId: notMine.id,
        authorKind: 'system',
        kind: 'system',
        text: '남의 방',
        createdAt: at(1000),
      },
    );
    await prisma.message.createMany({ data: rows });

    const { context } = await builder.build({ roomId: here.id, ownerId: a.id });
    const texts = context.otherRoomTexts ?? [];
    expect(texts).toHaveLength(OTHER_ROOM_MESSAGE_LIMIT);
    expect(texts).toContain('알림-0');
    expect(texts).toContain(`알림-${OTHER_ROOM_MESSAGE_LIMIT - 1}`);
    expect(texts).not.toContain(`알림-${OTHER_ROOM_MESSAGE_LIMIT}`);
    for (const t of ['멘션-오래됨', '잡담-범위밖', '이 방 알림', '남의 방']) {
      expect(texts).not.toContain(t);
    }
  });

  it("US3.4 lists this room's server messages as allowed, so they are not card disclosures", async () => {
    const a = await user();
    const here = await room(a.id);
    await card(here.id, a.id, { room_id: here.id, origin: { station: '가상역' } });
    await prisma.message.create({
      data: {
        roomId: here.id,
        authorKind: 'system',
        kind: 'system',
        text: '장소 후보: 가상역 근처',
      },
    });
    const { context } = await builder.build({ roomId: here.id, ownerId: a.id });
    expect(context.allow).toEqual(['장소 후보: 가상역 근처']);
    const { checkOutput } = await import('@dadeul/privacy-guard');
    expect(checkOutput('가상역에서 봬요', context).action).toBe('allow');
  });

  it('uses the stored narrower visibility scope of another room (010, 011 D-15)', async () => {
    const [a, b] = [await user(), await user()];
    const here = await room(a.id);
    const there = await room(a.id, b.id);
    await prisma.roomPrivacySetting.create({
      data: {
        roomId: there.id,
        userId: a.id,
        scope: 'mentions',
        levels: { time: 'availability', location: 'station', budget: 'none', food: 'none' },
      },
    });
    await prisma.message.createMany({
      data: [
        {
          roomId: there.id,
          authorKind: 'system',
          kind: 'system',
          text: '일정 소식',
          createdAt: now,
        },
        {
          roomId: there.id,
          userId: b.id,
          authorKind: 'human',
          kind: 'chat',
          text: '멘션 대화',
          mentions: [a.id],
          createdAt: now,
        },
      ],
    });
    const { context } = await builder.build({ roomId: here.id, ownerId: a.id });
    expect(context.otherRoomTexts).toEqual(['멘션 대화']);
  });

  it('does not widen to full_room when the other room forbids it (010)', async () => {
    const [a, b] = [await user(), await user()];
    const here = await room(a.id);
    const there = await room(a.id, b.id);
    await prisma.room.update({ where: { id: there.id }, data: { fullRoomForbidden: true } });
    await prisma.roomPrivacySetting.create({
      data: {
        roomId: there.id,
        userId: a.id,
        scope: 'full_room',
        fullRoomConsentAt: now,
        levels: { time: 'availability', location: 'station', budget: 'none', food: 'none' },
      },
    });
    await prisma.message.createMany({
      data: [
        {
          roomId: there.id,
          authorKind: 'system',
          kind: 'system',
          text: '일정 소식',
          createdAt: now,
        },
        {
          roomId: there.id,
          userId: b.id,
          authorKind: 'human',
          kind: 'chat',
          text: '일반 잡담',
          createdAt: now,
        },
      ],
    });
    const { context } = await builder.build({ roomId: here.id, ownerId: a.id });
    expect(context.otherRoomTexts).toEqual(['일정 소식']);
  });

  it('includes an @모두 question from another room in schedule_signals but not ordinary chat or mentions scope (spec 036)', async () => {
    const [a, b] = [await user(), await user()];
    const here = await room(a.id);
    const there = await room(a.id, b.id);
    const question = '토요일 저녁 일곱 시에 가상호프에서 만나기로 확정했어요';
    const ordinary = '오늘 날씨가 참 좋네요 산책할까요';
    await prisma.message.createMany({
      data: [
        {
          roomId: there.id,
          userId: b.id,
          authorKind: 'human',
          kind: 'chat',
          text: question,
          mentions: [],
          mentionAll: true,
          createdAt: now,
        },
        {
          roomId: there.id,
          userId: b.id,
          authorKind: 'human',
          kind: 'chat',
          text: ordinary,
          mentions: [],
          createdAt: now,
        },
      ],
    });
    const schedule = await builder.build({ roomId: here.id, ownerId: a.id });
    expect(schedule.context.otherRoomTexts).toEqual([question]);
    expect(schedule.context.otherRoomTexts).not.toContain(ordinary);

    await prisma.roomPrivacySetting.create({
      data: {
        roomId: there.id,
        userId: a.id,
        scope: 'mentions',
        levels: { time: 'availability', location: 'station', budget: 'none', food: 'none' },
      },
    });
    const mentionsOnly = await builder.build({ roomId: here.id, ownerId: a.id });
    expect(mentionsOnly.context.otherRoomTexts).toEqual([]);
  });
});
