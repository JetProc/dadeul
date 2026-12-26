import request from 'supertest';
import { RoomsService } from '../src/chat/rooms.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PrivacySettingsService } from '../src/privacy/privacy-settings.service.js';
import {
  bindRoomsForUser,
  connectAgentWithAccess,
  createTestApp,
  FakeClock,
  FakeGuardProvider,
  hasDatabase,
  registerAgent,
  signInConnected,
  type TestApp,
  uniqueEmail,
} from './helpers.js';
import { privacyEdit } from './privacy-edit.js';

const TEXT = '조용한 카페를 좋아해요';
const OPEN = {
  time: 'details',
  food: 'preferences',
  favorites: 'shared',
  dates: 'shared',
  errands: 'shared',
  contact: 'shared',
} as const;

/** Spec 040 US11. All names and values are made up. */
describe.skipIf(!hasDatabase)('memories shared to one room (spec 040 US11, database)', () => {
  let t: TestApp;
  const clock = new FakeClock();
  const guard = new FakeGuardProvider();
  type U = Awaited<ReturnType<typeof signInConnected>>;
  let a: U;
  let b: U;
  let agentA: string;
  let clientId: string;
  /** Two rooms of A and B whose levels let every shareable category through for A. */
  let here: string;
  let there: string;
  const http = () => request(t.app.getHttpServer());
  const db = () => t.app.get(PrismaService);
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    process.env.AI_OWNER_CONTEXT_ENABLED = '1';
    t = await createTestApp(undefined, { clock, guardProvider: guard });
    clientId = await registerAgent(t);
  });
  beforeEach(async () => {
    process.env.AI_OWNER_CONTEXT_ENABLED = '1';
    clock.advance(61_000);
    a = await signInConnected(t, uniqueEmail('mem-a'), '가온');
    b = await signInConnected(t, uniqueEmail('mem-b'), '나래');
    agentA = (await connectAgentWithAccess(t, a.token, { clientId })).access;
    [here, there] = [await room('여기'), await room('저기')];
    guard.reset();
  });
  afterAll(async () => {
    delete process.env.AI_OWNER_CONTEXT_ENABLED;
    delete process.env.AI_REQUEST_CREATE_ENABLED;
    await t.app.close();
  });

  async function room(name: string, users = [a, b], open = true) {
    const { id } = await db().room.create({
      data: {
        name,
        inviteCode: `m${Math.random().toString(36).slice(2)}`,
        members: { create: users.map(({ userId }) => ({ userId })) },
      },
    });
    for (const { userId } of users) await bindRoomsForUser(t, userId, [id]);
    if (open && users.includes(a))
      await t.app.get(PrivacySettingsService).change(a.userId, id, privacyEdit(OPEN));
    return id;
  }
  interface Item {
    id: string;
    version: number;
    visibility: string;
    visibility_label: string;
    visibility_room_id: string | null;
    public_field: string;
    field_level: string;
    content: string;
  }
  async function remember(content = TEXT, category = 'favorites', user = a): Promise<Item> {
    const res = await http().post('/memory/items').set(auth(user.token)).send({
      category,
      content,
      public_field: 'none',
      field_level: 'none',
      source: 'manual',
    });
    expect(res.status).toBe(201);
    return res.body.item;
  }
  const patch = (item: Item, body: object, user = a) =>
    http()
      .patch(`/memory/items/${item.id}`)
      .set(auth(user.token))
      .send({ version: item.version, ...body });
  const to = (room_id: string) => ({ visibility: { kind: 'room', room_id } });
  const HIDE = { visibility: { kind: 'owner_only' } };
  const share = async (item: Item, roomId = here, user = a): Promise<Item> => {
    const res = await patch(item, to(roomId), user);
    expect([res.status, res.body.item?.visibility]).toEqual([200, 'room']);
    return res.body.item;
  };
  const memories = async (roomId = here) =>
    (await http().get(`/agent/rooms/${roomId}/context`).set(auth(agentA)).expect(200)).body
      .memories;
  const post = async (roomId: string, text = TEXT) =>
    (await http().post(`/agent/rooms/${roomId}/messages`).set(auth(agentA)).send({ text })).body;
  const BLOCKED = { status: 'denied', rule: 'blocked' };

  it('US11.1 shares one memory to one room and hides it again', async () => {
    const item = await remember();
    expect(item).toMatchObject({ visibility: 'owner_only', visibility_label: '나만' });
    const shared = await share(item);
    expect(shared).toMatchObject({
      visibility_label: '이 방 사람들',
      visibility_room_id: here,
      public_field: 'favorites',
      field_level: 'shared',
      version: item.version + 1,
    });
    // Editing keeps the share.
    const edited = await patch(shared, { content: '조용한 찻집을 좋아해요' }).expect(200);
    expect(edited.body.item).toMatchObject({ visibility: 'room', visibility_room_id: here });
    const hidden = await patch(edited.body.item, HIDE).expect(200);
    expect(hidden.body.item).toMatchObject({ visibility: 'owner_only', visibility_room_id: null });
    await patch(item, to(here)).expect(409);
    const { body } = await http().get('/memory/audit').set(auth(a.token)).expect(200);
    const entries = body.entries.map((e: { action: string; room_id: string | null }) => [
      e.action,
      e.room_id,
    ]);
    expect(entries).toEqual([
      ['hide', null],
      ['update', null],
      ['share', here],
      ['create', null],
    ]);
    expect(JSON.stringify(body)).not.toMatch(/찻집|카페/);
  });

  it('US11.1 keeps new memories and pending candidates owner only', async () => {
    await remember();
    const message = await db().message.create({
      data: { roomId: here, userId: a.userId, authorKind: 'human', text: '나 요즘 두부 자주 먹어' },
    });
    await db().memoryCandidate.create({
      data: {
        ownerId: a.userId,
        roomId: here,
        category: 'food',
        sourceMessageId: message.id,
        sourceMessageVersion: message.version,
        expiresAt: new Date(clock.now().getTime() + 86_400_000),
      },
    });
    expect(await memories()).toEqual([]);
  });

  it('US11.1 takes one of the two changes and only the known kinds', async () => {
    const item = await remember();
    for (const body of [
      {},
      { visibility: { kind: 'all_rooms' } },
      { visibility: { kind: 'room' } },
      { visibility: { kind: 'owner_only', room_id: here } },
      { ...to(here), public_field: 'time' },
    ])
      await patch(item, body).expect(400);
    const both = await patch(item, { content: '새 내용', ...to(here) }).expect(200);
    expect(both.body.item).toMatchObject({ content: '새 내용', visibility: 'room' });
  });

  it('US11.3 refuses places and health, and rooms the owner is not in', async () => {
    const place = await patch(await remember('가상 공원', 'places'), to(here));
    expect([place.status, place.body.message]).toEqual([400, 'category_unavailable']);
    const row = await db().memoryItem.create({
      data: {
        ownerId: a.userId,
        category: 'health',
        content: '감시건강',
        source: 'manual',
        publicField: 'none',
        fieldLevel: 'none',
      },
    });
    const health = await patch({ ...row } as unknown as Item, to(here));
    expect([health.status, health.body.message]).toEqual([400, 'category_unavailable']);
    // Stored values that skip the API do not open them either.
    await db().memoryItem.updateMany({
      where: { ownerId: a.userId },
      data: {
        visibility: 'room',
        visibilityRoomId: here,
        publicField: 'favorites',
        fieldLevel: 'shared',
      },
    });
    expect(await memories()).toEqual([]);

    const item = await remember();
    const foreign = await room('남의 방', [b]);
    const refusals = [await patch(item, to(foreign)), await patch(item, to('no-such-room'))];
    expect(refusals.map(({ status }) => status)).toEqual([404, 404]);
    expect(refusals[0]?.text).toBe(refusals[1]?.text);
    await patch(item, to(here), b).expect(404);
  });

  it('US11.8 blocks sharing without a connection and still allows hiding', async () => {
    const [shared, other] = [await share(await remember()), await remember('다른 기억')];
    await db().agentGrant.deleteMany({ where: { userId: a.userId } });
    const refused = await patch(other, to(here));
    expect([refused.status, refused.body.error]).toEqual([403, 'ai_connection_required']);
    expect((await patch(shared, HIDE).expect(200)).body.item.visibility).toBe('owner_only');
  });

  it('US11.4 gives the AI the topic and text of memories open to that room alone', async () => {
    await share(await remember());
    await share(await remember('국수를 좋아해요', 'food'));
    await remember('감시나만');
    await share(await remember('감시다른방'), there);
    await share(await remember('감시타인', 'favorites', b), here, b);
    const res = await http().get(`/agent/rooms/${here}/context`).set(auth(agentA)).expect(200);
    expect(res.body.memories).toEqual([
      { topic: 'food', text: '국수를 좋아해요' },
      { topic: 'favorites', text: TEXT },
    ]);
    expect(res.text).not.toContain('감시');
    const own = await http().get(`/rooms/${here}/privacy/ai-context`).set(auth(a.token));
    expect(own.body.context.memories).toEqual(res.body.memories);
    const audit = await http().get(`/audit/rooms/${here}/entries`).set(auth(a.token));
    expect(audit.body[0]).toMatchObject({ kind: 'read', memory_count: 2, own_context: [] });
    expect(JSON.stringify(audit.body)).not.toMatch(/국수|카페|favorites/);
  });

  it('US11.2 follows the level of the room, which starts private', async () => {
    const fresh = await room('새 방', [a, b], false);
    const item = await share(await remember(), fresh);
    expect(await memories(fresh)).toEqual([]);
    const allowed = async () =>
      (await http().get('/memory/sharing').set(auth(a.token)).expect(200)).body.rooms.find(
        (r: { room_id: string }) => r.room_id === fresh,
      );
    expect(await allowed()).toEqual({
      room_id: fresh,
      name: '새 방',
      allowed: {
        schedule: false,
        food: false,
        favorites: false,
        dates: false,
        errands: false,
        contact: false,
      },
    });
    const level = (favorites: string) =>
      http()
        .post(`/rooms/${fresh}/privacy`)
        .set(auth(a.token))
        .send(
          privacyEdit({ favorites }, { favorites: favorites === 'shared' ? 'none' : 'shared' }),
        );
    expect((await level('shared').expect(200)).body.levels.favorites).toBe('shared');
    expect((await allowed()).allowed).toMatchObject({ favorites: true, dates: false });
    expect(await memories(fresh)).toHaveLength(1);
    await level('none').expect(200);
    expect(await memories(fresh)).toEqual([]);
    expect(item.visibility_room_id).toBe(fresh);
    await http()
      .post(`/rooms/${fresh}/privacy`)
      .set(auth(a.token))
      .send({ levels: { health: 'shared' } })
      .expect(400);
  });

  it('US11.5 stops at once after hiding, deleting, leaving or losing the room', async () => {
    const hidden = await share(await remember('하나'));
    const deleted = await share(await remember('둘'));
    await share(await remember('셋'));
    await patch(hidden, HIDE).expect(200);
    await http().delete(`/memory/items/${deleted.id}`).set(auth(a.token)).expect(204);
    expect(await memories()).toEqual([{ topic: 'favorites', text: '셋' }]);

    await t.app.get(RoomsService).leave(a.userId, here);
    await db().roomMember.create({ data: { roomId: here, userId: a.userId } });
    await bindRoomsForUser(t, a.userId, [here]);
    await t.app.get(PrivacySettingsService).change(a.userId, here, privacyEdit(OPEN));
    expect(await memories()).toEqual([]);

    const gone = await share(await remember('넷'), there);
    await db().room.delete({ where: { id: there } });
    const list = await http().get('/memory/categories/favorites').set(auth(a.token)).expect(200);
    const left = list.body.items.find((i: Item) => i.id === gone.id);
    expect(left).toMatchObject({ visibility: 'owner_only', visibility_room_id: null });
  });

  it('US11.6 lets the AI say it only in the room it was shared to', async () => {
    const item = await share(await remember());
    expect((await post(here)).status).toBe('posted');
    expect(await post(there)).toEqual(BLOCKED);
    process.env.AI_REQUEST_CREATE_ENABLED = '1';
    const day = (n: number) =>
      new Date(clock.now().getTime() + n * 86_400_000).toISOString().slice(0, 10);
    const create = (roomId: string) =>
      http()
        .post(`/agent/rooms/${roomId}/requests`)
        .set(auth(agentA))
        .send({
          title: TEXT,
          date_from: day(1),
          date_to: day(3),
          duration_minutes: 60,
          window: { start: '18:00', end: '22:00' },
          time_zone: 'Asia/Seoul',
          asked_by_user: true,
        });
    const statuses = [(await create(here)).status, (await create(there)).status];
    delete process.env.AI_REQUEST_CREATE_ENABLED;
    expect(statuses).toEqual([201, 403]);
    await patch(item, HIDE).expect(200);
    expect(await post(here)).toEqual(BLOCKED);
  });

  it('US11.6 hides it in its own room while the room level blocks it', async () => {
    await share(await remember());
    await t.app
      .get(PrivacySettingsService)
      .change(a.userId, here, { levels: { favorites: 'none' } });
    expect(await post(here)).toEqual(BLOCKED);
  });

  it('US11.7 treats a shared memory as owner only while switched off', async () => {
    const item = await share(await remember());
    delete process.env.AI_OWNER_CONTEXT_ENABLED;
    const list = await http().get('/memory/categories/favorites').set(auth(a.token)).expect(200);
    expect(list.body.items[0]).toMatchObject({
      visibility: 'owner_only',
      visibility_label: '나만',
      visibility_room_id: null,
    });
    expect(await post(here)).toEqual(BLOCKED);
    await patch(item, HIDE).expect(400);
    await http().get('/memory/sharing').set(auth(a.token)).expect(404);
  });
});
