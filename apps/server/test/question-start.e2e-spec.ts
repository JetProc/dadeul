import { randomUUID } from 'node:crypto';
import request from 'supertest';
import '../src/app.module.js';
import { MentionAllService } from '../src/chat/mention-all.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import { ROOM_READ_WINDOW } from '../src/mcp/mcp-tools.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  connectAgent,
  connectAgentWithAccess,
  createTestApp,
  FakeClock,
  FakeGuardProvider,
  hasDatabase,
  registerAgent,
  rpcResult,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';

const ORIGIN = 'http://localhost:5173';
const COPIED = '송년회는 십이월 이십사일 저녁 가상호프에서 합니다';

/** Spec 063 FR-001 to FR-004. All names and values are fictional. */
describe.skipIf(!hasDatabase)('questions from before AI access returned (spec 063, e2e)', () => {
  let t: TestApp;
  let db: PrismaService;
  let clientId: string;
  const clock = new FakeClock();
  const guard = new FakeGuardProvider();
  const allow = guard.moderation;
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    vi.stubEnv('REPLY_INTENT_SECRET', randomUUID());
    t = await createTestApp(undefined, { clock, guardProvider: guard });
    db = t.app.get(PrismaService);
    clientId = await registerAgent(t);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    guard.moderation = allow;
  });
  afterAll(async () => {
    await t.app.close();
    vi.unstubAllEnvs();
  });

  /** `a` owns the AI, `b` asks. Each step is a second apart. */
  async function world() {
    const { a, b, rooms } = await twoUsersThreeRooms(t);
    const roomId = rooms.shared;
    let { access, refresh } = await connectAgentWithAccess(t, a.token, { clientId });
    const { invite_code } = (
      await http().get(`/rooms/${roomId}`).auth(a.token, { type: 'bearer' }).expect(200)
    ).body;
    const csrf = (await http().get('/auth/me').auth(a.token, { type: 'bearer' }).expect(200)).body
      .csrf_token;
    const tick = () => clock.advance(1_000);
    const owner = (method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object) => {
      const req = http()
        [method](path)
        .auth(a.token, { type: 'bearer' })
        .set('Origin', ORIGIN)
        .set('X-CSRF-Token', csrf);
      return body ? req.send(body) : req;
    };
    const setAccess = async (allowed: boolean) => {
      tick();
      const res = await owner('put', `/rooms/${roomId}/ai-access`, { allowed }).expect(200);
      tick();
      return res.body as { allowed: boolean; questions_from: string | null };
    };
    const on = () => setAccess(true);
    const off = () => setAccess(false);
    const ask = async (from = b.userId, text = '토요일에 시간 돼?') => {
      tick();
      const row = await db.message.create({
        data: {
          roomId,
          userId: from,
          authorKind: 'human',
          text,
          mentions: [a.userId],
          createdAt: clock.now(),
        },
      });
      tick();
      return row.id;
    };
    const askAll = async () => {
      tick();
      const made = await t.app
        .get(MentionAllService)
        .createQuestion(roomId, b.userId, '모두 어때?', [], undefined);
      if (!made) throw new Error('not posted');
      await db.message.update({ where: { id: made.message.id }, data: { createdAt: clock.now() } });
      tick();
      return made.message.id;
    };
    const agent = (method: 'get' | 'post', path: string) =>
      http()[method](`/agent/rooms/${roomId}${path}`).auth(access, { type: 'bearer' });
    const mcp = async (name: string, args: object) => {
      const res = await http()
        .post('/mcp')
        .auth(access, { type: 'bearer' })
        .set('Accept', 'application/json, text/event-stream')
        .send({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: { room_id: roomId, ...args } },
        })
        .expect(200);
      const { result } = rpcResult(res);
      return result.isError ? result.content[0].text : result.structuredContent;
    };
    return {
      a,
      b,
      roomId,
      owner,
      on,
      off,
      toggle: async () => {
        await off();
        return on();
      },
      ask,
      askAll,
      agent,
      mcp,
      answer: async (id: string, text = '네 좋아요') => {
        const res = await agent('post', '/messages').send({ text, reply_to: id });
        return res.status === 201 ? (res.body.status as string) : res.status;
      },
      readIds: async () => {
        const rest = await agent('get', '/messages').expect(200);
        const ids = rest.body.messages.map((m: { id: string }) => m.id);
        const read = await mcp('room.read', {});
        expect(read.messages.map((m: { id: string }) => m.id)).toEqual(ids);
        return ids as string[];
      },
      /** Everything an answer could leave behind, and the paid checks. */
      effects: async () => ({
        messages: await db.message.count({ where: { roomId, authorKind: { not: 'human' } } }),
        holds: await db.heldMessage.count({ where: { roomId } }),
        paid: guard.moderationCalls.length + guard.guardrailCalls.length,
      }),
      start: () =>
        db.aiQuestionStart.findUnique({ where: { roomId_userId: { roomId, userId: a.userId } } }),
      refresh: async () => {
        const res = await http()
          .post('/oauth/token')
          .type('form')
          .send({
            grant_type: 'refresh_token',
            refresh_token: refresh,
            resource: `${t.url}/mcp`,
            client_id: clientId,
          })
          .expect(200);
        ({ access_token: access, refresh_token: refresh } = res.body);
      },
      reconnect: async () => {
        ({ access, refresh } = await connectAgent(t, a.token, { clientId }));
      },
      swap: async () => {
        tick();
        await db.agentGrant.deleteMany({ where: { userId: a.userId } });
        access = (await connectAgent(t, a.token, { clientId })).access;
        tick();
      },
      rejoin: async () => {
        tick();
        await owner('post', `/rooms/${roomId}/leave`, { successorId: b.userId }).expect(204);
        await owner('post', '/rooms/join', { invite_code }).expect(200);
        tick();
      },
      /** A room link, approved and ready to be claimed. */
      link: async () => {
        clock.advance(61_000);
        const issued = await owner('post', '/pair/links', { room_id: roomId }).expect(201);
        const token = new URL(issued.body.link).searchParams.get('token');
        const ex = await http().post('/join/exchange').send({ token, provider: 'dots' });
        await owner('post', `/pair/links/${issued.body.request_id}/decision`, {
          approve: true,
          user_code: ex.body.user_code,
        }).expect(200);
        return async () => {
          const res = await http().post('/join/claim').send({ claim_key: ex.body.claim_key });
          if (res.status === 200) access = res.body.access_token;
          return res.status;
        };
      },
      /** What an older server does when the owner turns access on. */
      onOldServer: async () => {
        tick();
        const grant = await db.agentGrant.findUniqueOrThrow({ where: { userId: a.userId } });
        const createdAt = clock.now();
        await db.agentRoomBinding.create({
          data: { roomId, userId: a.userId, grantId: grant.id, createdAt },
        });
        tick();
        return createdAt;
      },
      copyFromOtherRoom: async () => {
        const other = await db.room.create({
          data: {
            name: '다른 방',
            inviteCode: randomUUID(),
            members: { create: { userId: a.userId } },
          },
        });
        await db.message.create({
          data: { roomId: other.id, authorKind: 'system', kind: 'system', text: COPIED },
        });
      },
    };
  }
  type World = Awaited<ReturnType<typeof world>>;

  /** Turn access off and on while the answer's output is being checked. */
  function toggleDuringOutputCheck(w: World) {
    const messages = t.app.get(MessagesService);
    const check = messages.assessBotOutput.bind(messages);
    vi.spyOn(messages, 'assessBotOutput').mockImplementationOnce(async (...args) => {
      const result = await check(...args);
      await w.toggle();
      return result;
    });
  }
  function toggleDuringInputCheck(w: World) {
    let done = false;
    guard.moderation = async (...args) => {
      if (!done) {
        done = true;
        await w.toggle();
      }
      return allow(...args);
    };
  }

  describe('US2.1, US2.2 reading and answering', () => {
    it('hides and refuses earlier questions, also those asked while access was off', async () => {
      const w = await world();
      const before = [await w.ask(), await w.ask(w.a.userId), await w.askAll()];
      expect(await w.readIds()).toEqual(expect.arrayContaining(before));
      await w.off();
      const during = [await w.ask(), await w.askAll()];
      const access = await w.on();
      const fresh = await w.ask();
      const ids = await w.readIds();
      expect(ids).toContain(fresh);
      for (const id of [...before, ...during]) expect(ids).not.toContain(id);

      const quiet = await w.effects();
      // Wording the input check would block must not change the answer or cost a check.
      guard.moderation = async () => ({
        flagged: true,
        categories: { violence: true },
        categoryScores: { violence: 1 },
        maxScore: 1,
        maxCategory: 'violence',
      });
      for (const id of [before[0], before[1], during[0]] as string[]) {
        expect(await w.answer(id)).toBe(404);
        expect(await w.mcp('room.post', { text: '네', reply_to: id })).toContain('not_found');
      }
      for (const id of [before[2], during[1]] as string[]) {
        expect(await w.answer(id)).toBe('denied');
        expect(await w.mcp('room.post', { text: '네', reply_to: id })).toEqual({
          status: 'denied',
          rule: 'empty',
        });
      }
      expect(await w.effects()).toEqual(quiet);
      guard.moderation = allow;
      expect(await w.answer(fresh)).toBe('posted');
      expect(access.questions_from).toBe((await w.start())?.questionsFrom.toISOString());
      expect((await w.owner('get', `/rooms/${w.roomId}/ai-access`).expect(200)).body).toEqual({
        room_id: w.roomId,
        allowed: true,
        questions_from: access.questions_from,
      });
    });

    it('still pages past a hidden question at the edge of a page', async () => {
      const w = await world();
      await w.owner('post', `/rooms/${w.roomId}/privacy`, { scope: 'full_room', consent: true });
      const start = clock.now().getTime();
      const say = (at: number, text: string, mentions: string[] = []) =>
        db.message.create({
          data: {
            roomId: w.roomId,
            userId: w.b.userId,
            authorKind: 'human',
            text,
            mentions,
            createdAt: new Date(start + at),
          },
        });
      const oldest = await say(1, '첫 이야기');
      const closed = await say(2, '이전 질문', [w.a.userId]);
      for (let i = 1; i < ROOM_READ_WINDOW; i++) await say(2 + i, `이야기 ${i}`);
      await w.toggle();
      const page = (await w.agent('get', '/messages').expect(200)).body;
      expect(page.messages).toHaveLength(ROOM_READ_WINDOW - 1);
      expect(JSON.stringify(page.messages)).not.toContain(closed.id);
      const next = (await w.agent('get', `/messages?before=${page.next_before}`).expect(200)).body;
      expect(next.messages.map((m: { id: string }) => m.id)).toContain(oldest.id);
      expect(JSON.stringify(next.messages)).not.toContain(closed.id);
    });
  });

  describe('US2.2, US2.8 access changes while an answer is under way', () => {
    it.each(['first', 'second', '@모두'] as const)(
      'neither posts nor holds a %s answer',
      async (which) => {
        for (const stage of ['input', 'output'] as const)
          for (const text of ['네 좋아요', COPIED]) {
            const w = await world();
            await w.copyFromOtherRoom();
            const question = which === '@모두' ? await w.askAll() : await w.ask();
            if (which === 'second') expect(await w.answer(question, '먼저')).toBe('posted');
            const { messages } = await w.effects();
            if (stage === 'input') toggleDuringInputCheck(w);
            else toggleDuringOutputCheck(w);
            expect(await w.answer(question, text), `${stage} ${text}`).toBe('denied');
            expect(await w.effects(), `${stage} ${text}`).toMatchObject({ messages, holds: 0 });
            guard.moderation = allow;
          }
      },
    );

    it('refuses a prepared reply (062), whenever it was prepared', async () => {
      const w = await world();
      const question = await w.ask();
      const input = { text: '네', reply_to: question };
      const prepared = await w.agent('post', '/reply-intents').send(input).expect(201);
      await w.toggle();
      const quiet = await w.effects();
      await w.agent('post', '/reply-intents').send(input).expect(404);
      await w
        .agent('post', '/messages')
        .set('Dadeul-Reply-Id', prepared.body.reply_id)
        .send(input)
        .expect(404);
      expect(await w.effects()).toEqual(quiet);

      const fresh = { text: '네', reply_to: await w.ask() };
      const second = await w.agent('post', '/reply-intents').send(fresh).expect(201);
      toggleDuringInputCheck(w);
      await w
        .agent('post', '/messages')
        .set('Dadeul-Reply-Id', second.body.reply_id)
        .send(fresh)
        .expect(404);
      expect(await w.effects()).toMatchObject({ messages: quiet.messages, holds: 0 });
    });

    it('lets the owner approve a held personal answer, but not a held @모두 answer', async () => {
      for (const all of [false, true]) {
        const w = await world();
        await w.copyFromOtherRoom();
        const question = all ? await w.askAll() : await w.ask();
        expect(await w.answer(question, COPIED)).toBe('held');
        const hold = await db.heldMessage.findFirstOrThrow({ where: { roomId: w.roomId } });
        await w.toggle();
        const res = await w.owner('post', `/rooms/${w.roomId}/held/${hold.id}/approve`);
        expect(res.status).toBe(all ? 409 : 200);
        expect((await w.effects()).messages).toBe(all ? 0 : 1);
      }
    });
  });

  describe('US2.5, US2.9, US2.10 what sets the start', () => {
    it('keeps history open the first time, and repeating a setting changes nothing', async () => {
      const w = await world();
      await db.agentRoomBinding.deleteMany({ where: { roomId: w.roomId, userId: w.a.userId } });
      const old = await w.ask();
      expect(await w.off()).toMatchObject({ allowed: false, questions_from: null });
      expect((await w.on()).questions_from).toBeNull();
      expect(await w.readIds()).toContain(old);
      expect(await w.answer(old)).toBe('posted');

      const offAt = (await w.off()).questions_from;
      expect((await w.off()).questions_from).toBe(offAt);
      const from = (await w.on()).questions_from;
      expect(from).not.toBe(offAt);
      const question = await w.ask();
      expect((await w.on()).questions_from).toBe(from);
      expect(await w.answer(question)).toBe('posted');
    });

    it('refreshing a token and reconnecting after expiry keep the start', async () => {
      const w = await world();
      const old = await w.ask();
      await w.toggle();
      const start = await w.start();
      const question = await w.ask();
      await w.refresh();
      expect(await w.start()).toEqual(start);
      expect(await w.readIds()).toContain(question);
      const past = { expiresAt: new Date(0) };
      await db.oAuthToken.updateMany({ where: { grant: { userId: w.a.userId } }, data: past });
      expect(await w.answer(question)).toBe(401);
      await w.reconnect();
      await w.on();
      expect(await w.start()).toEqual(start);
      expect(await w.answer(old)).toBe(404);
      expect(await w.answer(question)).toBe('posted');
    });

    it.each(['swap', 'rejoin'] as const)('%s with access on keeps the start', async (how) => {
      for (const toggled of [false, true]) {
        const w = await world();
        const old = await w.ask();
        if (toggled) await w.toggle();
        const start = await w.start();
        const question = await w.ask();
        const all = await w.askAll();
        await w[how]();
        await w.on();
        expect(await w.start()).toEqual(start);
        expect(await w.answer(all)).toBe('denied');
        expect(await w.answer(question)).toBe('posted');
        const ids = await w.readIds();
        expect(ids).toContain(question);
        expect(ids.includes(old)).toBe(!toggled);
        expect(await w.answer(old)).toBe(toggled ? 404 : 'posted');
      }
    });

    it.each([
      ['swap', 'setting'],
      ['swap', 'link'],
      ['rejoin', 'setting'],
      ['rejoin', 'link'],
    ] as const)('off, %s, then on by %s sets a new start', async (how, by) => {
      const w = await world();
      const before = await w.ask();
      await w.off();
      const during = await w.ask();
      await w[how]();
      const after = await w.ask();
      if (by === 'setting') await w.on();
      else {
        const claim = await w.link();
        expect(await claim()).toBe(200);
      }
      const fresh = await w.ask();
      for (const id of [before, during, after]) expect(await w.answer(id)).toBe(404);
      expect(await w.answer(fresh)).toBe('posted');
      expect((await w.start())?.turnedOff).toBe(false);
    });

    it('a room link claimed while access is on changes nothing', async () => {
      const w = await world();
      const question = await w.ask();
      const claim = await w.link();
      expect(await claim()).toBe(200);
      expect(await w.start()).toBeNull();
      expect(await w.answer(question)).toBe('posted');
    });

    it('goes with the room and with the account', async () => {
      const w = await world();
      await w.off();
      await db.room.delete({ where: { id: w.roomId } });
      expect(await w.start()).toBeNull();
      const other = await world();
      await other.off();
      await other.owner('delete', '/auth/me').expect(204);
      expect(await other.start()).toBeNull();
    });
  });

  describe('a server from before this table', () => {
    it('access it turned on starts at its binding, also after the next setting change', async () => {
      const w = await world();
      const before = await w.ask();
      await w.off();
      const during = await w.ask();
      const from = await w.onOldServer();
      const fresh = await w.ask();
      const check = async () => {
        const ids = await w.readIds();
        expect(ids).toContain(fresh);
        expect(ids).not.toContain(before);
        expect(ids).not.toContain(during);
        const { body } = await w.owner('get', `/rooms/${w.roomId}/ai-access`).expect(200);
        expect(body).toMatchObject({ allowed: true, questions_from: from.toISOString() });
        expect(await w.answer(before)).toBe(404);
        expect(await w.answer(during)).toBe(404);
      };
      await check();
      expect((await w.start())?.turnedOff).toBe(true);
      await w.on();
      await check();
      expect(await w.start()).toMatchObject({ turnedOff: false, questionsFrom: from });
      expect(await w.answer(fresh)).toBe('posted');
    });

    it('a link claimed over that binding keeps its start', async () => {
      const w = await world();
      const before = await w.ask();
      await w.off();
      const from = await w.onOldServer();
      const fresh = await w.ask();
      const claim = await w.link();
      expect(await claim()).toBe(200);
      expect(await w.start()).toMatchObject({ turnedOff: false, questionsFrom: from });
      expect(await w.answer(before)).toBe(404);
      expect(await w.answer(fresh)).toBe('posted');
    });
  });

  it.each(['access', 'issue', 'off'] as const)(
    'US2.10 claiming a room link at the same time as %s never deadlocks',
    async (other) => {
      for (let i = 0; i < 12; i++) {
        const w = await world();
        // Without an earlier row, turning off inserts one while the link code holds the user.
        if (i % 2) await w.toggle();
        const claim = await w.link();
        const set = (allowed: boolean) =>
          w.owner('put', `/rooms/${w.roomId}/ai-access`, { allowed }).then((r) => r.status);
        const issue = () =>
          w.owner('post', '/pair/links', { room_id: w.roomId }).then((r) => r.status);
        const statuses = await Promise.all(
          other === 'access'
            ? [claim(), set(true), set(false), set(true)]
            : other === 'issue'
              ? [claim(), issue(), set(false)]
              : [claim(), set(false), set(false)],
        );
        for (const status of statuses) expect(status, statuses.join()).toBeLessThan(500);
        const bound = await db.agentRoomBinding.count({
          where: { roomId: w.roomId, userId: w.a.userId },
        });
        const start = await w.start();
        if (bound) expect(start?.turnedOff ?? false).toBe(false);
        else expect(start?.turnedOff).toBe(true);
      }
    },
    60_000,
  );

  it('keeps the other-room check on a closed question (011)', async () => {
    const w = await world();
    const text = '가상호프 일곱 시 예약은 민지 이름으로 해 두었습니다';
    await w.ask(w.b.userId, text);
    await w.toggle();
    const other = await db.room.create({
      data: {
        name: '옮겨 적을 방',
        inviteCode: randomUUID(),
        members: { create: { userId: w.a.userId } },
      },
    });
    const grant = await db.agentGrant.findUniqueOrThrow({ where: { userId: w.a.userId } });
    await db.agentRoomBinding.create({
      data: { roomId: other.id, userId: w.a.userId, grantId: grant.id },
    });
    const posted = await t.app
      .get(MessagesService)
      .post({ roomId: other.id, userId: w.a.userId, authorKind: 'agent', text });
    expect(posted).toEqual({ status: 'held' });
  });
});
