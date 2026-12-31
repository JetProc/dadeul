import request from 'supertest';
import { CardsService } from '../src/cards/cards.service.js';
import { MentionAllService } from '../src/chat/mention-all.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import { ROOM_READ_WINDOW } from '../src/mcp/mcp-tools.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { ProxyModel, ProxyModelInput } from '../src/proxy/proxy-model.js';
import { ProxyRuntime } from '../src/proxy/proxy-runtime.js';
import {
  createTestApp,
  FakeGuardProvider,
  hasDatabase,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';

const ORIGIN = 'http://localhost:5173';
const CONFIRMED = '합성마라, 합성땅콩은 못 먹어요.';

class FakeModel implements ProxyModel {
  inputs: ProxyModelInput[] = [];
  async reply(input: ProxyModelInput) {
    this.inputs.push(input);
    return '공개한 정보로 답했어요';
  }
}

/** A confirmed sentence is for the people in the room; no AI ever gets it (spec 055 FR-012). */
describe.skipIf(!hasDatabase)('US2.9 confirmed sentences stay out of AI input (spec 055)', () => {
  const model = new FakeModel();
  const guard = new FakeGuardProvider();
  let t: TestApp;
  let db: PrismaService;
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    process.env.AI_REQUEST_CREATE_ENABLED = '1';
    t = await createTestApp(undefined, { proxyModel: model, guardProvider: guard });
    db = t.app.get(PrismaService);
  });
  afterAll(async () => {
    delete process.env.AI_REQUEST_CREATE_ENABLED;
    await t.app.close();
  });
  beforeEach(() => {
    model.inputs = [];
    guard.reset();
  });

  async function session(token: string) {
    const me = await http().get('/auth/me').auth(token, { type: 'bearer' }).expect(200);
    return {
      get: (path: string) => http().get(path).auth(token, { type: 'bearer' }),
      post: (path: string, body: object) =>
        http()
          .post(path)
          .auth(token, { type: 'bearer' })
          .set('Origin', ORIGIN)
          .set('X-CSRF-Token', me.body.csrf_token)
          .send(body),
    };
  }
  type Session = Awaited<ReturnType<typeof session>>;

  async function startLink(person: Session, roomId: string) {
    const issued = await person.post('/pair/links', { room_id: roomId }).expect(201);
    const token = new URL(issued.body.link).searchParams.get('token');
    return { id: issued.body.request_id as string, token };
  }

  /** Connect the person's own AI to the room and let it read everything the room allows. */
  async function connectAi(person: Session, roomId: string) {
    const link = await startLink(person, roomId);
    const exchange = await http()
      .post('/join/exchange')
      .send({ token: link.token, provider: 'dots' })
      .expect(200);
    await person
      .post(`/pair/links/${link.id}/decision`, {
        approve: true,
        user_code: exchange.body.user_code,
      })
      .expect(200);
    const claimed = await http()
      .post('/join/claim')
      .send({ claim_key: exchange.body.claim_key })
      .expect(200);
    const access = claimed.body.access_token as string;
    return {
      get: (path: string) => http().get(path).auth(access, { type: 'bearer' }),
      post: (path: string, body: object) =>
        http().post(path).auth(access, { type: 'bearer' }).send(body),
    };
  }

  /** `a` asks, `b` confirms one private sentence. Both let their AI read the whole room. */
  async function world() {
    const { a, b, rooms } = await twoUsersThreeRooms(t);
    const roomId = rooms.shared;
    const [asker, owner] = [await session(a.token), await session(b.token)];
    for (const person of [asker, owner])
      await person
        .post(`/rooms/${roomId}/privacy`, { scope: 'full_room', consent: true })
        .expect(200);
    await owner.post(`/rooms/${roomId}/privacy`, { levels: { food: 'none' } }).expect(200);
    await t.app
      .get(CardsService)
      .saveManual(b.userId, roomId, { food: { avoid: ['합성마라', '합성땅콩'], like: [] } });
    const say = async (text: string, mentions: string[] = []) => {
      const posted = await t.app
        .get(MessagesService)
        .post({ roomId, userId: a.userId, authorKind: 'human', text, mentions });
      if (posted.status !== 'posted') throw new Error('Expected a posted message');
      return posted.message;
    };
    const confirm = async () => {
      const question = await say('못 먹는 거 있어?', [b.userId]);
      await t.app.get(ProxyRuntime).onHumanMessage(question);
      const list = await owner.get(`/rooms/${roomId}/one-time-shares`).expect(200);
      const [share] = list.body.shares;
      expect(share.text).toBe(CONFIRMED);
      const sent = await owner
        .post(`/rooms/${roomId}/one-time-shares/${share.id}/send`, {
          text: share.text,
          membership_version: share.membership_version,
        })
        .expect(200);
      return sent.body.id as string;
    };
    return { a, b, roomId, asker, owner, say, confirm };
  }
  const texts = (messages: { text: string }[]) => messages.map(({ text }) => text);

  it('leaves it out of what connected AIs read, on every cursor', async () => {
    const w = await world();
    const ais = [await connectAi(w.asker, w.roomId), await connectAi(w.owner, w.roomId)];
    const before = await w.say('앞 문장');
    const confirmed = await w.confirm();
    const after = await w.say('뒤 문장');
    const path = `/agent/rooms/${w.roomId}/messages`;
    const since = encodeURIComponent(new Date(Date.parse(before.created_at) - 1).toISOString());
    for (const ai of ais) {
      for (const query of ['', `?since=${since}`, `?after=${before.id}`]) {
        const { body } = await ai.get(`${path}${query}`).expect(200);
        expect(texts(body.messages)).toContain('뒤 문장');
        expect(JSON.stringify(body)).not.toMatch(/합성마라|합성땅콩|owner_confirmed/);
        expect(JSON.stringify(body)).not.toContain(confirmed);
      }
      const older = await ai.get(`${path}?before=${after.id}`).expect(200);
      expect(texts(older.body.messages)).toContain('앞 문장');
      expect(JSON.stringify(older.body)).not.toContain(CONFIRMED);
      // Its id behaves like one that does not exist, as a cursor and as something to answer.
      for (const query of [`?before=${confirmed}`, `?after=${confirmed}`]) {
        const known = await ai.get(`${path}${query}`);
        const unknown = await ai.get(`${path}${query.replace(confirmed, 'unknown-id')}`);
        expect([known.status, known.body]).toEqual([404, unknown.body]);
      }
      const reply = await ai.post(path, { text: '이어서 답할게요', reply_to: confirmed });
      const unknown = await ai.post(path, { text: '이어서 답할게요', reply_to: 'unknown-id' });
      expect([reply.status, reply.body]).toEqual([404, unknown.body]);
    }
    // People keep it, with the mark.
    for (const person of [w.asker, w.owner]) {
      const { body } = await person.get(`/rooms/${w.roomId}/messages`).expect(200);
      expect(body.messages).toContainEqual(
        expect.objectContaining({ id: confirmed, text: CONFIRMED, owner_confirmed: true }),
      );
    }
    const calls = JSON.stringify([guard.moderationCalls, guard.guardrailCalls]);
    expect(calls).not.toMatch(/합성마라|합성땅콩/);
  });

  it('keeps full pages and working cursors around it', async () => {
    const w = await world();
    const ai = await connectAi(w.asker, w.roomId);
    const start = await w.say('시작');
    const confirmed = await w.confirm();
    await db.message.createMany({
      data: Array.from({ length: ROOM_READ_WINDOW + 5 }, (_, index) => ({
        roomId: w.roomId,
        userId: w.a.userId,
        authorKind: 'human' as const,
        kind: 'chat' as const,
        text: `줄 ${index}`,
        createdAt: new Date(Date.now() + index + 1),
      })),
    });
    const expected = (
      await db.message.findMany({
        where: { roomId: w.roomId, id: { not: confirmed } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
    ).map(({ id }) => id);
    const path = `/agent/rooms/${w.roomId}/messages`;
    const newest = (await ai.get(path).expect(200)).body;
    expect(newest.messages).toHaveLength(ROOM_READ_WINDOW);
    const rest = (await ai.get(`${path}?before=${newest.next_before}`).expect(200)).body;
    const backwards = [...rest.messages, ...newest.messages].map(({ id }: { id: string }) => id);
    expect(backwards).toEqual(expected.slice(-backwards.length));
    expect(backwards).toContain(start.id);
    const first = (await ai.get(`${path}?after=${start.id}`).expect(200)).body;
    expect(first.messages).toHaveLength(ROOM_READ_WINDOW);
    const next = (await ai.get(`${path}?after=${first.next_after}`).expect(200)).body;
    expect([...first.messages, ...next.messages].map(({ id }: { id: string }) => id)).toEqual(
      expected.slice(expected.indexOf(start.id) + 1),
    );
  });

  it('sends no background event for it', async () => {
    const w = await world();
    const ai = await connectAi(w.asker, w.roomId);
    const first = (await ai.get('/agent/events?wait=0').expect(200)).body;
    const confirmed = await w.confirm();
    await w.say('뒤 문장');
    const { body } = await ai.get(`/agent/events?wait=0&cursor=${first.cursor}`).expect(200);
    expect(JSON.stringify(body.events)).toContain('뒤 문장');
    expect(JSON.stringify(body)).not.toContain(CONFIRMED);
    expect(JSON.stringify(body)).not.toContain(confirmed);
  });

  it('leaves it out of the read-only summary and its count', async () => {
    const w = await world();
    await w.say('앞 문장');
    const confirmed = await w.confirm();
    const link = await startLink(w.asker, w.roomId);
    await http().get(`/join?token=${link.token}`).expect(200);
    const current = await w.asker.get('/pair/links/current').expect(200);
    const approved = await w.asker
      .post(`/pair/links/${link.id}/read-only`, {
        approve: true,
        user_code: current.body.user_code,
        include: ['messages'],
      })
      .expect(200);
    const pass = new URL(approved.body.summary_link).searchParams.get('pass');
    const { summary } = (await http().get(`/join/summary?pass=${pass}`).expect(200)).body;
    expect(texts(summary.messages)).toEqual(['앞 문장', '못 먹는 거 있어?']);
    expect(summary.new_message_count).toBe(2);
    expect(JSON.stringify(summary)).not.toContain(confirmed);
  });

  it('is no source for a scheduling request (spec 054)', async () => {
    const w = await world();
    const confirmed = await w.confirm();
    const plain = await w.say('토요일에 만날까?');
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const ask = async (ai: Awaited<ReturnType<typeof connectAi>>, source: string) => {
      const { status, body } = await ai.post(`/agent/rooms/${w.roomId}/requests`, {
        title: '송년회',
        date_from: day(3),
        date_to: day(5),
        duration_minutes: 120,
        window: { start: '18:00', end: '23:00' },
        time_zone: 'Asia/Seoul',
        asked_by_user: false,
        source_message_id: source,
      });
      return { status, body };
    };
    for (const person of [w.asker, w.owner]) {
      const ai = await connectAi(person, w.roomId);
      guard.reset();
      const refused = await ask(ai, confirmed);
      expect(refused).toEqual(await ask(ai, 'unknown-id'));
      expect(refused.status).toBe(404);
      // Nothing is asked, made or sent out for it.
      expect([guard.moderationCalls, guard.guardrailCalls]).toEqual([[], []]);
      // The same call works with a message the AI can read.
      expect((await ask(ai, plain.id)).body.status).toBe('needs_confirmation');
      expect(JSON.stringify([guard.moderationCalls, guard.guardrailCalls])).not.toMatch(
        /합성마라|합성땅콩/,
      );
    }
    expect(await db.schedulingRequest.count({ where: { roomId: w.roomId } })).toBe(0);
    expect(await db.approval.count({ where: { roomId: w.roomId } })).toBe(2);
  });

  it('gives it to no model or external check when the server answers later', async () => {
    const w = await world();
    await w.confirm();
    const stored = await t.app.get(CardsService).update(w.b.userId, {
      room_id: w.roomId,
      card: {
        room_id: w.roomId,
        valid_until: new Date(Date.now() + 60 * 60_000).toISOString(),
        // The private budget alone cannot qualify this proxy as the public representative.
        availability: [
          { start: '2027-01-01T11:00+09:00', end: '2027-01-01T12:00+09:00', status: 'free' },
        ],
        budget: { per_person_max: 12_345 },
      },
    });
    expect(stored.ok).toBe(true);
    guard.reset();
    const proxy = t.app.get(ProxyRuntime);
    await proxy.onHumanMessage(await w.say('이번 주말 분위기 어때?', [w.b.userId]));
    const all = await t.app
      .get(MentionAllService)
      .createQuestion(w.roomId, w.a.userId, '@모두 이번 주말 어때?', [w.b.userId], undefined);
    if (!all) throw new Error('Expected an @모두 question');
    expect(all.representativeOwnerId).toBe(w.b.userId);
    await proxy.onMentionAll(all.message, w.b.userId);
    expect(model.inputs).toHaveLength(2);
    expect(guard.moderationCalls.length + guard.guardrailCalls.length).toBeGreaterThan(0);
    const seen = JSON.stringify([model.inputs, guard.moderationCalls, guard.guardrailCalls]);
    expect(seen).not.toMatch(/합성마라|합성땅콩/);
  });
});
