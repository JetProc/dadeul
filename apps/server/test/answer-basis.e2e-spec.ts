import { Logger } from '@nestjs/common';
import request from 'supertest';
import { AuditService } from '../src/audit/audit.service.js';
import { CardsService } from '../src/cards/cards.service.js';
import { MentionAllService } from '../src/chat/mention-all.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import { RoomsService } from '../src/chat/rooms.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { HeldMessagesService } from '../src/privacy/held-messages.service.js';
import type { ProxyModel, ProxyModelInput } from '../src/proxy/proxy-model.js';
import { ProxyRuntime } from '../src/proxy/proxy-runtime.js';
import {
  connectChat,
  createTestApp,
  FakeClock,
  hasDatabase,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';
import { privacyEdit } from './privacy-edit.js';

const SECRET = '합성숨김표식';
const DAY = 24 * 60 * 60 * 1000;

class FakeModel implements ProxyModel {
  inputs: ProxyModelInput[] = [];
  text = '토요일 저녁에 비어 있대요';
  async reply(input: ProxyModelInput) {
    this.inputs.push(input);
    return this.text;
  }
}

describe.skipIf(!hasDatabase)('answer basis (spec 051 US2, US3, e2e, database)', () => {
  const clock = new FakeClock();
  const model = new FakeModel();
  let t: TestApp;
  let db: PrismaService;

  beforeAll(async () => {
    t = await createTestApp(undefined, { clock, proxyModel: model });
    db = t.app.get(PrismaService);
  });
  afterAll(async () => {
    await t.app.close();
  });
  beforeEach(() => {
    model.inputs = [];
    model.text = '토요일 저녁에 비어 있대요';
  });

  /** `a` asks, `b` owns the AI that answers. */
  async function world() {
    const { a, b, rooms } = await twoUsersThreeRooms(t);
    const roomId = rooms.shared;
    const http = request(t.app.getHttpServer());
    const cards = t.app.get(CardsService);
    const ask = async (text: string) => {
      const posted = await t.app.get(MessagesService).post({
        roomId,
        userId: a.userId,
        authorKind: 'human',
        text,
        mentions: [b.userId],
      });
      if (posted.status !== 'posted') throw new Error('Expected a posted question');
      await t.app.get(ProxyRuntime).onHumanMessage(posted.message);
      return db.message.findFirstOrThrow({ where: { roomId, replyToId: posted.message.id } });
    };
    return {
      a,
      b,
      rooms,
      roomId,
      http,
      ask,
      basis: (token: string, ids: string[], room = roomId) =>
        http
          .get(`/audit/rooms/${room}/answer-basis`)
          .query({ message_ids: ids.join(',') })
          .auth(token, { type: 'bearer' }),
      privacy: (levels: object) =>
        http
          .post(`/rooms/${roomId}/privacy`)
          .auth(b.token, { type: 'bearer' })
          .send(privacyEdit(levels)),
      manual: () =>
        cards.saveManual(b.userId, roomId, {
          busy_reasons: [
            { start: '2026-12-26T10:00Z', end: '2026-12-26T11:00Z', title: `${SECRET} 제목` },
          ],
          food: { avoid: ['합성 음식', `${SECRET} 음식`], like: [] },
          routines: [{ days: [6], start: '19:00', end: '20:00', label: `${SECRET} 리듬` }],
        }),
      delegated: () =>
        cards.update(b.userId, {
          room_id: roomId,
          card: {
            room_id: roomId,
            valid_until: new Date(clock.now().getTime() + 3 * DAY).toISOString(),
            busy_reasons: [
              { start: '2026-12-26T10:00Z', end: '2026-12-26T11:00Z', title: `${SECRET} 제목` },
            ],
            origin: { station: '합성역' },
            food: { avoid: [`${SECRET} 음식`], like: [] },
          },
        }),
    };
  }
  const BUSY = '한국 시간 2026-12-26 19:00부터 20:00까지 돼?';

  it('US2.1 records the item each rule used, its level then, and names of what was left out', async () => {
    const w = await world();
    await w.privacy({ food: 'preferences', routines: 'summary' }).expect(200);
    await w.manual();
    const time = await w.ask(BUSY);
    const food = await w.ask('합성 음식 먹을 수 있어?');
    const list = await w.ask('못 먹는 거 있어?');
    const routine = await w.ask('토요일 19:00부터 19:30까지 생활 리듬 괜찮아?');
    expect(time).toMatchObject({ authorKind: 'proxy', text: '어려워요.' });
    const res = await w.basis(w.b.token, [time.id, food.id, list.id, routine.id]).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.entries).toHaveLength(4);
    expect(res.body.entries).toEqual(
      expect.arrayContaining([
        {
          message_id: time.id,
          made_by: 'rule',
          used: [{ item: 'time', level: 'availability' }],
          withheld: ['busy_titles', 'exact_times'],
        },
        {
          message_id: food.id,
          made_by: 'rule',
          used: [{ item: 'food', level: 'preferences' }],
          withheld: ['food_list'],
        },
        {
          message_id: list.id,
          made_by: 'rule',
          used: [{ item: 'food', level: 'preferences' }],
          withheld: [],
        },
        {
          message_id: routine.id,
          made_by: 'rule',
          used: [{ item: 'routines', level: 'summary' }],
          withheld: ['routine_labels', 'routine_times'],
        },
      ]),
    );
  });

  it('US2.2 records exactly the items the model was given, whatever the answer claims', async () => {
    const w = await world();
    await w.delegated();
    model.text = '예산과 음식 취향을 확인하고 답했어요';
    const answer = await w.ask('이번 주 어때?');
    const given = model.inputs[0]?.publicCard ?? {};
    expect(Object.keys(given).sort()).toEqual(['busy', 'origin', 'room_id', 'valid_until']);
    expect((await w.basis(w.b.token, [answer.id]).expect(200)).body.entries).toEqual([
      {
        message_id: answer.id,
        made_by: 'model',
        used: [
          { item: 'time', level: 'availability' },
          { item: 'location', level: 'station' },
        ],
        withheld: ['busy_titles', 'food'],
      },
    ]);
  });

  it('US2.3 records nothing for a connected AI’s own post or when no item was given', async () => {
    const w = await world();
    await w.delegated();
    const posted = await t.app.get(MessagesService).post({
      roomId: w.roomId,
      userId: w.b.userId,
      authorKind: 'agent',
      text: '캘린더와 시간 공개 설정을 보고 답했어요',
      basis: { made_by: 'model', used: [{ item: 'time', level: 'details' }], withheld: [] },
    });
    if (posted.status !== 'posted') throw new Error('Expected an agent post');
    await w.privacy({ time: 'none', location: 'none' }).expect(200);
    const empty = await w.ask('주말 어때?');
    expect(empty.authorKind).toBe('proxy');
    const res = await w.basis(w.b.token, [posted.message.id, empty.id]).expect(200);
    expect(res.body).toEqual({ entries: [] });
    const audits = await db.agentAuditEntry.findMany({ where: { roomId: w.roomId } });
    expect(JSON.stringify(audits.map(({ snapshot }) => snapshot))).not.toContain('made_by');
  });

  it('US2.2 records the same basis for a model answer to @모두', async () => {
    const w = await world();
    await w.delegated();
    const question = await t.app
      .get(MentionAllService)
      .createQuestion(w.roomId, w.a.userId, '@모두 이번 주 어때?', [w.b.userId], undefined);
    if (!question) throw new Error('Expected an @모두 question');
    await t.app.get(ProxyRuntime).onMentionAll(question.message, w.b.userId);
    const answer = await db.message.findFirstOrThrow({
      where: { roomId: w.roomId, authorKind: 'proxy' },
    });
    expect((await w.basis(w.b.token, [answer.id]).expect(200)).body.entries).toEqual([
      {
        message_id: answer.id,
        made_by: 'model',
        used: [
          { item: 'time', level: 'availability' },
          { item: 'location', level: 'station' },
        ],
        withheld: ['busy_titles', 'food'],
      },
    ]);
    expect((await w.basis(w.a.token, [answer.id]).expect(200)).body).toEqual({ entries: [] });
  });

  it.each(['approve', 'revise'] as const)(
    'US2.3 keeps no basis for a held answer the owner sends with %s',
    async (action) => {
      const w = await world();
      await w.delegated();
      const copied = '송년회는 십이월 이십사일 저녁 가상호프에서 합니다';
      await db.message.create({
        data: { roomId: w.rooms.onlyB, authorKind: 'system', kind: 'system', text: copied },
      });
      const post = (authorKind: 'proxy' | 'agent') =>
        t.app.get(MessagesService).post({
          roomId: w.roomId,
          userId: w.b.userId,
          authorKind,
          text: `그쪽 방 얘기인데 ${copied}`,
          basis: {
            made_by: 'model',
            used: [{ item: 'time', level: 'availability' }],
            withheld: [],
          },
        });
      // The server's own answer is dropped instead of held (spec 015 P-06); only an agent's waits.
      expect((await post('proxy')).status).toBe('denied');
      expect((await post('agent')).status).toBe('held');
      const held = t.app.get(HeldMessagesService);
      const [pending] = await held.listPending(w.b.userId, w.roomId);
      if (!pending) throw new Error('Expected a held answer');
      if (action === 'approve') await held.approve(w.b.userId, w.roomId, pending.id);
      else await held.revise(w.b.userId, w.roomId, pending.id, '토요일 좋아요');
      const sent = await db.message.findFirstOrThrow({
        where: { roomId: w.roomId, authorKind: 'agent' },
      });
      expect((await w.basis(w.b.token, [sent.id]).expect(200)).body).toEqual({ entries: [] });
    },
  );

  it('US2.4, US2.5 keeps the basis and hidden values from other members, sockets and logs', async () => {
    const w = await world();
    await w.delegated();
    const logs = (['log', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(Logger.prototype, level),
    );
    const sockets = await Promise.all([w.a, w.b].map(({ token }) => connectChat(t.url, token)));
    const events: unknown[] = [];
    for (const socket of sockets) socket.onAny((...args) => events.push(args));
    try {
      const answer = await w.ask('이번 주 어때?');
      await expect
        .poll(() => events.filter((event) => JSON.stringify(event).includes(answer.id)).length)
        .toBe(2);
      await w.basis(w.b.token, [answer.id]).expect(200);
      const auth = { type: 'bearer' } as const;
      const seen = [
        (await w.basis(w.a.token, [answer.id]).expect(200)).body,
        (await w.http.get(`/rooms/${w.roomId}/messages`).auth(w.a.token, auth).expect(200)).body,
        (await w.http.get(`/audit/rooms/${w.roomId}/entries`).auth(w.a.token, auth).expect(200))
          .body,
      ];
      expect(seen[0]).toEqual({ entries: [] });
      expect((await w.basis(w.a.token, ['없는-메시지']).expect(200)).body).toEqual(seen[0]);
      const own = await w.http.get(`/rooms/${w.roomId}/messages`).auth(w.b.token, auth).expect(200);
      const shared = JSON.stringify([seen, own.body, events, logs.map((spy) => spy.mock.calls)]);
      for (const word of [SECRET, 'made_by', 'withheld', 'busy_titles', 'basis'])
        expect(shared).not.toContain(word);
      const stored = await db.agentAuditEntry.findMany({ where: { roomId: w.roomId } });
      expect(JSON.stringify(stored)).toContain('busy_titles');
      expect(JSON.stringify(stored)).not.toContain(SECRET);
    } finally {
      for (const socket of sockets) socket.close();
      for (const spy of logs) spy.mockRestore();
    }
  });

  it('US2.4, US2.5 keeps a rule answer’s basis and hidden values from sockets, others and logs', async () => {
    const w = await world();
    await w.manual();
    const logs = (['log', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(Logger.prototype, level),
    );
    const sockets = await Promise.all([w.a, w.b].map(({ token }) => connectChat(t.url, token)));
    const events: unknown[] = [];
    for (const socket of sockets) socket.onAny((...args) => events.push(args));
    try {
      const answer = await w.ask(BUSY);
      await expect
        .poll(() => events.filter((event) => JSON.stringify(event).includes(answer.id)).length)
        .toBe(2);
      const auth = { type: 'bearer' } as const;
      const seen = [
        (await w.basis(w.a.token, [answer.id]).expect(200)).body,
        (await w.http.get(`/rooms/${w.roomId}/messages`).auth(w.a.token, auth).expect(200)).body,
        (await w.http.get(`/rooms/${w.roomId}/messages`).auth(w.b.token, auth).expect(200)).body,
        (await w.http.get(`/audit/rooms/${w.roomId}/entries`).auth(w.a.token, auth).expect(200))
          .body,
      ];
      expect(seen[0]).toEqual({ entries: [] });
      expect((await w.basis(w.b.token, [answer.id]).expect(200)).body.entries).toHaveLength(1);
      const shared = JSON.stringify([seen, events, logs.map((spy) => spy.mock.calls)]);
      for (const word of [SECRET, 'made_by', 'withheld', 'busy_titles', 'exact_times', 'basis'])
        expect(shared).not.toContain(word);
    } finally {
      for (const socket of sockets) socket.close();
      for (const spy of logs) spy.mockRestore();
    }
  });

  it('US2.6 deletes the basis with the owner’s account and keeps the answer', async () => {
    const w = await world();
    await w.manual();
    const answer = await w.ask(BUSY);
    expect(await db.agentAuditEntry.count({ where: { ownerId: w.b.userId } })).toBeGreaterThan(0);
    await w.http.delete('/auth/me').auth(w.b.token, { type: 'bearer' }).expect(204);
    expect(await db.agentAuditEntry.count({ where: { ownerId: w.b.userId } })).toBe(0);
    expect((await w.basis(w.a.token, [answer.id]).expect(200)).body).toEqual({ entries: [] });
    expect(await db.message.count({ where: { id: answer.id } })).toBe(1);
  });

  it('US2.4 refuses outsiders, signed-out requests and bad ids', async () => {
    const w = await world();
    await w.manual();
    const answer = await w.ask(BUSY);
    await w.basis(w.b.token, [answer.id], w.rooms.onlyA).expect(403);
    expect((await w.basis(w.b.token, [answer.id], w.rooms.onlyB).expect(200)).body).toEqual({
      entries: [],
    });
    await w.http
      .get(`/audit/rooms/${w.roomId}/answer-basis`)
      .query({ message_ids: answer.id })
      .expect(401);
    await w.basis(w.b.token, []).expect(400);
    await w
      .basis(
        w.b.token,
        Array.from({ length: 101 }, (_, i) => `m${i}`),
      )
      .expect(400);
  });

  it('US2.6 follows audit deletion, leaving and the 30-day limit', async () => {
    const w = await world();
    await w.manual();
    const first = await w.ask(BUSY);
    const second = await w.ask('한국 시간 2026-12-26 19:30부터 20:00까지 돼?');
    const ids = async () =>
      (await w.basis(w.b.token, [first.id, second.id]).expect(200)).body.entries.map(
        (entry: { message_id: string }) => entry.message_id,
      );
    expect((await ids()).sort()).toEqual([first.id, second.id].sort());
    const entries = await t.app.get(AuditService).listForOwner(w.b.userId, w.roomId);
    const entry = entries.find(({ messages }) => messages.some(({ id }) => id === first.id));
    await w.http
      .delete(`/audit/entries/${entry?.id}`)
      .auth(w.b.token, { type: 'bearer' })
      .expect(204);
    expect(await ids()).toEqual([second.id]);
    expect(await db.message.count({ where: { id: first.id } })).toBe(1);

    await db.agentAuditEntry.updateMany({
      where: { ownerId: w.b.userId, roomId: w.roomId },
      data: { createdAt: new Date(clock.now().getTime() - 30 * DAY) },
    });
    expect(await ids()).toEqual([]);

    const other = await world();
    await other.manual();
    const left = await other.ask(BUSY);
    await t.app.get(RoomsService).leave(other.b.userId, other.roomId);
    await other.basis(other.b.token, [left.id]).expect(403);
    expect(await db.agentAuditEntry.count({ where: { ownerId: other.b.userId } })).toBe(0);
    expect(await db.message.count({ where: { id: left.id } })).toBe(1);
  });

  it('US3.1, US3.2 changes one item for the next answer and leaves the last one alone', async () => {
    const w = await world();
    await w.delegated();
    await w.privacy({ budget: 'amount' }).expect(200);
    const before = await w.ask('이번 주 어때?');
    const changed = await w.privacy({ time: 'none' }).expect(200);
    expect(changed.body).toMatchObject({
      levels: { time: 'none', location: 'station', budget: 'amount', food: 'none' },
      scope: 'schedule_signals',
    });
    const untouched = await w.http
      .get(`/rooms/${w.rooms.onlyB}/privacy`)
      .auth(w.b.token, { type: 'bearer' })
      .expect(200);
    expect(untouched.body.levels.time).toBe('availability');
    const after = await w.ask('다음 주는 어때?');
    expect(model.inputs.at(-1)?.publicCard).not.toHaveProperty('busy');
    const { entries } = (await w.basis(w.b.token, [before.id, after.id]).expect(200)).body;
    const used = (id: string) =>
      entries.find((entry: { message_id: string }) => entry.message_id === id)?.used;
    expect(used(before.id)).toContainEqual({ item: 'time', level: 'availability' });
    expect(used(after.id)).toEqual([{ item: 'location', level: 'station' }]);
    expect(await db.message.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
    await w.privacy({}).expect(400);
  });

  it('US3.4 only narrows, and still shows the basis, once the AI is disconnected', async () => {
    const w = await world();
    await w.manual();
    const answer = await w.ask(BUSY);
    await db.agentGrant.deleteMany({ where: { userId: w.b.userId } });
    await w.privacy({ time: 'details' }).expect(403);
    expect((await w.privacy({ time: 'none' }).expect(200)).body.levels.time).toBe('none');
    expect((await w.basis(w.b.token, [answer.id]).expect(200)).body.entries).toHaveLength(1);
  });
});
