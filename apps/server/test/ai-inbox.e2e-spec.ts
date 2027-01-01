import { randomUUID } from 'node:crypto';
import { AiInbox, type AiInboxItem } from '@dadeul/room-protocol';
import type { LoggerService } from '@nestjs/common';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import '../src/app.module.js';
import { SessionService } from '../src/auth/session.service.js';
import { CardsService } from '../src/cards/cards.service.js';
import { AiInboxService } from '../src/chat/ai-inbox.service.js';
import { MentionAllService } from '../src/chat/mention-all.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import type { Clock } from '../src/common/clock.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ProxyRuntime } from '../src/proxy/proxy-runtime.js';
import {
  bindRoomsForUser,
  connectAgent,
  connectAgentWithAccess,
  connectChat,
  createTestApp,
  FakeGuardProvider,
  hasDatabase,
  registerAgent,
  signInConnected,
  type TestApp,
  twoUsersThreeRooms,
  uniqueEmail,
} from './helpers.js';

const ORIGIN = 'http://localhost:5173';
const COPIED = '송년회는 십이월 이십사일 저녁 가상호프에서 합니다';
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

class CaptureLogger implements LoggerService {
  lines: string[] = [];
  private push = (...args: unknown[]) => void this.lines.push(JSON.stringify(args));
  log = this.push;
  error = this.push;
  warn = this.push;
  debug = this.push;
  verbose = this.push;
}

