import type { ChatMessage } from '@dadeul/room-protocol';
import request from 'supertest';
import { AiGuardService } from '../src/ai-guard/ai-guard.service.js';
import { CardsService } from '../src/cards/cards.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PrivacySettingsService } from '../src/privacy/privacy-settings.service.js';
import { ProxyRuntime } from '../src/proxy/proxy-runtime.js';
import {
  purgeSituationCardAttempts,
  reserveSituationCardAttempt,
} from '../src/situation-card/answer-quota.js';
import {
  createTestApp,
  FakeClock,
  hasDatabase,
  signIn,
  signInConnected,
  type TestApp,
  twoUsersThreeRooms,
  uniqueEmail,
} from './helpers.js';

describe.skipIf(!hasDatabase)('situation card free attempts', () => {
  const db = new PrismaService();
  let owner: string;

  beforeAll(async () => {
    owner = (await db.user.create({ data: {} })).id;
  });

  afterAll(async () => {
    await db.user.deleteMany({ where: { id: owner } });
    await db.$disconnect();
  });

  it('serializes the tenth attempt across rooms and deduplicates before the limit check', async () => {
    const beforeMidnight = () => new Date('2026-12-26T14:59:59Z');
    const midnight = () => new Date('2026-12-26T15:00:00Z');
    for (let index = 0; index < 9; index += 1) {
      expect(await reserveSituationCardAttempt(db, owner, `prior-${index}`, beforeMidnight)).toBe(
        'reserved',
      );
    }
    const requests = ['first-room', 'second-room'];
    const outcomes = await Promise.all(
      requests.map((id) => reserveSituationCardAttempt(db, owner, id, beforeMidnight)),
    );
    expect(outcomes.sort()).toEqual(['limit', 'reserved']);
    expect(await reserveSituationCardAttempt(db, owner, 'prior-0', beforeMidnight)).toBe(
      'duplicate',
    );
    expect(await reserveSituationCardAttempt(db, owner, 'next-day', midnight)).toBe('reserved');
    await purgeSituationCardAttempts(db, midnight());
    expect(await db.situationCardAttempt.count({ where: { userId: owner } })).toBe(1);
  });
});

