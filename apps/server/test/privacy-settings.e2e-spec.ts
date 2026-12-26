import { readFileSync } from 'node:fs';
import { DEFAULT_DISCLOSURE_LEVELS } from '@dadeul/privacy-guard';
import request from 'supertest';
import { RealtimeService } from '../src/chat/realtime.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { isNarrowingOnly } from '../src/privacy/privacy-settings.service.js';
import {
  collect,
  connectChat,
  createTestApp,
  hasDatabase,
  signInConnected,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';

/** What the server returns for an unchanged room, and what the web screen sends back for it. */
const roundTrip = JSON.parse(
  readFileSync(
    new URL('../../../packages/room-protocol/fixtures/room-privacy.json', import.meta.url),
    'utf8',
  ),
);

it('refuses to classify an unknown disclosure level as narrowing', () => {
  const current = { levels: DEFAULT_DISCLOSURE_LEVELS, scope: 'mentions' } as const;
  expect(isNarrowingOnly(current, { levels: { time: 'unknown' as never } })).toBe(false);
});
describe.skipIf(!hasDatabase)('room privacy', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.app.close();
  });
  async function setup() {
    const {
      a,
      b,
      rooms: { shared: id, onlyA },
    } = await twoUsersThreeRooms(t);
    const http = request(t.app.getHttpServer());
    const api = ({ token }: typeof a) => ({
      get: (room = id) => http.get(`/rooms/${room}/privacy`).auth(token, { type: 'bearer' }),
      post: (body: object, path = 'privacy') =>
        http.post(`/rooms/${id}/${path}`).auth(token, { type: 'bearer' }).send(body),
      ban: (fullRoomForbidden: boolean) =>
        http
          .post(`/rooms/${id}/policy`)
          .auth(token, { type: 'bearer' })
          .send({ fullRoomForbidden }),
    });
    return { a, b, id, onlyA, api, A: api(a), B: api(b), db: t.app.get(PrismaService) };
  }
  const full = { scope: 'full_room', consent: true };
  it.each([
    ['a new room', undefined],
    [
      'a room saved before later levels existed',
      { time: 'availability', location: 'station', budget: 'none', food: 'none' },
    ],
  ])('accepts what the web screen sends back for %s (FR-006)', async (_, levels) => {
    const { A, a, id, db } = await setup();
    if (levels)
      await db.roomPrivacySetting.create({
        data: { roomId: id, userId: a.userId, scope: 'schedule_signals', levels },
      });
    // A new level fails here first: add it to the fixture, then the web test shows what is sent.
    expect((await A.get().expect(200)).body).toEqual(roundTrip.response);
    expect((await A.post(roundTrip.save).expect(200)).body).toEqual({
      ...roundTrip.response,
      levels: { ...roundTrip.response.levels, ...roundTrip.save.levels },
    });
  });
  it('allows legacy room saves only when every level stays equal or narrows', async () => {
    const { A } = await setup();
    const levels = {
      time: 'none',
      location: 'none',
      food: 'none',
      budget: 'none',
      tastes: 'none',
      remember: 'none',
      routines: 'none',
    };
    await A.post({ levels }).expect(200);
    await A.post({ levels }).expect(200);
    await A.post({ levels, ...full }).expect(409);
    await A.post({ levels: { time: 'availability' } }).expect(409);
    await A.post({ levels: { ...levels, food: 'preferences' } }).expect(409);
    expect((await A.get()).body.levels).toMatchObject(levels);
  });
  it('preserves a later withdrawal and rejects stale edits atomically', async () => {
    const { A, a, id, db } = await setup();
    const first = (await A.get().expect(200)).body;
    await A.post({ levels: { time: 'none' }, scope: 'mentions' }).expect(200);
    await A.post(roundTrip.save).expect(200);
    const { time, location, budget, food, tastes, routines, remember } = first.levels;
    await A.post({ levels: { time, location, budget, food, tastes, routines, remember } }).expect(
      409,
    );
    await A.post({
      levels: { time: 'details', location: 'none' },
      expectedLevels: { time: first.levels.time, location: first.levels.location },
    }).expect(409);
    await A.post({ ...full, expectedScope: first.scope }).expect(409);
    expect((await A.get()).body).toMatchObject({
      levels: { time: 'none', budget: 'amount', location: 'station' },
      scope: 'mentions',
      fullRoomConsentAt: null,
    });
    const row = await db.roomPrivacySetting.findUniqueOrThrow({
      where: { roomId_userId: { roomId: id, userId: a.userId } },
    });
    expect(row.aiConfirmedItems).toEqual([]);
  });
  it('accepts what the web screen sends only while the owner context is on (040 US11.2)', async () => {
    const { A } = await setup();
    await A.post(roundTrip.saveWithSharedMemories).expect(400);
    process.env.AI_OWNER_CONTEXT_ENABLED = '1';
    try {
      expect((await A.get().expect(200)).body).toEqual(roundTrip.response);
      const levels = { ...roundTrip.response.levels };
      for (const save of [roundTrip.save, roundTrip.saveWithSharedMemories]) {
        Object.assign(levels, save.levels);
        expect((await A.post(save).expect(200)).body).toEqual({ ...roundTrip.response, levels });
      }
    } finally {
      delete process.env.AI_OWNER_CONTEXT_ENABLED;
    }
  });
  it('defaults, corrupt rows, isolation and both cascades', async () => {
    const { A, B, a, id, onlyA, db } = await setup();
    const levels = { time: 'availability', location: 'station', budget: 'none', food: 'none' };
    expect((await A.get().expect(200)).body).toMatchObject({
      levels,
      scope: 'schedule_signals',
      fullRoomConsentAt: null,
    });
    await B.get(onlyA).expect(403);
    await B.post({ userId: a.userId, scope: 'mentions' }).expect(400);
    await db.roomPrivacySetting.create({
      data: {
        roomId: id,
        userId: a.userId,
        scope: 'full_room',
        levels: { time: 'bad', budget: 'amount' },
      },
    });
    expect((await A.get()).body).toMatchObject({
      scope: 'schedule_signals',
      levels: { ...levels, budget: 'amount' },
    });
    await B.post({ levels: { ...levels, time: 'none' } }).expect(200);
    expect((await B.get()).body.levels.time).toBe('none');
    await A.post({}, 'leave').expect(204);
    expect(await db.roomPrivacySetting.count({ where: { roomId: id } })).toBe(1);
    await db.room.delete({ where: { id } });
    expect(await db.roomPrivacySetting.count({ where: { roomId: id } })).toBe(0);
  });
  it('notifies both sockets once per activation and erases consent', async () => {
    const { A, B, a, b, id, db } = await setup();
    const sockets = await Promise.all([a, b].map((u) => connectChat(t.url, u.token)));
    try {
      const inbox = sockets.map((s) => collect(s, 'message.new'));
      expect((await B.post({ scope: 'full_room' }).expect(400)).body.message).toBe(
        'consent_required',
      );
      await Promise.all([B.post(full).expect(200), B.post(full).expect(200)]);
      await B.post(full).expect(200);
      await vi.waitFor(() =>
        expect(inbox[0]).toEqual([
          expect.objectContaining({
            kind: 'system',
            author_kind: 'system',
            text: expect.stringContaining('다라'),
          }),
        ]),
      );
      expect(inbox[1]).toEqual(inbox[0]);
      await B.post({ scope: 'mentions' }).expect(200);
      expect((await B.get()).body.fullRoomConsentAt).toBeNull();
      await B.post({ scope: 'full_room' }).expect(400);
      await B.ban(true).expect(403);
      await B.post(full).expect(200);
      await A.ban(true).expect(200);
      expect((await B.post(full).expect(400)).body.message).toBe('full_room_forbidden');
      await A.ban(false).expect(200);
      expect((await B.get()).body).toMatchObject({
        scope: 'schedule_signals',
        fullRoomConsentAt: null,
      });
      expect(await db.message.count({ where: { roomId: id } })).toBe(2);
    } finally {
      for (const s of sockets) s.close();
    }
  });
  it('rejects unauthenticated access and fails closed on notification errors', async () => {
    const { A, id } = await setup();
    await request(t.app.getHttpServer()).get(`/rooms/${id}/privacy`).expect(401);
    const broadcast = vi
      .spyOn(t.app.get(RealtimeService), 'broadcast')
      .mockImplementationOnce(() => {
        throw new Error('synthetic dispatch failure');
      });
    try {
      await A.post(full).expect(500);
      expect((await A.get()).body.fullRoomConsentAt).toBeNull();
    } finally {
      broadcast.mockRestore();
    }
  });
  it('serializes simultaneous consent and policy changes', async () => {
    const { A, B } = await setup();
    await Promise.all([
      B.post(full).expect((r) => {
        expect([200, 400]).toContain(r.status);
      }),
      A.ban(true).expect(200),
    ]);
    expect((await B.get()).body).toMatchObject({
      scope: 'schedule_signals',
      fullRoomConsentAt: null,
      fullRoomForbidden: true,
    });
  });
  it('transfers only to a current member at exit', async () => {
    const { A, B, b } = await setup();
    await A.post({ successorId: 'missing' }, 'leave').expect(403);
    await A.post({ successorId: b.userId }, 'leave').expect(204);
    await B.ban(true).expect(200);
  });
  it('does not let another member take over a ban, even after departure', async () => {
    const { A, B, api, id, db } = await setup();
    const c = await signInConnected(t, undefined, '마바');
    await db.roomMember.create({ data: { roomId: id, userId: c.userId } });
    await A.post({}, 'leave').expect(204);
    await B.ban(true).expect(200);
    await B.ban(false).expect(200);
    await B.ban(true).expect(200);
    await api(c).ban(true);
    await api(c).ban(false).expect(403);
    await B.post({}, 'leave').expect(204);
    await api(c).ban(false).expect(403);
    expect((await api(c).get()).body.fullRoomForbidden).toBe(true);
  });
});
