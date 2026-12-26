import {
  DISCLOSURE_ITEMS,
  type DisclosureItem,
  describePublicItem,
  disclosureItems,
  type PublicCard,
} from '@dadeul/privacy-guard';
import request from 'supertest';
import { CardsService } from '../src/cards/cards.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createTestApp,
  FakeClock,
  hasDatabase,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';
import { privacyEdit } from './privacy-edit.js';

const SECRET = '합성숨김표식';

describe.skipIf(!hasDatabase)('disclosure preview (spec 051 US1, e2e, database)', () => {
  const clock = new FakeClock();
  let t: TestApp;
  let db: PrismaService;

  beforeAll(async () => {
    t = await createTestApp(undefined, { clock, proxyModel: null });
    db = t.app.get(PrismaService);
  });
  afterAll(async () => {
    await t.app.close();
  });

  const soon = (hours: number) =>
    new Date(clock.now().getTime() + hours * 60 * 60 * 1000).toISOString();
  const values = () => ({
    availability: [{ start: soon(24), end: soon(26), status: 'free' as const }],
    busy_reasons: [{ start: soon(48), end: soon(50), title: SECRET }],
    food: { avoid: ['합성 음식'], like: [] },
    tastes: { like: ['합성 취향'], dislike: [] },
    routines: [{ days: [1], start: '19:00', end: '21:00', label: `${SECRET} 리듬` }],
    remember: [{ text: '합성 메모' }],
  });
  const http = () => request(t.app.getHttpServer());
  const preview = (token: string, roomId: string) =>
    http().get(`/rooms/${roomId}/privacy/preview`).auth(token, { type: 'bearer' });
  const setLevels = async (token: string, roomId: string, levels: object) => {
    const current = await http()
      .get(`/rooms/${roomId}/privacy`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    return http()
      .post(`/rooms/${roomId}/privacy`)
      .auth(token, { type: 'bearer' })
      .send(privacyEdit(levels, current.body.levels))
      .expect(200);
  };

  it.each(['delegated', 'manual'] as const)(
    'US1.3, US1.5 predicts what saving each level makes public (%s card)',
    async (kind) => {
      const { a, rooms } = await twoUsersThreeRooms(t);
      const roomId = rooms.shared;
      const cards = t.app.get(CardsService);
      const store = async () => {
        if (kind === 'manual') return cards.saveManual(a.userId, roomId, values());
        const card = {
          ...values(),
          room_id: roomId,
          valid_until: soon(72),
          origin: { station: '합성역' },
          budget: { per_person_max: 12_345 },
        };
        await cards.update(a.userId, { room_id: roomId, card });
      };
      const visible = async (item: DisclosureItem) => {
        const row = await db.delegationCard.findUniqueOrThrow({
          where: { roomId_userId: { roomId, userId: a.userId } },
        });
        const part = kind === 'manual' ? row.manualPublicPart : row.publicPart;
        return describePublicItem(part as unknown as PublicCard, item, clock.now());
      };
      await store();
      for (const item of disclosureItems)
        for (const level of DISCLOSURE_ITEMS[item]) {
          const cell = (await preview(a.token, roomId).expect(200)).body.items[item][level];
          if (cell.source === 'example') continue;
          await setLevels(a.token, roomId, { [item]: level });
          expect(await visible(item), `${item}:${level}`).toBe(cell.text);
          if (cell.pending) {
            await store();
            const after = (await preview(a.token, roomId).expect(200)).body.items[item][level];
            expect(after).toMatchObject({ source: 'saved', pending: null });
            expect(await visible(item), `${item}:${level} after a new card`).toBe(after.text);
          }
        }
    },
  );

  it('US1.3 keeps titles out of narrower levels and changes nothing by reading', async () => {
    const { a, rooms } = await twoUsersThreeRooms(t);
    const key = { roomId_userId: { roomId: rooms.shared, userId: a.userId } };
    await t.app.get(CardsService).saveManual(a.userId, rooms.shared, values());
    const before = await db.delegationCard.findUniqueOrThrow({ where: key });
    const res = await preview(a.token, rooms.shared).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(res.body.items.time.availability)).not.toContain(SECRET);
    expect(JSON.stringify(res.body.items.routines)).not.toContain(SECRET);
    expect(await db.delegationCard.findUniqueOrThrow({ where: key })).toEqual(before);
    expect(await db.roomPrivacySetting.findUnique({ where: key })).toBeNull();
  });

  it('US1.4, US1.6 gives other members only their own example and refuses outsiders', async () => {
    const { a, b, rooms } = await twoUsersThreeRooms(t);
    const cards = t.app.get(CardsService);
    await cards.saveManual(a.userId, rooms.shared, values());
    await cards.saveManual(a.userId, rooms.onlyA, values());
    const other = await preview(b.token, rooms.shared).expect(200);
    for (const value of [SECRET, '합성 음식', '합성 취향', '합성 메모'])
      expect(JSON.stringify(other.body)).not.toContain(value);
    for (const item of disclosureItems)
      for (const level of DISCLOSURE_ITEMS[item])
        expect(other.body.items[item][level].source).toBe('example');
    await preview(b.token, rooms.onlyA).expect(403);
    await http().get(`/rooms/${rooms.shared}/privacy/preview`).expect(401);
  });

  it('US1.4 stops using an expired agent card', async () => {
    const { a, rooms } = await twoUsersThreeRooms(t);
    await t.app.get(CardsService).update(a.userId, {
      room_id: rooms.shared,
      card: { room_id: rooms.shared, valid_until: soon(1), origin: { station: '합성역' } },
    });
    const station = async () =>
      (await preview(a.token, rooms.shared).expect(200)).body.items.location.station;
    expect(await station()).toMatchObject({ text: '합성역에서 출발해요', source: 'saved' });
    clock.advance(2 * 60 * 60 * 1000);
    expect(await station()).toMatchObject({ source: 'example' });
    expect((await station()).text).not.toContain('합성역');
  });
});
