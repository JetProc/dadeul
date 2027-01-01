import { randomUUID } from 'node:crypto';
import type { ChatAck, ChatMessage, ReplyProgress } from '@dadeul/room-protocol';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { AiGuardService } from '../src/ai-guard/ai-guard.service.js';
import { AuditService } from '../src/audit/audit.service.js';
import { CardsService } from '../src/cards/cards.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import { RealtimeService } from '../src/chat/realtime.service.js';
import { RoomsService } from '../src/chat/rooms.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { ProxyModel } from '../src/proxy/proxy-model.js';
import { PROXY_DAILY_LIMIT, ProxyRuntime } from '../src/proxy/proxy-runtime.js';
import {
  bindRoomsForUser,
  collect,
  connectAgentWithAccess,
  connectChat,
  createTestApp,
  emitAck,
  hasDatabase,
  registerAgent,
  signInConnected,
  type TestApp,
} from './helpers.js';

type Person = Awaited<ReturnType<typeof signInConnected>>;
type State = 'allowed' | 'not allowed' | 'expired';
const STATES: State[] = ['allowed', 'not allowed', 'expired'];

describe.skipIf(!hasDatabase)('naming an AI hides its state (spec 032 AS06, 046, e2e)', () => {
  let t: TestApp;
  let fail = false;
  let probeClient: string | undefined;
  let now = Date.now();
  const clock = { now: () => new Date(now) };
  const model: ProxyModel = {
    reply: async () => {
      if (fail) throw new Error('synthetic model failure');
      return '토요일 저녁 비어 있대요';
    },
  };
  const sockets: Socket[] = [];
  const db = () => t.app.get(PrismaService);

  beforeAll(async () => {
    t = await createTestApp(undefined, { proxyModel: model, clock });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    for (const s of sockets.splice(0)) s.close();
  });
  afterAll(async () => {
    await t.app.close();
  });

  async function setState(person: Person, roomId: string, state: State) {
    if (state !== 'not allowed') await bindRoomsForUser(t, person.userId, [roomId]);
    if (state !== 'expired') return;
    const past = new Date(0);
    await db().agentGrant.update({
      where: { userId: person.userId },
      data: { pairingRefreshExpiresAt: past },
    });
    await db().oAuthToken.updateMany({
      where: { grant: { userId: person.userId } },
      data: { expiresAt: past },
    });
  }

  /** A room with the asker and `count` others who all saved an AI profile and a card. */
  async function world(count: number) {
    const asker = await signInConnected(t, undefined, '민지');
    const others: Person[] = [];
    for (let i = 0; i < count; i++) others.push(await signInConnected(t, undefined, `준호${i}`));
    // Ties go to the smaller id, so the first one is who gets picked when state is ignored.
    others.sort((a, b) => (a.userId < b.userId ? -1 : 1));
    const room = await db().room.create({
      data: {
        name: '상태 시험 방',
        inviteCode: `s${Math.random().toString(36).slice(2)}`,
        ownerId: asker.userId,
        members: { create: [asker, ...others].map((p) => ({ userId: p.userId })) },
      },
    });
    for (const other of others) {
      await db().agentGrant.update({
        where: { userId: other.userId },
        data: { profile: { name: '보리', face: 1, color: 3 } },
      });
      // Saving a card needs the room permission; each test then sets the state it wants.
      await bindRoomsForUser(t, other.userId, [room.id]);
      const saved = await t.app.get(CardsService).update(other.userId, {
        room_id: room.id,
        card: {
          room_id: room.id,
          valid_until: new Date(Date.now() + 86_400_000).toISOString(),
          availability: [
            { start: '2026-12-26T18:00+09:00', end: '2026-12-26T23:00+09:00', status: 'free' },
          ],
        },
      });
      expect(saved.ok).toBe(true);
      await db().agentRoomBinding.deleteMany({ where: { userId: other.userId } });
    }
    const socket = await connectChat(t.url, asker.token);
    sockets.push(socket);
    const events = collect<ReplyProgress>(socket, 'mention.progress');
    const ask = async (
      targets: Person[],
      mentions: string[] = [],
      text = '토요일 저녁에 뭐 할까',
    ) => {
      const ack = await emitAck<ChatAck<ChatMessage>>(socket, 'message.send', {
        room_id: room.id,
        text,
        mentions,
        ai_targets: targets.map((p) => p.userId),
      });
      if (!ack.ok) throw new Error(ack.error.code);
      return ack.data;
    };
    const retry = (requestId: string, owner: Person) =>
      emitAck<ChatAck<true>>(socket, 'mention.retry', {
        roomId: room.id,
        requestId,
        ownerId: owner.userId,
      });
    return { asker, others, room, socket, events, ask, retry };
  }

  // Sending a message returns before the asynchronous proxy finishes. Await that actual
  // attempt rather than assuming model completion after a wall-clock delay.
  function observeAnswers() {
    const answer = vi.spyOn(t.app.get(ProxyRuntime), 'onHumanMessage');
    return async (attempts: number) => {
      await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(attempts), { timeout: 5000 });
      await Promise.all(answer.mock.results.map((result) => result.value));
    };
  }

  async function pendingRetry(httpOwner?: 'same' | 'other', text?: string) {
    const w = await world(2);
    const [a, b] = w.others as [Person, Person];
    for (const p of [a, b]) await setState(p, w.room.id, 'allowed');
    const owner = httpOwner === 'same' ? b : a;
    const conn = httpOwner ? await connectAgentWithAccess(t, owner.token) : undefined;
    if (conn)
      await db().agentGrant.update({
        where: { userId: owner.userId },
        data: { profile: { name: '보리', face: 1, color: 3 } },
      });
    const settled = observeAnswers();
    fail = true;
    const question = await w.ask([a, b], [], text);
    await settled(1);
    now += 30_000;
    fail = false;
    const calls = vi.spyOn(model, 'reply');
    const inputs = () =>
      db().agentAuditEntry.count({ where: { roomId: w.room.id, kind: 'proxy_input' } });
    expect(await inputs()).toBe(1);
    const retry = async () => {
      expect(await w.retry(question.id, b)).toEqual({ ok: true, data: true });
      await settled(2);
      expect(w.events).toEqual([]);
    };
    const replies = () =>
      db().message.findMany({
        where: { roomId: w.room.id, replyToId: question.id },
        select: { userId: true, authorKind: true },
      });
    return { w, a, b, question, retry, calls, inputs, replies, owner, conn };
  }

  it.each(['same', 'other'] as const)(
    '061 skips the retry model after a committed answer from the %s selected owner',
    async (which) => {
      const { w, owner, conn, question, retry, calls, inputs, replies } = await pendingRetry(which);
      if (!conn) throw new Error('expected connection');
      const messages = t.app.get(MessagesService);
      const route = messages.routeFixedQuestion.bind(messages);
      let status: string | undefined;
      vi.spyOn(messages, 'routeFixedQuestion').mockImplementationOnce(async (...args) => {
        const res = await request(t.app.getHttpServer())
          .post(`/agent/rooms/${w.room.id}/messages`)
          .set('Authorization', `Bearer ${conn.access}`)
          .send({ text: '먼저 온 답', reply_to: question.id });
        status = res.body.status;
        return route(...args);
      });
      await retry();
      expect(status).toBe('posted');
      expect({
        calls: calls.mock.calls.length,
        inputs: await inputs(),
        answers: await replies(),
      }).toEqual({
        calls: 0,
        inputs: 1,
        answers: [{ userId: owner.userId, authorKind: 'agent' }],
      });
    },
  );

  it.each(['model', 'output'])(
    '061 keeps a reply that commits while the retry awaits %s',
    async (phase) => {
      const { w, a, question, retry, calls, inputs, replies } = await pendingRetry();
      const messages = t.app.get(MessagesService);
      let status: string | undefined;
      const earlier = async () => {
        status = (
          await messages.post({
            roomId: w.room.id,
            userId: a.userId,
            authorKind: 'agent',
            text: '먼저 보낸 답',
            replyToId: question.id,
          })
        ).status;
      };
      if (phase === 'model')
        calls.mockImplementationOnce(async () => {
          await earlier();
          return '늦은 답';
        });
      else {
        const assess = messages.assessBotOutput.bind(messages);
        vi.spyOn(messages, 'assessBotOutput').mockImplementationOnce(async (...args) => {
          const result = await assess(...args);
          await earlier();
          return result;
        });
      }
      await retry();
      expect(status).toBe('posted');
      expect(calls).toHaveBeenCalledOnce();
      expect(await inputs()).toBe(2);
      expect(await replies()).toEqual([{ userId: a.userId, authorKind: 'agent' }]);
    },
  );

  // Keep the same source and owner set while varying the race boundary.
  it.each([
    ...['expired', 'hold', 'deleted', 'revoked', 'blocked', 'quota', 'audit'].map((change) => ({
      change,
      started: false,
    })),
    ...['expired', 'hold', 'deleted', 'revoked', 'blocked'].map((change) => ({
      change,
      started: true,
    })),
  ])('061 rechecks $change with retry generation started=$started', async ({ change, started }) => {
    const { w, a, b, question, retry, calls, inputs, replies } = await pendingRetry();
    const messages = t.app.get(MessagesService);
    const roomId = w.room.id;
    let applied = false;
    async function interrupt() {
      switch (change) {
        case 'expired':
          now += 270_000;
          break;
        case 'hold':
          await db().heldMessage.create({
            data: {
              roomId,
              ownerId: a.userId,
              authorKind: 'agent',
              replyToId: question.id,
              createdAt: clock.now(),
              expiresAt: new Date(now + 60_000),
            },
          });
          break;
        case 'deleted':
          await db().message.delete({ where: { id: question.id } });
          break;
        case 'revoked':
          await db().agentRoomBinding.deleteMany({ where: { roomId, userId: b.userId } });
          break;
        case 'blocked':
          await messages.noticeOnce(roomId, question.id, '이 질문은 답할 수 없어요');
          break;
        case 'quota':
          await db().agentAuditEntry.createMany({
            data: Array.from({ length: PROXY_DAILY_LIMIT - 1 }, () => ({
              roomId,
              ownerId: a.userId,
              answerer: 'proxy' as const,
              kind: 'proxy_input' as const,
              refs: {},
              createdAt: clock.now(),
            })),
          });
          break;
        case 'audit': {
          const audit = t.app.get(AuditService);
          const record = audit.record.bind(audit);
          vi.spyOn(audit, 'record').mockImplementation(async (entry, tx) => {
            if (entry.kind === 'proxy_input') throw new Error('synthetic audit failure');
            return record(entry, tx);
          });
          break;
        }
      }
      applied = true;
    }
    if (started) {
      calls.mockImplementationOnce(async () => {
        await interrupt();
        return '유효한 답';
      });
    } else {
      const route = messages.routeFixedQuestion.bind(messages);
      vi.spyOn(messages, 'routeFixedQuestion').mockImplementationOnce(async (...args) => {
        const result = await route(...args);
        await interrupt();
        return result;
      });
    }
    await retry();
    expect(applied).toBe(true);
    expect(calls).toHaveBeenCalledTimes(started ? 1 : 0);
    expect(await inputs()).toBe(change === 'quota' ? PROXY_DAILY_LIMIT : started ? 2 : 1);
    // The deadline bounds the retry action, not an already running response.
    expect(await replies()).toEqual(
      started && change === 'expired' ? [{ userId: b.userId, authorKind: 'proxy' }] : [],
    );
    expect(await w.retry(question.id, a)).toMatchObject({ ok: false });
  });

  it('061 checks the original selection again after asynchronous input checks', async () => {
    const { w, a, question, retry, calls, inputs, replies } = await pendingRetry();
    const guard = t.app.get(AiGuardService);
    const check = guard.checkInput.bind(guard);
    let committed = false;
    vi.spyOn(guard, 'checkInput').mockImplementationOnce(async (...args) => {
      const verdict = await check(...args);
      const early = await t.app.get(MessagesService).post({
        authorKind: 'agent',
        userId: a.userId,
        roomId: w.room.id,
        replyToId: question.id,
        text: '먼저 온 답',
      });
      committed = early.status === 'posted';
      return verdict;
    });
    await retry();
    expect(committed).toBe(true);
    expect(calls).not.toHaveBeenCalled();
    expect(await inputs()).toBe(1);
    expect(await replies()).toEqual([{ userId: a.userId, authorKind: 'agent' }]);
  });

  // With a standing rule, a retry about confirming asks the owner instead of calling a model.
  // What happens during its input check decides whether that request is still needed.
  it.each([
    { change: 'nothing', asked: 1 },
    { change: 'answer from the other owner', asked: 0 },
    { change: 'answer from the same owner', asked: 0 },
    { change: 'hold', asked: 0 },
    { change: 'blocked', asked: 0 },
    { change: 'expired', asked: 0 },
    { change: 'revoked', asked: 0 },
    { change: 'card', asked: 0 },
  ])('061 asks the owner $asked time(s) after $change during the retry input check', async (c) => {
    const { w, a, b, question, retry, calls, inputs, replies } = await pendingRetry(
      undefined,
      '토요일 저녁으로 확정해 줘',
    );
    const roomId = w.room.id;
    const card = { roomId_userId: { roomId, userId: b.userId } };
    await db().delegationCard.update({
      where: card,
      data: { privatePart: { standing_rules: ['합성 상시 규칙 표식'] } },
    });
    const messages = t.app.get(MessagesService);
    const guard = t.app.get(AiGuardService);
    const check = guard.checkInput.bind(guard);
    const answerer = c.change.endsWith('same owner') ? b : a;
    let applied = false;
    vi.spyOn(guard, 'checkInput').mockImplementationOnce(async (...args) => {
      const verdict = await check(...args);
      if (c.change.startsWith('answer')) {
        const early = await messages.post({
          roomId,
          userId: answerer.userId,
          authorKind: 'agent',
          replyToId: question.id,
          text: '먼저 온 답',
        });
        expect(early.status).toBe('posted');
      } else if (c.change === 'hold')
        await db().heldMessage.create({
          data: {
            roomId,
            ownerId: a.userId,
            authorKind: 'agent',
            replyToId: question.id,
            createdAt: clock.now(),
            expiresAt: new Date(now + 60_000),
          },
        });
      else if (c.change === 'blocked')
        await messages.noticeOnce(roomId, question.id, '이 질문은 답할 수 없어요');
      else if (c.change === 'expired') now += 270_000;
      else if (c.change === 'revoked')
        await db().agentRoomBinding.deleteMany({ where: { roomId, userId: b.userId } });
      else if (c.change === 'card')
        await db().delegationCard.update({ where: card, data: { privatePart: {} } });
      applied = true;
      return verdict;
    });
    await retry();
    expect(applied).toBe(true);
    const approvals = await db().approval.findMany({
      where: { roomId },
      select: { ownerId: true, status: true },
    });
    const notices = await db().message.count({
      where: { roomId, authorKind: 'system', text: { contains: '확인' }, subjectUserId: b.userId },
    });
    expect({ approvals, notices }).toEqual({
      approvals: c.asked ? [{ ownerId: b.userId, status: 'pending' }] : [],
      notices: c.asked,
    });
    expect(calls).not.toHaveBeenCalled();
    expect(await inputs()).toBe(1);
    expect(await replies()).toEqual(
      c.change.startsWith('answer') ? [{ userId: answerer.userId, authorKind: 'agent' }] : [],
    );
  });

  // A prepared personal reply (062) meets B's retry (061), before it or during its input check.
  it.each([
    { when: 'before', state: 'prepared', who: 'selected', calls: 1, agent: 0, held: 0 },
    { when: 'before', state: 'processing', who: 'selected', calls: 0, agent: 1, held: 0 },
    { when: 'before', state: 'processing', who: 'person', calls: 1, agent: 1, held: 0 },
    { when: 'during', state: 'prepared', who: 'selected', calls: 1, agent: 0, held: 0 },
    { when: 'during', state: 'processing', who: 'selected', calls: 0, agent: 1, held: 0 },
    { when: 'during', state: 'processing', who: 'person', calls: 1, agent: 1, held: 0 },
    { when: 'during', state: 'posted', who: 'selected', calls: 0, agent: 1, held: 0 },
    { when: 'during', state: 'posted', who: 'person', calls: 1, agent: 1, held: 0 },
    { when: 'during', state: 'held', who: 'selected', calls: 0, agent: 0, held: 1 },
    { when: 'during', state: 'held', who: 'person', calls: 1, agent: 0, held: 1 },
  ])('061 T003, 062 T016 $who reply $state $when the retry input check', async (c) => {
    vi.stubEnv('REPLY_INTENT_SECRET', randomUUID());
    const w = await world(3);
    const [a, b, person] = w.others as [Person, Person, Person];
    for (const p of w.others) await setState(p, w.room.id, 'allowed');
    const who = c.who === 'person' ? person : a;
    probeClient ??= await registerAgent(t);
    const conn = await connectAgentWithAccess(t, who.token, { clientId: probeClient });
    for (const p of [a, b])
      await db().agentGrant.update({
        where: { userId: p.userId },
        data: { profile: { name: '보리', face: 1, color: 3 } },
      });
    const settled = observeAnswers();
    fail = true;
    const question = await w.ask([a, b], [person.userId]);
    await settled(1);
    fail = false;
    now += 31_000;
    const calls = vi.spyOn(model, 'reply');
    const agent = (path: string) =>
      request(t.app.getHttpServer())
        .post(`/agent/rooms/${w.room.id}/${path}`)
        .set('Authorization', `Bearer ${conn.access}`);
    let text = '제 답이에요';
    if (c.state === 'held') {
      text = '송년회는 십이월 이십사일 저녁 가상호프에서 합니다';
      const other = await db().room.create({
        data: {
          name: '다른 방',
          inviteCode: `h${Math.random().toString(36).slice(2)}`,
          ownerId: who.userId,
          members: { create: { userId: who.userId } },
        },
      });
      await bindRoomsForUser(t, who.userId, [other.id]);
      await db().message.create({
        data: { roomId: other.id, authorKind: 'system', kind: 'system', text },
      });
    }
    const body = { text, reply_to: question.id };
    const id = (await agent('reply-intents').send(body).expect(201)).body.reply_id;
    const send = () =>
      agent('messages')
        .set('Dadeul-Reply-Id', id)
        .send(body)
        .then((r) => r.body.status);
    let release!: () => void;
    const resume = new Promise<void>((r) => {
      release = r;
    });
    let claimed!: () => void;
    const started = new Promise<void>((r) => {
      claimed = r;
    });
    let pending: Promise<string> | undefined;
    const arrive = async () => {
      if (c.state === 'prepared') return;
      pending = send();
      if (c.state === 'processing') await started;
      else expect(await pending).toBe(c.state);
    };
    const guard = t.app.get(AiGuardService);
    const check = guard.checkInput.bind(guard);
    let arrived = false;
    vi.spyOn(guard, 'checkInput').mockImplementation(async (req) => {
      const verdict = await check(req);
      if (req.path === 'mcp_room_post') {
        if (c.state === 'processing') {
          claimed();
          await resume;
        }
      } else if (c.when === 'during' && !arrived) {
        arrived = true;
        await arrive();
      }
      return verdict;
    });
    try {
      if (c.when === 'before') await arrive();
      expect(await w.retry(question.id, b)).toEqual({ ok: true, data: true });
      await settled(2);
      expect(calls).toHaveBeenCalledTimes(c.calls);
    } finally {
      release();
    }
    if (c.state === 'processing') expect(await pending).toBe('posted');
    const count = (authorKind: 'agent' | 'proxy') =>
      db().message.count({ where: { replyToId: question.id, authorKind } });
    expect({
      proxy: await count('proxy'),
      agent: await count('agent'),
      held: await db().heldMessage.count({ where: { roomId: w.room.id } }),
    }).toEqual({ proxy: c.calls, agent: c.agent, held: c.held });
    expect(w.events).toEqual([]);
  });

  it.each(['budget', 'deadline'])(
    '061 releases an unused audit slot on a late %s change',
    async (reason) => {
      const { retry, calls, inputs, replies } = await pendingRetry();
      const audit = t.app.get(AuditService);
      const record = audit.record.bind(audit);
      let checked = false;
      vi.spyOn(audit, 'record').mockImplementation(async (entry, tx) => {
        const id = await record(entry, tx);
        if (entry.kind === 'proxy_input') {
          checked = true;
          if (reason === 'deadline') now += 270_000;
          else
            vi.spyOn(t.app.get(AiGuardService), 'assertBudgetAvailable').mockResolvedValueOnce({
              verdict: 'limit',
              phase: 'input',
              stage: 'moderation',
              code: 'cost_limit',
            });
        }
        return id;
      });
      await retry();
      expect(checked).toBe(true);
      expect(calls).not.toHaveBeenCalled();
      expect(await inputs()).toBe(1);
      expect(await replies()).toHaveLength(0);
    },
  );

  it('061 leaves distinct real assistants free to answer the original question', async () => {
    const { w, a, b, question, calls, inputs, replies } = await pendingRetry();
    for (const person of [a, b]) {
      const result = await t.app.get(MessagesService).post({
        roomId: w.room.id,
        userId: person.userId,
        authorKind: 'agent',
        text: '제 답이에요',
        replyToId: question.id,
      });
      expect(result.status).toBe('posted');
    }
    expect(await replies()).toHaveLength(2);
    expect(await w.retry(question.id, b)).toMatchObject({ ok: false });
    expect(calls).not.toHaveBeenCalled();
    expect(await inputs()).toBe(1);
  });

  it('sends the same events and retry answers whether the AI is allowed, not allowed or expired', async () => {
    fail = true;
    const seen: Record<string, unknown> = {};
    for (const state of STATES) {
      const w = await world(1);
      const target = w.others[0] as Person;
      await setState(target, w.room.id, state);
      const retry = (requestId: string) =>
        emitAck<ChatAck<unknown>>(w.socket, 'mention.retry', {
          roomId: w.room.id,
          requestId,
          ownerId: target.userId,
        });
      const unknownRequest = await retry('missing');
      const stages = () => w.events.map((e) => e.stage);
      const started = Date.now();
      const question = await w.ask([target]);
      await vi.waitFor(() => expect(stages()).toContain('failed'), { timeout: 5000 });
      const slowEnough = Date.now() - started >= 450;
      const first = stages();
      w.events.length = 0;
      const ack = await retry(question.id);
      await vi.waitFor(() => expect(stages()).toContain('failed'), { timeout: 5000 });
      seen[state] = { unknownRequest, first, slowEnough, ack, second: stages() };
    }
    expect(seen.allowed).toEqual({
      unknownRequest: { ok: false, error: { code: 'forbidden', message: expect.any(String) } },
      first: ['thinking', 'failed'],
      slowEnough: true,
      ack: { ok: true, data: true },
      second: ['thinking', 'failed'],
    });
    expect(seen['not allowed']).toEqual(seen.allowed);
    expect(seen.expired).toEqual(seen.allowed);
  });

  it('looks the same to the asker when access was turned off and on after the question (063 US2.4)', async () => {
    const fixed = '못 먹는 거 있어?';
    for (const text of ['토요일 저녁에 뭐 할까', fixed]) {
      let expected: unknown;
      for (const state of ['not allowed', 'expired', 'turned off and on'] as const) {
        fail = true;
        const w = await world(1);
        const target = w.others[0] as Person;
        await bindRoomsForUser(t, target.userId, [w.room.id]);
        const rooms = t.app.get(RoomsService);
        const close = async () => {
          now += 1_000;
          if (state === 'expired') await setState(target, w.room.id, 'expired');
          else await rooms.setAiAccess(target.userId, w.room.id, false);
          now += 1_000;
        };
        const failed = () =>
          vi.waitFor(() => expect(w.events.at(-1)?.stage).toBe('failed'), { timeout: 5000 });
        // An open AI would answer the fixed question at once, so ask that one after closing.
        if (text === fixed) await close();
        const question = await w.ask([target], [], text);
        await failed();
        if (text !== fixed) await close();
        if (state === 'turned off and on') await rooms.setAiAccess(target.userId, w.room.id, true);
        now += 30_000;
        fail = false;
        w.events.length = 0;
        const added = collect(w.socket, 'message.new');
        const stored = await db().message.count({ where: { roomId: w.room.id } });
        const ack = await w.retry(question.id, target);
        await failed();
        const seen = { ack, stages: w.events.map((e) => e.stage), added: added.length };
        expected ??= seen;
        expect(seen, `${text} ${state}`).toEqual(expected);
        expect(seen, `${text} ${state}`).toMatchObject({ ack: { ok: true }, added: 0 });
        expect(await db().message.count({ where: { roomId: w.room.id } })).toBe(stored);
        expect(await db().oneTimeShare.count({ where: { roomId: w.room.id } })).toBe(0);
      }
    }
  });

  it.each(['not allowed', 'expired'] as const)(
    'lets the available AI answer when the other named AI is %s',
    async (state) => {
      fail = false;
      const w = await world(2);
      const [a, b] = w.others as [Person, Person];
      await setState(a, w.room.id, state);
      await setState(b, w.room.id, 'allowed');
      const question = await w.ask([a, b]);
      await vi.waitFor(
        async () =>
          expect(await db().message.findFirst({ where: { replyToId: question.id } })).toMatchObject(
            { authorKind: 'proxy', userId: b.userId },
          ),
        { timeout: 5000 },
      );
      now += 30_000;
      expect(await w.retry(question.id, a)).toMatchObject({ ok: false });
      expect(w.events).toEqual([]);
    },
  );

  it.each(STATES)(
    '061 T002 hides the representative and accepts the same retry when first is %s',
    async (state) => {
      const w = await world(2);
      const [a, b] = w.others as [Person, Person];
      await setState(a, w.room.id, state);
      await setState(b, w.room.id, 'allowed');
      const settled = observeAnswers();
      fail = true;
      const question = await w.ask([b, a]);
      expect(question.mentions).toEqual([b.userId, a.userId]);
      await settled(1);
      expect(await db().message.count({ where: { roomId: w.room.id } })).toBe(1);
      expect(w.events).toEqual([]);
      fail = false;
      now += 30_000;
      expect(await w.retry(question.id, b)).toEqual({ ok: true, data: true });
      await settled(2);
      expect(
        await db().message.findMany({
          where: { roomId: w.room.id, replyToId: question.id },
          select: { userId: true },
        }),
      ).toEqual([{ userId: b.userId }]);
      expect(w.events).toEqual([]);
    },
  );

  it('061 T002 suppresses missing-card notices, without changing a single mention', async () => {
    const w = await world(2);
    const [a, b] = w.others as [Person, Person];
    await setState(a, w.room.id, 'allowed');
    await db().delegationCard.deleteMany({ where: { roomId: w.room.id } });
    const settled = observeAnswers();
    await w.ask([a, b]);
    await settled(1);
    expect(await db().message.count({ where: { roomId: w.room.id, authorKind: 'system' } })).toBe(
      0,
    );
    expect(w.events).toEqual([]);
    await w.ask([a]);
    await settled(2);
    expect(await db().message.count({ where: { roomId: w.room.id, authorKind: 'system' } })).toBe(
      1,
    );
  });

  it('061 T003 acknowledges a held or revoked target without another model call or fallback', async () => {
    const w = await world(2);
    const [a, b] = w.others as [Person, Person];
    await setState(a, w.room.id, 'allowed');
    await setState(b, w.room.id, 'allowed');
    const settled = observeAnswers();
    fail = true;
    const held = await w.ask([a, b]);
    const revoked = await w.ask([a, b]);
    const valid = await w.ask([a, b]);
    await settled(3);
    const hold = await db().heldMessage.create({
      data: {
        roomId: w.room.id,
        ownerId: a.userId,
        authorKind: 'agent',
        replyToId: held.id,
        createdAt: clock.now(),
        expiresAt: new Date(now + 60_000),
      },
    });
    await db().agentRoomBinding.deleteMany({ where: { roomId: w.room.id, userId: a.userId } });
    const reply = vi.spyOn(model, 'reply');
    fail = false;
    now += 30_000;
    // The original holds its place, revoked A never falls back to B, and the control reaches B.
    for (const [source, target] of [
      [held, b],
      [revoked, a],
      [valid, b],
    ] as const) {
      expect(await w.retry(source.id, target)).toEqual({ ok: true, data: true });
    }
    await settled(4);
    expect(
      await db().message.findFirst({
        where: { replyToId: valid.id },
        select: { userId: true },
      }),
    ).toEqual({ userId: b.userId });
    expect(await db().heldMessage.findUnique({ where: { id: hold.id } })).toMatchObject({
      status: 'pending',
    });
    expect(reply).toHaveBeenCalledOnce();
    expect(w.events).toEqual([]);
  });

  it('061 T003 ignores a reply from a person-only mention and respects a committed answer without a broadcast', async () => {
    const w = await world(3);
    const [a, b, person] = w.others as [Person, Person, Person];
    for (const member of w.others) await setState(member, w.room.id, 'allowed');
    const settled = observeAnswers();
    fail = true;
    const question = await w.ask([a, b], [person.userId]);
    const lost = await w.ask([a, b]);
    await settled(2);
    const reply = {
      roomId: w.room.id,
      authorKind: 'agent' as const,
      text: '저녁에 가능해요',
    };
    expect(
      await t.app
        .get(MessagesService)
        .post({ ...reply, userId: person.userId, replyToId: question.id }),
    ).toMatchObject({ status: 'posted' });
    await db().message.create({ data: { ...reply, userId: a.userId, replyToId: lost.id } });
    fail = false;
    now += 30_000;
    expect(await w.retry(question.id, b)).toEqual({ ok: true, data: true });
    expect(await w.retry(lost.id, b)).toMatchObject({ ok: false });
    await settled(3);
    expect(
      await db().message.count({
        where: { replyToId: question.id, userId: b.userId },
      }),
    ).toBe(1);
    expect(w.events).toEqual([]);
  });

  it('061 T003 preserves a late original answer across an unacknowledged retry', async () => {
    const w = await world(2);
    const [a, b] = w.others as [Person, Person];
    await setState(a, w.room.id, 'allowed');
    await setState(b, w.room.id, 'allowed');
    let finish!: (answer: string) => void;
    const delayed = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const settled = observeAnswers();
    const reply = vi.spyOn(model, 'reply').mockReturnValue(delayed);
    const question = await w.ask([a, b]);
    try {
      await vi.waitFor(() => expect(reply).toHaveBeenCalledOnce(), { timeout: 5000 });
      now += 30_000;
      const consumed = vi.spyOn(t.app.get(RealtimeService).multiRetries, 'take');
      w.socket.emit('mention.retry', {
        roomId: w.room.id,
        requestId: question.id,
        ownerId: b.userId,
      });
      // No ACK listener: wait for server consumption, then replay the same request.
      await vi.waitFor(() => expect(consumed).toHaveReturnedWith(true), { timeout: 5000 });
      expect(await w.retry(question.id, b)).toMatchObject({ ok: false });
    } finally {
      finish('토요일 저녁 비어 있대요');
    }
    await settled(1);
    expect(
      await db().message.findMany({
        where: { roomId: w.room.id, replyToId: question.id },
        select: { userId: true },
      }),
    ).toEqual([{ userId: a.userId }]);
    expect(reply).toHaveBeenCalledOnce();
    expect(w.events).toEqual([]);
  });

  it('checks membership before anything else on retry', async () => {
    const w = await world(1);
    const target = w.others[0] as Person;
    const outsider = await signInConnected(t, undefined, '바깥');
    const socket = await connectChat(t.url, outsider.token);
    sockets.push(socket);
    const probe = () =>
      emitAck<ChatAck<unknown>>(socket, 'mention.retry', {
        roomId: w.room.id,
        requestId: 'missing',
        ownerId: target.userId,
      });
    const notAllowed = await probe();
    expect(notAllowed).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    await setState(target, w.room.id, 'allowed');
    expect(await probe()).toEqual(notAllowed);
  });
});