/** Spec 063 US1 and US3, over HTTP. All names and values are fictional. */
describe.skipIf(!hasDatabase)('AI inbox (spec 063, e2e, database)', () => {
  let t: TestApp;
  let db: PrismaService;
  let clientId: string;
  /** Null follows real time, which is what stored messages get. */
  let frozen: number | null = null;
  const clock: Clock = { now: () => new Date(frozen ?? Date.now()) };
  const guard = new FakeGuardProvider();
  const model = { reply: vi.fn(async () => '저녁에 가능해요') };
  const sockets: Socket[] = [];
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await createTestApp(undefined, { clock, guardProvider: guard, proxyModel: model });
    db = t.app.get(PrismaService);
    clientId = await registerAgent(t);
  });
  beforeEach(() => {
    frozen = null;
    model.reply.mockClear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    for (const socket of sockets.splice(0)) socket.close();
  });
  afterAll(() => t.app.close());

  const nap = () => new Promise((resolve) => setTimeout(resolve, 5));

  async function session(token: string) {
    const me = await http().get('/auth/me').auth(token, { type: 'bearer' }).expect(200);
    const write = (method: 'post' | 'put' | 'delete', path: string, body: object = {}) =>
      http()
        [method](path)
        .auth(token, { type: 'bearer' })
        .set('Origin', ORIGIN)
        .set('X-CSRF-Token', me.body.csrf_token)
        .send(body);
    const list = async () => {
      const res = await http().get('/ai-inbox').auth(token, { type: 'bearer' }).expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      return AiInbox.parse(res.body);
    };
    return {
      token,
      write,
      get: (path: string) => http().get(path).auth(token, { type: 'bearer' }),
      list,
      item: async (id: string) => (await list()).items.find((i) => i.message_id === id),
      state: async (id: string) =>
        (await list()).items.find((i) => i.message_id === id)?.state ?? 'absent',
      handoff: async (id: string) => (await write('post', `/ai-inbox/${id}/handoff`)).status,
      dismiss: async (id: string) => (await write('post', `/ai-inbox/${id}/dismiss`)).status,
    };
  }

  /** `a` owns the AI and the inbox; `b` asks. */
  async function world() {
    const { a, b, rooms } = await twoUsersThreeRooms(t);
    const roomId = rooms.shared;
    let { access } = await connectAgentWithAccess(t, a.token, { clientId });
    const owner = await session(a.token);
    const asker = await session(b.token);
    const question = (at: number, room = roomId) => ({
      id: randomUUID(),
      roomId: room,
      userId: b.userId as string | null,
      authorKind: 'human' as const,
      text: '토요일에 시간 돼?',
      mentions: [a.userId],
      createdAt: new Date(at),
    });
    const ask = async (at = Date.now(), change: object = {}) =>
      (await db.message.create({ data: { ...question(at), ...change } })).id;
    const askAll = async (room = roomId, from = b.userId) => {
      const made = await t.app
        .get(MentionAllService)
        .createQuestion(room, from, '모두 어때?', [], undefined);
      if (!made) throw new Error('not posted');
      return { id: made.message.id, end: made.expiresAt.getTime() };
    };
    return {
      a,
      b,
      roomId,
      owner,
      asker,
      ask,
      askAll,
      many: async (count: number, at: (i: number) => number, room = (_i: number) => roomId) => {
        const data = Array.from({ length: count }, (_, i) => question(at(i), room(i)));
        await db.message.createMany({ data });
        return data.map((row) => row.id);
      },
      answerAll: (ids: string[], at: number, change: object = {}) =>
        db.message.createMany({
          data: ids.map((id) => ({
            roomId,
            userId: a.userId as string | null,
            authorKind: 'agent' as const,
            text: '네',
            replyToId: id,
            createdAt: new Date(at),
            ...change,
          })),
        }),
      room: async (name = '다른 모임') => {
        const room = await db.room.create({
          data: {
            name,
            ownerId: b.userId,
            inviteCode: randomUUID(),
            members: { create: [{ userId: a.userId }, { userId: b.userId }] },
          },
        });
        await bindRoomsForUser(t, a.userId, [room.id]);
        return room.id;
      },
      /** The connected AI's own post. */
      post: async (id: string, text = '네 좋아요') => {
        const res = await http()
          .post(`/agent/rooms/${roomId}/messages`)
          .auth(access, { type: 'bearer' })
          .send({ text, reply_to: id });
        return (res.body.status ?? res.status) as string | number;
      },
      read: async () => {
        const res = await http()
          .get(`/agent/rooms/${roomId}/messages`)
          .auth(access, { type: 'bearer' });
        return JSON.stringify(res.body);
      },
      /** Dadeul's instant answer, through the same single posting path. */
      proxy: async (id: string, text = '저녁에 가능해요') =>
        (
          await t.app.get(MessagesService).post({
            roomId,
            userId: a.userId,
            authorKind: 'proxy',
            text,
            replyToId: id,
          })
        ).status,
      copySource: async () => {
        const other = await db.room.create({
          data: {
            name: '옮긴 방',
            inviteCode: randomUUID(),
            members: { create: { userId: a.userId } },
          },
        });
        await db.message.create({
          data: { roomId: other.id, authorKind: 'system', kind: 'system', text: COPIED },
        });
      },
      hold: () =>
        db.heldMessage.findFirstOrThrow({
          where: { roomId, ownerId: a.userId, status: 'pending' },
        }),
      card: async () => {
        const stored = await t.app.get(CardsService).update(a.userId, {
          room_id: roomId,
          card: {
            room_id: roomId,
            valid_until: new Date(clock.now().getTime() + DAY).toISOString(),
            availability: [
              { start: '2027-01-09T18:00+09:00', end: '2027-01-09T23:00+09:00', status: 'free' },
            ],
          },
        });
        expect(stored.ok).toBe(true);
      },
      access: async (allowed: boolean, room = roomId) => {
        await nap();
        await owner.write('put', `/rooms/${room}/ai-access`, { allowed }).expect(200);
        await nap();
      },
      swap: async () => {
        await db.agentGrant.deleteMany({ where: { userId: a.userId } });
        await nap();
        ({ access } = await connectAgent(t, a.token, { clientId }));
      },
      rejoin: async () => {
        const room = await db.room.findUniqueOrThrow({ where: { id: roomId } });
        const successorId = room.ownerId === a.userId ? { successorId: b.userId } : {};
        await owner.write('post', `/rooms/${roomId}/leave`, successorId).expect(204);
        return async () => {
          await nap();
          await owner.write('post', '/rooms/join', { invite_code: room.inviteCode }).expect(200);
        };
      },
      marks: () => db.aiInboxMark.count({ where: { ownerId: a.userId } }),
    };
  }
  const ids = (inbox: AiInbox) => inbox.items.map((i) => i.message_id);

  describe('US1.1, US1.3, US1.4 one list with server states (T012)', () => {
    it('lists three rooms in the order the questions leave', async () => {
      const w = await world();
      const [second, third] = [await w.room('둘째 방'), await w.room('셋째 방')];
      const now = Date.now();
      const late = await w.ask(now - HOUR);
      const own = await w.askAll(second, w.a.userId);
      const soon = await w.ask(now - 23 * HOUR, { roomId: third });
      const all = await w.askAll();
      const list = await w.owner.list();
      expect(ids(list)).toEqual([own.id, all.id, soon, late]);
      expect(list.has_more).toBe(false);
      expect(list.items[1]).toEqual({
        kind: 'mention_all',
        room_id: w.roomId,
        room_name: '공통 방',
        message_id: all.id,
        sender_name: '다라',
        text: '모두 어때?',
        sent_at: expect.any(String),
        expires_at: new Date(all.end).toISOString(),
        provider: 'claude',
        state: 'available',
      });
      expect(list.items[2]).toMatchObject({
        kind: 'mention',
        room_name: '셋째 방',
        sent_at: new Date(now - 23 * HOUR).toISOString(),
        expires_at: new Date(now + HOUR).toISOString(),
        state: 'available',
      });
    });

    it('opens the handoff at 10 seconds without a timer, and ends at 5 minutes', async () => {
      const w = await world();
      await w.card();
      const all = await w.askAll();
      const start = all.end - 5 * MINUTE;
      // A restarted server has no running sweep for this question.
      (t.app.get(MentionAllService) as unknown as { stopTimer(): void }).stopTimer();
      frozen = start + 10 * SECOND - 1;
      expect(await w.owner.state(all.id)).toBe('waiting_proxy');
      expect(await w.owner.handoff(all.id)).toBe(404);
      frozen = start + 10 * SECOND;
      expect(await w.owner.state(all.id)).toBe('available');
      expect(await w.owner.handoff(all.id)).toBe(204);
      frozen = all.end - 1;
      expect(await w.owner.state(all.id)).toBe('handed_off');
      frozen = all.end;
      expect(await w.owner.state(all.id)).toBe('absent');
      expect(await w.owner.handoff(all.id)).toBe(404);
    });

    it.each(['mention', 'mention_all'] as const)(
      '%s: handed off, held, rejected, held again, approved',
      async (kind) => {
        const w = await world();
        await w.copySource();
        const question = kind === 'mention' ? await w.ask() : (await w.askAll()).id;
        expect(await w.owner.handoff(question)).toBe(204);
        const first = await db.aiInboxMark.findFirstOrThrow({ where: { messageId: question } });
        await nap();
        expect(await w.owner.handoff(question)).toBe(204);
        const again = await db.aiInboxMark.findFirstOrThrow({ where: { messageId: question } });
        expect(again.handedOffAt?.getTime()).toBeGreaterThan(first.handedOffAt?.getTime() ?? 0);
        expect(again).toEqual({ ...first, handedOffAt: again.handedOffAt });
        expect(await w.owner.state(question)).toBe('handed_off');

        const held = `/rooms/${w.roomId}/held`;
        expect(await w.post(question, COPIED)).toBe('held');
        expect(await w.owner.state(question)).toBe('needs_review');
        expect(await w.owner.handoff(question)).toBe(404);
        await w.owner.write('post', `${held}/${(await w.hold()).id}/reject`).expect(204);
        expect(await w.owner.state(question)).toBe('handed_off');
        expect(await w.post(question, COPIED)).toBe('held');
        const res = await w.owner.write('post', `${held}/${(await w.hold()).id}/approve`);
        expect(res.status).toBe(200);
        expect(await w.owner.item(question)).toMatchObject({
          kind,
          state: 'answered',
          answer_message_id: res.body.id,
        });
        expect(await w.owner.handoff(question)).toBe(404);
      },
    );

    it('a press posts nothing, calls no model or guard, and sends no event', async () => {
      const w = await world();
      const question = await w.ask();
      const all = await w.askAll();
      const events: unknown[] = [];
      for (const { token } of [w.a, w.b]) {
        const socket = await connectChat(t.url, token);
        sockets.push(socket);
        socket.onAny((...event) => events.push(event));
      }
      const before = await db.message.count({ where: { roomId: w.roomId } });
      guard.reset();
      await w.owner.list();
      for (const id of [question, all.id]) expect(await w.owner.handoff(id)).toBe(204);
      expect(await w.owner.dismiss(question)).toBe(204);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(events).toEqual([]);
      expect(await db.message.count({ where: { roomId: w.roomId } })).toBe(before);
      expect(model.reply).not.toHaveBeenCalled();
      expect([...guard.moderationCalls, ...guard.guardrailCalls]).toEqual([]);
      expect(await db.agentAuditEntry.count({ where: { roomId: w.roomId, kind: 'read' } })).toBe(0);
    });
  });

  describe('US1.7 personal mentions (T026)', () => {
    it('ends at 24 hours, or 5 minutes after the answer if that is sooner', async () => {
      const w = await world();
      const now = Date.now();
      const at = async (id: string, ms: number) => {
        frozen = ms;
        return w.owner.state(id);
      };
      const open = await w.ask(now - DAY + HOUR);
      const end = now + HOUR;
      expect(await at(open, end - 1)).toBe('available');
      expect(await at(open, end)).toBe('absent');
      expect(await w.owner.handoff(open)).toBe(404);

      const answered = await w.ask(now - HOUR);
      await w.answerAll([answered], now);
      frozen = now;
      expect(await w.owner.item(answered)).toMatchObject({
        state: 'answered',
        expires_at: new Date(now + 5 * MINUTE).toISOString(),
      });
      expect(await at(answered, now + 5 * MINUTE - 1)).toBe('answered');
      expect(await at(answered, now + 5 * MINUTE)).toBe('absent');

      const old = await w.ask(now - DAY + 2 * MINUTE);
      await w.answerAll([old], now);
      frozen = now;
      expect((await w.owner.item(old))?.expires_at).toBe(new Date(now + 2 * MINUTE).toISOString());
      expect(await at(old, now + 2 * MINUTE - 1)).toBe('answered');
      expect(await at(old, now + 2 * MINUTE)).toBe('absent');
    });

    it('counts only an answer in the owner’s name linked to the question', async () => {
      const w = await world();
      const question = await w.ask();
      const now = Date.now();
      await w.answerAll([question], now, { authorKind: 'system', kind: 'system', userId: null });
      await w.answerAll([question], now, { userId: w.b.userId });
      await w.answerAll([question], now, { authorKind: 'human' });
      expect(await w.owner.state(question)).toBe('available');
      // The same once those posts are older than the five minutes an answered question stays.
      const earlier = await w.ask(now - HOUR);
      for (const change of [{ userId: w.b.userId }, { authorKind: 'human' }])
        await w.answerAll([earlier], now - 10 * MINUTE, change);
      expect(await w.owner.state(earlier)).toBe('available');
      expect(await w.owner.handoff(question)).toBe(204);
      expect(await w.post(question)).toBe('posted');
      const answer = await db.message.findFirstOrThrow({
        where: { replyToId: question, userId: w.a.userId, authorKind: 'agent' },
      });
      const first = await w.owner.item(question);
      expect(first).toMatchObject({ state: 'answered', answer_message_id: answer.id });
      // A second answer is an ordinary post: it neither replaces the first nor restarts its time.
      await w.ask(Date.now(), { mentions: [] });
      expect(await w.post(question, '하나 더')).toBe('posted');
      expect(await w.owner.item(question)).toEqual(first);

      const instant = await w.ask();
      expect(await w.proxy(instant)).toBe('posted');
      expect(await w.owner.state(instant)).toBe('answered');
    });

    it('a fixed notice does not end it, and a one-time share (055) does', async () => {
      const w = await world();
      await t.app
        .get(CardsService)
        .saveManual(w.a.userId, w.roomId, { food: { avoid: ['합성마라'], like: [] } } as never);
      const privacy = `/rooms/${w.roomId}/privacy`;
      const { levels } = (await w.owner.get(privacy).expect(200)).body;
      await w.owner
        .write('post', privacy, { levels: { food: 'none' }, expectedLevels: { food: levels.food } })
        .expect(200);
      const posted = await t.app.get(MessagesService).post({
        roomId: w.roomId,
        userId: w.b.userId,
        authorKind: 'human',
        text: '못 먹는 거 있어?',
        mentions: [w.a.userId],
      });
      if (posted.status !== 'posted') throw new Error('not posted');
      await t.app.get(ProxyRuntime).onHumanMessage(posted.message);
      expect(
        await db.message.count({ where: { roomId: w.roomId, authorKind: 'system' } }),
      ).toBeGreaterThan(0);
      expect(await w.owner.state(posted.message.id)).toBe('available');
      const base = `/rooms/${w.roomId}/one-time-shares`;
      const [share] = (await w.owner.get(base).expect(200)).body.shares;
      await w.owner
        .write('post', `${base}/${share.id}/send`, {
          text: share.text,
          membership_version: share.membership_version,
        })
        .expect(200);
      expect(await w.owner.state(posted.message.id)).toBe('answered');
    });

    it.each(['answered', 'just answered', 'dismissed', 'closed'] as const)(
      '100 newer %s questions do not push out an older one',
      async (kind) => {
        const w = await world();
        const now = Date.now();
        const old = await w.ask(now - 3 * HOUR);
        const other = kind === 'closed' ? await w.room() : w.roomId;
        const newer = await w.many(
          100,
          (i) => now - HOUR + i,
          () => other,
        );
        if (kind === 'answered') await w.answerAll(newer, now - 30 * MINUTE);
        if (kind === 'just answered') await w.answerAll(newer, now - MINUTE);
        if (kind === 'dismissed')
          await db.aiInboxMark.createMany({
            data: newer.map((messageId) => ({
              ownerId: w.a.userId,
              messageId,
              dismissedAt: new Date(now),
              expiresAt: new Date(now + DAY),
            })),
          });
        if (kind === 'closed') {
          await w.access(false, other);
          await w.access(true, other);
        }
        const list = await w.owner.list();
        expect(list.has_more).toBe(false);
        expect(list.items).toHaveLength(kind === 'just answered' ? 101 : 1);
        expect(list.items.find((i) => i.message_id === old)?.state).toBe('available');
      },
    );

    it.each([
      ['one room', 'dismiss'],
      ['one room', 'answer'],
      ['three rooms at the same moment', 'dismiss'],
      ['three rooms at the same moment', 'answer'],
    ] as const)(
      'shows the newest 100 of 101 in %s, and the last after one %s',
      async (shape, how) => {
        const w = await world();
        const now = Date.now();
        const same = shape !== 'one room';
        const rooms = same ? [w.roomId, await w.room(), await w.room()] : [w.roomId];
        const at = (i: number) => (same ? now - HOUR : now - HOUR + i);
        const made: string[] = await w.many(100, at, (i) => rooms[i % rooms.length] as string);
        const full = await w.owner.list();
        expect([full.items.length, full.has_more]).toEqual([100, false]);

        made.push(await w.ask(at(100)));
        const capped = await w.owner.list();
        const missing = made.filter((id) => !ids(capped).includes(id));
        expect([capped.items.length, capped.has_more]).toEqual([100, true]);
        expect(missing).toEqual([same ? [...made].sort()[0] : made[0]]);
        expect(await w.owner.list()).toEqual(capped);

        const gone = capped.items.find((i) => i.room_id === w.roomId) as AiInboxItem;
        if (how === 'dismiss') expect(await w.owner.dismiss(gone.message_id)).toBe(204);
        else expect(await w.post(gone.message_id)).toBe('posted');
        const after = await w.owner.list();
        expect(after.has_more).toBe(false);
        expect(after.items.filter((i) => i.state === 'available')).toHaveLength(100);
        expect(ids(after)).toContain(missing[0]);
        expect(ids(after).includes(gone.message_id)).toBe(how === 'answer');
      },
    );
  });

  describe('US1.8 removing a question from the list (T027)', () => {
    it('removes it on every device and changes nothing for the AI', async () => {
      const w = await world();
      const question = await w.ask();
      const { token } = await t.app.get(SessionService).create(w.a.userId);
      const phone = await session(token);
      expect(await phone.state(question)).toBe('available');
      expect(await w.owner.dismiss(question)).toBe(204);
      expect(await w.owner.dismiss(question)).toBe(204);
      expect(await phone.state(question)).toBe('absent');
      expect(await w.owner.handoff(question)).toBe(404);
      expect(await w.read()).toContain(question);
      expect(await w.post(question)).toBe('posted');
      expect(await w.owner.dismiss(question)).toBe(204);
    });

    it.each(['answer', 'hold', 'instant answer'] as const)(
      'stays away after a late %s',
      async (late) => {
        const w = await world();
        await w.copySource();
        const question = await w.ask();
        expect(await w.owner.handoff(question)).toBe(204);
        expect(await w.owner.dismiss(question)).toBe(204);
        if (late === 'answer') expect(await w.post(question)).toBe('posted');
        if (late === 'instant answer') expect(await w.proxy(question)).toBe('posted');
        if (late === 'hold') expect(await w.post(question, COPIED)).toBe('held');
        const now = Date.now();
        for (const ms of [0, 4 * MINUTE, 5 * MINUTE + SECOND]) {
          frozen = now + ms;
          expect(await w.owner.state(question)).toBe('absent');
        }
        frozen = null;
        if (late !== 'hold') return;
        const held = `/rooms/${w.roomId}/held`;
        const waiting = (await w.owner.get(held).expect(200)).body;
        expect(waiting).toHaveLength(1);
        await w.owner.write('post', `${held}/${waiting[0].id}/approve`).expect(200);
        expect(await w.owner.state(question)).toBe('absent');
      },
    );

    it('refuses @모두 and questions that already left', async () => {
      const w = await world();
      const all = await w.askAll();
      const answered = await w.ask();
      await w.answerAll([answered], Date.now());
      const expired = await w.ask(Date.now() - DAY);
      for (const id of [all.id, answered, expired]) expect(await w.owner.dismiss(id)).toBe(404);
      expect(await w.marks()).toBe(0);
      expect(await w.owner.state(all.id)).toBe('available');
    });

    it('deletes its records on time and with the question, room or account', async () => {
      const w = await world();
      const now = Date.now();
      const question = await w.ask(now - HOUR);
      const all = await w.askAll();
      await w.owner.handoff(all.id);
      await w.owner.dismiss(question);
      const inbox = t.app.get(AiInboxService);
      const marked = async () =>
        (await db.aiInboxMark.findMany({ where: { ownerId: w.a.userId } })).map((m) => m.messageId);
      frozen = all.end - 1;
      await inbox.purge();
      expect((await marked()).sort()).toEqual([all.id, question].sort());
      frozen = all.end;
      await inbox.purge();
      expect(await marked()).toEqual([question]);
      frozen = now + 23 * HOUR - 1;
      await inbox.purge();
      expect(await marked()).toEqual([question]);
      // What starting the server and its timer run.
      frozen = now + 23 * HOUR;
      const timer = vi.spyOn(globalThis, 'setInterval');
      inbox.onModuleDestroy();
      inbox.onModuleInit();
      expect(timer).toHaveBeenCalledWith(expect.any(Function), 30 * MINUTE);
      await vi.waitFor(async () => expect(await marked()).toEqual([]));
      frozen = null;

      const [first, second] = [await w.ask(), await w.ask()];
      const third = await w.ask(Date.now(), { roomId: await w.room() });
      for (const id of [first, second, third]) expect(await w.owner.dismiss(id)).toBe(204);
      await db.message.delete({ where: { id: first } });
      expect(await w.marks()).toBe(2);
      await db.room.delete({ where: { id: w.roomId } });
      expect(await marked()).toEqual([third]);
      await w.owner.write('delete', '/auth/me').expect(204);
      expect(await w.marks()).toBe(0);
      expect(await db.message.count({ where: { id: third } })).toBe(1);
    });
  });

  describe('US3.1, US3.2 permissions (T013)', () => {
    async function listed() {
      const w = await world();
      const other = await w.room('남는 방');
      const kept = await w.ask(Date.now(), { roomId: other });
      const open = await w.ask();
      const answered = await w.ask();
      await w.post(answered);
      const all = await w.askAll();
      const allAnswered = await w.askAll();
      expect(await w.post(allAnswered.id)).toBe('posted');
      expect(await w.owner.handoff(open)).toBe(204);
      const everything = [kept, open, answered, all.id, allAnswered.id];
      expect(ids(await w.owner.list()).sort()).toEqual([...everything].sort());
      return { w, kept, open, answered, all: all.id, allAnswered: allAnswered.id, other };
    }

    it('turning a room off hides all of it, and on again brings nothing back', async () => {
      const { w, kept, open, all } = await listed();
      await w.access(false);
      const off = await w.owner.list();
      expect(ids(off)).toEqual([kept]);
      expect(JSON.stringify(off)).not.toContain('공통 방');
      for (const id of [open, all]) expect(await w.owner.handoff(id)).toBe(404);
      const during = await w.ask();
      await w.access(true);
      expect(ids(await w.owner.list())).toEqual([kept]);
      for (const id of [open, during]) expect(await w.owner.dismiss(id)).toBe(404);
      const fresh = await w.ask();
      expect(ids(await w.owner.list()).sort()).toEqual([kept, fresh].sort());
    });

    it('leaving hides the room; coming back returns only personal mentions', async () => {
      const { w, kept, open, answered } = await listed();
      const join = await w.rejoin();
      expect(ids(await w.owner.list())).toEqual([kept]);
      expect(await w.owner.handoff(open)).toBe(404);
      await join();
      expect(ids(await w.owner.list())).toEqual([kept]);
      await w.access(true);
      const fresh = await w.askAll();
      expect(ids(await w.owner.list()).sort()).toEqual([kept, open, answered, fresh.id].sort());
    });

    it('a new AI gets no @모두 and was never asked the personal mentions', async () => {
      const { w, open, answered } = await listed();
      await w.swap();
      expect(await w.owner.list()).toEqual({ items: [], has_more: false });
      await w.access(true);
      const list = await w.owner.list();
      expect(ids(list).sort()).toEqual([open, answered].sort());
      expect(list.items.find((i) => i.message_id === open)?.state).toBe('available');
    });

    it('an expired or removed connection lists nothing and cannot mark', async () => {
      const { w, kept } = await listed();
      const grant = { userId: w.a.userId };
      const tokens = await db.oAuthToken.findMany({ where: { grant } });
      await db.oAuthToken.updateMany({ where: { grant }, data: { expiresAt: new Date(0) } });
      expect(await w.owner.list()).toEqual({ items: [], has_more: false });
      const refused = await w.owner.write('post', `/ai-inbox/${kept}/handoff`).expect(403);
      expect(refused.body.error).toBe('ai_connection_required');
      for (const { id, expiresAt } of tokens)
        await db.oAuthToken.update({ where: { id }, data: { expiresAt } });
      expect((await w.owner.list()).items).toHaveLength(5);
      await db.agentGrant.deleteMany({ where: grant });
      expect(await w.owner.list()).toEqual({ items: [], has_more: false });
      expect(await w.owner.dismiss(kept)).toBe(403);
    });

    it('drops a deleted question, and @모두 outside a narrower scope for good (US3.3)', async () => {
      const { w, kept, open, answered, all } = await listed();
      await db.message.delete({ where: { id: open } });
      expect(await w.owner.state(open)).toBe('absent');
      const scope = (scope: string) =>
        w.owner.write('post', `/rooms/${w.roomId}/privacy`, { scope }).expect(200);
      await scope('mentions');
      expect(ids(await w.owner.list()).sort()).toEqual([kept, answered].sort());
      await scope('schedule_signals');
      expect(await w.owner.state(all)).toBe('absent');
      expect(await w.owner.handoff(all)).toBe(404);
      await db.agentRoomBinding.updateMany({
        where: { roomId: w.roomId, userId: w.a.userId },
        data: { revokedAt: new Date() },
      });
      expect(ids(await w.owner.list())).toEqual([kept]);
      expect(await w.owner.dismiss(answered)).toBe(404);
    });

    it('a press that waits for the room sees the answer posted meanwhile', async () => {
      const w = await world();
      const question = await w.ask();
      let press: Promise<number> | undefined;
      await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${w.roomId} FOR UPDATE`;
        press = w.owner.handoff(question);
        await new Promise((resolve) => setTimeout(resolve, 300));
        await tx.message.create({
          data: {
            roomId: w.roomId,
            userId: w.a.userId,
            authorKind: 'agent',
            text: '네',
            replyToId: question,
          },
        });
      });
      expect(await press).toBe(404);
      expect(await w.marks()).toBe(0);
      expect(await w.owner.state(question)).toBe('answered');
    });
  });

  describe('US3.4, FR-011 nobody else (T014)', () => {
    it('answers everyone who may not mark a question the same way', async () => {
      const w = await world();
      const question = await w.ask();
      const stranger = await session((await signInConnected(t, uniqueEmail('out'), '바깥')).token);
      const answered = await w.ask();
      await w.post(answered);
      const expired = await w.ask(Date.now() - DAY);
      const chat = await w.ask(Date.now(), { mentions: [] });
      const fromAi = await w.ask(Date.now(), { authorKind: 'agent' });
      // Even an AI that may read the whole room is not asked by someone else's question.
      await w.owner
        .write('post', `/rooms/${w.roomId}/privacy`, { scope: 'full_room', consent: true })
        .expect(200);
      for (const action of ['handoff', 'dismiss']) {
        const bodies = [];
        for (const [who, id] of [
          [w.owner, randomUUID()],
          [w.owner, answered],
          [w.owner, expired],
          [w.owner, chat],
          [w.owner, fromAi],
          [w.owner, '%00'],
          [w.owner, 'x'.repeat(200)],
          [w.asker, question],
          [stranger, question],
        ] as const) {
          const res = await who.write('post', `/ai-inbox/${id}/${action}`);
          bodies.push([res.status, res.body, res.headers['cache-control']]);
        }
        expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
        expect(bodies[0]?.[0]).toBe(404);

        const path = `/ai-inbox/${question}/${action}`;
        await http().post(path).expect(401);
        await http().post(path).auth(w.a.token, { type: 'bearer' }).expect(403);
        await http()
          .post(path)
          .auth(w.a.token, { type: 'bearer' })
          .set('Origin', ORIGIN)
          .set('X-CSRF-Token', 'wrong')
          .expect(403);
      }
      await http().get('/ai-inbox').expect(401);
      expect(ids(await w.asker.list())).toEqual([]);
      expect(ids(await stranger.list())).toEqual([]);
      expect(await db.aiInboxMark.count({ where: { messageId: question } })).toBe(0);
      expect(await w.owner.state(question)).toBe('available');
    });

    it('looks the same to the asker and another member whatever the owner does, and logs no content', async () => {
      const logs = new CaptureLogger();
      t.app.useLogger(logs);
      const seen: Record<string, unknown> = {};
      try {
        for (const act of ['nothing', 'look', 'hand off', 'remove', 'hold'] as const) {
          const w = await world();
          await w.copySource();
          const third = await signInConnected(t, uniqueEmail('third'), '마바');
          await db.roomMember.create({ data: { roomId: w.roomId, userId: third.userId } });
          const others = [w.asker, await session(third.token)];
          const events: unknown[][] = [[], []];
          for (const [i, { token }] of others.entries()) {
            const socket = await connectChat(t.url, token);
            sockets.push(socket);
            socket.onAny((name) => events[i]?.push(name));
          }
          const question = await w.ask();
          const all = await w.askAll();
          if (act !== 'nothing') await w.owner.list();
          if (act === 'hand off')
            for (const id of [question, all.id]) expect(await w.owner.handoff(id)).toBe(204);
          if (act === 'remove') expect(await w.owner.dismiss(question)).toBe(204);
          if (act === 'hold') {
            expect(await w.post(question, COPIED)).toBe('held');
            await w.owner.list();
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
          const views = [];
          for (const other of others)
            views.push([
              (await other.get(`/rooms/${w.roomId}/messages`).expect(200)).body,
              await other.list(),
            ]);
          const shape = JSON.stringify([events, views], (key, value) =>
            /(^|_)(id|at)$/.test(key) || key === 'mentions' ? typeof value : value,
          );
          seen[act] = shape.replaceAll(all.id, 'all');
          expect(seen[act], act).toEqual(seen.nothing);
        }
      } finally {
        t.app.useLogger(false);
      }
      const text = logs.lines.join('\n');
      for (const secret of ['토요일에 시간', '모두 어때', '공통 방', 'handed_off', 'dismiss'])
        expect(text).not.toContain(secret);
    });
  });

  it('keeps pressing, answering and turning access off consistent when they meet', async () => {
    for (let i = 0; i < 8; i++) {
      const w = await world();
      const question = await w.ask();
      const statuses = await Promise.all([
        w.owner.handoff(question),
        w.owner.dismiss(question),
        w.post(question),
        w.owner.list().then(() => 200),
        ...(i % 2
          ? [
              w.owner
                .write('put', `/rooms/${w.roomId}/ai-access`, { allowed: false })
                .then((r) => r.status),
            ]
          : []),
      ]);
      expect([204, 404]).toContain(statuses[0]);
      expect([204, 404]).toContain(statuses[1]);
      expect(['posted', 404, 'denied', 403]).toContain(statuses[2]);
      const state = await w.owner.state(question);
      if (i % 2 || statuses[1] === 204) expect(state).toBe('absent');
      else expect(state).toBe('answered');
    }
  });
});