describe.skipIf(!hasDatabase)('manual situation card storage', () => {
  const clock = new FakeClock();
  let t: TestApp;
  let db: PrismaService;

  beforeAll(async () => {
    t = await createTestApp(undefined, { clock, proxyModel: null, guardProvider: null });
    db = t.app.get(PrismaService);
  });

  afterAll(async () => {
    await t.app.close();
  });

  it('stores all five card fields under the owner, and permits widening only on explicit card save', async () => {
    const { a, b, rooms } = await twoUsersThreeRooms(t);
    const http = request(t.app.getHttpServer());
    const path = (room: string) => `/rooms/${room}/cards/mine`;
    const card = {
      availability: [{ start: '2026-12-26T14:00Z', end: '2026-12-26T15:00Z', status: 'free' }],
      food: { avoid: ['합성 음식'], like: [] },
      tastes: { like: ['산책'], dislike: [] },
      routines: [{ start: '19:00', end: '21:00', label: '합성 일정' }],
      remember: [{ text: '합성 준비물' }],
    };
    await http.put(path(rooms.shared)).send(card).expect(401);
    await http.get(path(rooms.onlyA)).auth(b.token, { type: 'bearer' }).expect(403);
    await http.put(path(rooms.onlyA)).auth(b.token, { type: 'bearer' }).send(card).expect(403);
    const own = () => http.get(path(rooms.shared)).auth(a.token, { type: 'bearer' });
    const save = (input: object) =>
      http.put(path(rooms.shared)).auth(a.token, { type: 'bearer' }).send(input);
    await save({}).expect(400);
    await save({ ...card, valid_until: '2026-12-26T15:00Z' }).expect(400);
    await save(card).expect(204);
    expect((await own().expect('Cache-Control', 'no-store')).body).toMatchObject({ card });
    expect((await own()).body.public).toEqual({
      room_id: rooms.shared,
      valid_until: null,
      availability: card.availability,
    });
    const row = await db.delegationCard.findUniqueOrThrow({
      where: { roomId_userId: { roomId: rooms.shared, userId: a.userId } },
    });
    expect(row.validUntil).toBeNull();
    expect(row.publicPart).toEqual({});
    expect(row.manualPrivatePart).toMatchObject({ food: card.food, remember: card.remember });
    expect(
      (await http.get(path(rooms.shared)).auth(b.token, { type: 'bearer' })).body.card,
    ).toBeNull();

    const defaults = { time: 'availability', location: 'station', budget: 'none', food: 'none' };
    const levels = (remember: 'shared' | 'none') =>
      http
        .post(`/rooms/${rooms.shared}/privacy`)
        .auth(a.token, { type: 'bearer' })
        .send({ levels: { ...defaults, remember } })
        .expect(200);
    await levels('shared');
    expect((await own()).body.public.remember).toBeUndefined();
    await save(card).expect(204);
    expect((await own()).body.public.remember).toEqual(card.remember);
    await levels('none');
    expect((await own()).body.public.remember).toBeUndefined();
    await save({ food: card.food }).expect(204);
    expect((await own()).body.card).toEqual({ food: card.food });
  });

  it('US4.6 keeps delegated expansions pending in a mixed card until a fresh update', async () => {
    const { a, b, rooms } = await twoUsersThreeRooms(t);
    const http = request(t.app.getHttpServer());
    const cards = t.app.get(CardsService);
    const delegated = {
      remember: [{ text: '위임 준비물' }],
      routines: [{ start: '19:00', end: '20:00', label: '비공개 리듬 이름' }],
      tastes: { like: ['위임 취향'], dislike: [] },
    };
    const manual = { remember: [{ text: '수동 준비물' }] };
    const update = (roomId: string) =>
      cards.update(a.userId, {
        room_id: roomId,
        card: {
          ...delegated,
          room_id: roomId,
          valid_until: new Date(clock.now().getTime() + 60_000).toISOString(),
        },
      });
    const levels = (
      remember: 'none' | 'shared',
      routines: 'none' | 'summary',
      tastes: 'none' | 'preferences',
    ) =>
      http
        .post(`/rooms/${rooms.shared}/privacy`)
        .auth(a.token, { type: 'bearer' })
        .send({
          levels: {
            time: 'availability',
            location: 'station',
            food: 'none',
            budget: 'none',
            remember,
            routines,
            tastes,
          },
        })
        .expect(200);
    const read = async (roomId = rooms.shared, token = b.token) => {
      const response = await http
        .get(`/rooms/${roomId}/cards`)
        .auth(token, { type: 'bearer' })
        .expect(200);
      return response.body.cards[0].public;
    };
    const hidden = async () =>
      expect(await read()).not.toMatchObject({ remember: delegated.remember });
    await update(rooms.shared);
    await update(rooms.onlyA);
    await cards.saveManual(a.userId, rooms.shared, manual);
    await levels('shared', 'summary', 'preferences');
    await hidden();
    expect(await read()).not.toHaveProperty('routines');
    expect(await read()).not.toHaveProperty('tastes');

    await update(rooms.shared);
    expect(await read()).toMatchObject({
      remember: delegated.remember,
      routines: [{ start: '19:00', end: '20:00' }],
      tastes: delegated.tastes,
    });
    expect(JSON.stringify(await read())).not.toContain('비공개 리듬 이름');
    await levels('none', 'none', 'none');
    await hidden();
    expect(await read()).not.toHaveProperty('routines');
    expect(await read()).not.toHaveProperty('tastes');
    await levels('shared', 'summary', 'preferences');
    await hidden();
    expect(await read()).not.toHaveProperty('routines');
    expect(await read()).not.toHaveProperty('tastes');
    expect(await read(rooms.onlyA, a.token)).not.toHaveProperty('remember');
    expect((await cards.readManual(a.userId, rooms.shared)).card).toEqual(manual);
  });

  it('keeps manual cards out of the legacy proxy and denies unauthorized room posting', async () => {
    const { a, b, rooms } = await twoUsersThreeRooms(t);
    const sentinel = '합성 비공개 읽기 값';
    await t.app.get(CardsService).saveManual(b.userId, rooms.shared, {
      remember: [{ text: sentinel }],
    });
    const guard = await t.app.get(AiGuardService).checkOutput({
      path: 'proxy',
      roomId: rooms.shared,
      ownerId: b.userId,
      text: sentinel,
    });
    expect(guard).toMatchObject({ verdict: 'block', stage: 'rules' });
    const posted = await t.app.get(MessagesService).post({
      roomId: rooms.shared,
      userId: a.userId,
      authorKind: 'human',
      text: '기억해 둘 일이 있어?',
      mentions: [b.userId],
    });
    if (posted.status !== 'posted') throw new Error('Expected human message');
    await t.app.get(ProxyRuntime).onHumanMessage(posted.message as ChatMessage);
    expect(await db.message.count({ where: { roomId: rooms.shared } })).toBe(1);
    expect(await db.situationCardAttempt.count({ where: { userId: b.userId } })).toBe(0);
  });

  it('041 publishes fixed R1 and R3 verdicts only for explicit dates or weekday windows', async () => {
    const { a, b, rooms } = await twoUsersThreeRooms(t);
    const roomId = rooms.shared;
    await t.app.get(CardsService).saveManual(b.userId, roomId, {
      availability: [{ start: '2026-12-26T09:00Z', end: '2026-12-26T11:00Z', status: 'free' }],
      busy_reasons: [
        { start: '2026-12-26T10:00Z', end: '2026-12-26T11:00Z', title: '합성 일정 제목' },
      ],
      routines: [{ days: [5], start: '23:00', end: '01:00', label: '합성 리듬 이름' }],
    });
    const messages = t.app.get(MessagesService);
    const ask = async (text: string) => {
      const q = await messages.post({
        roomId,
        userId: a.userId,
        text,
        mentions: [b.userId],
        authorKind: 'human',
      });
      if (q.status !== 'posted') throw new Error('Expected a posted question');
      await t.app.get(ProxyRuntime).onHumanMessage(q.message);
      return db.message.findFirst({
        where: { roomId, replyToId: q.message.id },
        select: { text: true },
      });
    };
    expect(await ask('한국 시간 2026-12-26 18:00부터 19:00까지 돼?')).toEqual({
      text: '가능해요.',
    });
    expect(await ask('한국 시간 2026-12-26 19:00부터 20:00까지 돼?')).toEqual({
      text: '어려워요.',
    });
    expect(await ask('한국 시간 2026-12-26 20:00부터 21:00까지 돼?')).toEqual({
      text: '확인이 필요해요.',
    });
    // Private routines never answer in the room (spec 055); public ones do.
    expect(await ask('토요일 00:00부터 00:30까지 생활 리듬 괜찮아?')).toBeNull();
    await t.app.get(PrivacySettingsService).change(b.userId, roomId, {
      levels: {
        time: 'availability',
        location: 'station',
        budget: 'none',
        food: 'none',
        routines: 'summary',
      },
    });
    await t.app.get(CardsService).saveManual(b.userId, roomId, {
      routines: [{ days: [5], start: '23:00', end: '01:00', label: '합성 리듬 이름' }],
    });
    expect(await ask('토요일 00:00부터 00:30까지 생활 리듬 괜찮아?')).toEqual({
      text: '어려워요.',
    });
    expect(await ask('토요일 01:00부터 01:30까지 생활 리듬 괜찮아?')).toEqual({
      text: '가능해요.',
    });
    expect(await ask('토요일 01:30부터 01:30까지 생활 리듬 괜찮아?')).toBeNull();
    expect(await ask('한국 시간 2026-02-30 18:00부터 19:00까지 돼?')).toBeNull();
    expect(await ask('토요일 저녁 돼?')).toBeNull();
    expect(await ask('한국 시간 2026-12-26 18:00부터 19:00까지 예약해 줘')).toBeNull();
    expect(await db.situationCardAttempt.count({ where: { userId: b.userId } })).toBe(0);
  });

  it('T055 answers alike whether or not another member keeps the asked word private', async () => {
    const word = '합성마라';
    const seen = async (hide: (userId: string, roomId: string) => Promise<unknown>) => {
      const { a, b, rooms } = await twoUsersThreeRooms(t);
      const roomId = rooms.shared;
      const levels = { time: 'none', location: 'none', budget: 'none', food: 'none' } as const;
      const owner = { ...levels, food: 'preferences' } as const;
      await t.app.get(PrivacySettingsService).change(b.userId, roomId, { levels: owner });
      await t.app
        .get(CardsService)
        .saveManual(b.userId, roomId, { food: { avoid: [word], like: ['합성두부'] } });
      const c = await signInConnected(t, uniqueEmail('hider'), '마바');
      await db.roomMember.create({ data: { roomId, userId: c.userId } });
      await t.app.get(PrivacySettingsService).change(c.userId, roomId, { levels });
      await hide(c.userId, roomId);
      const ask = async (text: string) => {
        const question = await t.app.get(MessagesService).post({
          roomId,
          userId: a.userId,
          text,
          mentions: [b.userId],
          authorKind: 'human',
        });
        if (question.status !== 'posted') throw new Error('Expected a posted question');
        await t.app.get(ProxyRuntime).onHumanMessage(question.message);
      };
      await ask(`${word} 먹을 수 있어?`);
      await ask('못 먹는 거 있어?');
      return (await db.message.findMany({ where: { roomId }, orderBy: { createdAt: 'asc' } })).map(
        ({ authorKind, kind, text }) => [authorKind, kind, text],
      );
    };
    const plain = await seen(async () => undefined);
    expect(plain.filter(([author]) => author !== 'human')).toEqual([
      ['proxy', 'chat', '어려워요.'],
      ['proxy', 'chat', `${word}는 못 먹어요.`],
    ]);
    // The word sits in another member's private card, then in their private memory.
    expect(
      await seen((userId, roomId) =>
        t.app.get(CardsService).saveManual(userId, roomId, { food: { avoid: [], like: [word] } }),
      ),
    ).toEqual(plain);
    expect(
      await seen((ownerId) =>
        db.memoryItem.create({
          data: {
            ownerId,
            category: 'food',
            publicField: 'none',
            fieldLevel: 'none',
            content: word,
            source: 'manual',
          },
        }),
      ),
    ).toEqual(plain);
  });

  it('clears only delegated values on expiry and removes manual values on account deletion', async () => {
    const { a, rooms } = await twoUsersThreeRooms(t);
    const http = request(t.app.getHttpServer());
    const path = `/rooms/${rooms.shared}/cards/mine`;
    const manual = { remember: [{ text: '준비물 메모' }] };
    const key = { roomId_userId: { roomId: rooms.shared, userId: a.userId } };
    await http.put(path).auth(a.token, { type: 'bearer' }).send(manual).expect(204);
    const until = new Date(clock.now().getTime() + 60_000);
    expect(
      await t.app.get(CardsService).update(a.userId, {
        room_id: rooms.shared,
        card: {
          room_id: rooms.shared,
          valid_until: until.toISOString(),
          food: { like: ['단기 값'], avoid: [] },
        },
      }),
    ).toMatchObject({ ok: true });
    expect(
      (await db.delegationCard.findUniqueOrThrow({ where: key })).manualPrivatePart,
    ).toMatchObject(manual);
    clock.advance(15 * 24 * 60 * 60 * 1000);
    await t.app.get(CardsService).purgeExpired();
    expect(await db.delegationCard.findUniqueOrThrow({ where: key })).toMatchObject({
      validUntil: null,
      publicPart: {},
      privatePart: {},
      manualPrivatePart: manual,
    });
    const refreshed = await signInConnected(t, a.email);
    expect((await http.get(path).auth(refreshed.token, { type: 'bearer' })).body.card).toEqual(
      manual,
    );
    await db.user.delete({ where: { id: a.userId } });
    expect(await db.delegationCard.findUnique({ where: key })).toBeNull();
  });
});
