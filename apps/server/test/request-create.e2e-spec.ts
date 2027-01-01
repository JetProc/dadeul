import request from 'supertest';
import { AiGuardService } from '../src/ai-guard/ai-guard.service.js';
import { AuditService, AuditWriteFailedError } from '../src/audit/audit.service.js';
import { CardsService } from '../src/cards/cards.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import { RoomsService } from '../src/chat/rooms.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SCHEDULING_TEXT } from '../src/scheduling/scheduling.service.js';
import {
  authorizeQuery,
  bindRoomsForUser,
  connectAgent,
  connectChat,
  createTestApp,
  emitAck,
  FakeClock,
  hasDatabase,
  nextEvent,
  pkcePair,
  registerAgent,
  rpcResult,
  signInConnected,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

const MCP_HEADERS = {
  Accept: 'application/json, text/event-stream',
  'Content-Type': 'application/json',
  'MCP-Protocol-Version': '2025-11-25',
};
const MINUTE = 60_000;

/** Spec 054. All names and values are fictional. */
describe.skipIf(!hasDatabase)('request.create (spec 054, e2e, database)', () => {
  let t: TestApp;
  const clock = new FakeClock();
  const http = () => request(t.app.getHttpServer());
  type U = Awaited<ReturnType<typeof signInConnected>>;
  let a: U;
  let b: U;
  let outsider: U;
  let clientId: string;
  /** A's assistant. */
  let agent: string;
  const auth = (u: U) => ({ Authorization: `Bearer ${u.token}` });
  const prisma = () => t.app.get(PrismaService);

  beforeAll(async () => {
    process.env.AI_REQUEST_CREATE_ENABLED = '1';
    t = await createTestApp(undefined, { clock });
    a = await signInConnected(t, uniqueEmail('ca'), '가온');
    b = await signInConnected(t, uniqueEmail('cb'), '나래');
    outsider = await signInConnected(t, uniqueEmail('co'), '바깥');
    clientId = await registerAgent(t);
    agent = (await connectAgent(t, a.token, { clientId })).access;
  });
  afterEach(() => {
    process.env.AI_REQUEST_CREATE_ENABLED = '1';
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    delete process.env.AI_REQUEST_CREATE_ENABLED;
    await t.app.close();
  });

  /** A room owned by `owner` with A and B in it, open to A's assistant unless told otherwise. */
  async function room(options: { owner?: U; bind?: boolean } = {}) {
    const owner = options.owner ?? a;
    const res = await http().post('/rooms').set(auth(owner)).send({ name: '저녁 모임' });
    expect(res.status).toBe(201);
    const roomId: string = res.body.id;
    await http()
      .post('/rooms/join')
      .set(auth(owner === a ? b : a))
      .send({ invite_code: res.body.invite_code })
      .expect(200);
    await prisma().agentRoomBinding.deleteMany({ where: { roomId, userId: a.userId } });
    if (options.bind !== false) await bindRoomsForUser(t, a.userId, [roomId]);
    // Candidates come from shared time, so B is free on one evening.
    await bindRoomsForUser(t, b.userId, [roomId]);
    const stored = await t.app.get(CardsService).update(b.userId, {
      room_id: roomId,
      card: {
        room_id: roomId,
        valid_until: new Date(clock.now().getTime() + 10 * 86_400_000).toISOString(),
        availability: [
          { start: `${day(4)}T18:00:00+09:00`, end: `${day(4)}T23:00:00+09:00`, status: 'free' },
        ],
      },
    });
    expect(stored.ok).toBe(true);
    return roomId;
  }
  const day = (offset: number) =>
    new Date(clock.now().getTime() + offset * 86_400_000).toISOString().slice(0, 10);
  const form = (extra: Record<string, unknown> = {}) => ({
    title: '송년회',
    date_from: day(3),
    date_to: day(5),
    duration_minutes: 120,
    window: { start: '18:00', end: '23:00' },
    time_zone: 'Asia/Seoul',
    asked_by_user: true,
    ...extra,
  });
  async function call(roomId: string, extra: Record<string, unknown> = {}, bearer = agent) {
    const res = await http()
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', `Bearer ${bearer}`)
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'request.create', arguments: { room_id: roomId, ...form(extra) } },
      });
    const { result } = rpcResult(res);
    if (!result || result.isError) return { error: result?.content[0].text ?? res.status };
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    return result.structuredContent;
  }
  /** A person's message, stored the way the chat gateway stores it. */
  async function say(roomId: string, u: U, text: string, extra: Record<string, unknown> = {}) {
    const res = await t.app
      .get(MessagesService)
      .post({ roomId, userId: u.userId, authorKind: 'human', text, ...extra });
    if (res.status !== 'posted') throw new Error('not posted');
    return res.message.id;
  }
  /** Everything a refused or unconfirmed call must leave alone. */
  const traces = async (roomId: string) => ({
    messages: await prisma().message.count({ where: { roomId } }),
    requests: await prisma().schedulingRequest.count({ where: { roomId } }),
    approvals: await prisma().approval.count({ where: { roomId } }),
  });
  const NOTHING = { messages: 0, requests: 0, approvals: 0 };
  const kinds = async (roomId: string) =>
    (
      await prisma().message.findMany({
        where: { roomId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
    ).map((m) => m.kind);
  const audits = async (roomId: string) => {
    const res = await http().get(`/audit/rooms/${roomId}/entries`).set(auth(a)).expect(200);
    return res.body as Record<string, unknown>[];
  };
  const approve = (u: U, id: string) => http().post(`/approvals/${id}/approve`).set(auth(u));

  describe('US1 asked by the user', () => {
    it('US1.1 goes from one tool call to votes, confirmation, approvals and ICS', async () => {
      const roomId = await room();
      const observer = await connectChat(t.url, b.token);
      let made: Record<string, unknown>;
      try {
        const [event, , result] = await Promise.all([
          nextEvent(observer, 'request.created', 8000),
          nextEvent(observer, 'message.new', 8000),
          call(roomId),
        ]);
        made = result;
        expect(event).toMatchObject({ room_id: roomId, request_id: made.request_id });
      } finally {
        observer.close();
      }
      expect(made).toEqual({
        status: 'created',
        request_id: expect.any(String),
        request_status: 'voting',
        already_existed: false,
      });
      const id = made.request_id as string;

      const history = await http().get(`/rooms/${roomId}/messages`).set(auth(b)).expect(200);
      expect(history.body.messages).toMatchObject([
        {
          kind: 'request',
          author_kind: 'agent',
          user_id: a.userId,
          provider_name: 'Claude',
          text: '가온의 AI가 대신 약속 요청: 송년회',
          request_id: id,
        },
        { kind: 'vote', author_kind: 'system', request_id: id },
      ]);
      const view = await http().get(`/requests/${id}`).set(auth(b)).expect(200);
      expect(view.body).toMatchObject({ requester_id: a.userId, status: 'voting' });
      const candidate = view.body.candidates[0].id;

      await http()
        .post(`/requests/${id}/votes`)
        .set(auth(b))
        .send({ candidate_id: candidate })
        .expect(200);
      const confirmed = await http()
        .post(`/requests/${id}/confirm`)
        .set(auth(a))
        .send({ candidate_id: candidate })
        .expect(200);
      expect(confirmed.body.status).toBe('confirmed');
      expect(await kinds(roomId)).toEqual(['request', 'vote', 'confirmation']);
      // Nothing reaches a calendar without each member's own approval.
      for (const u of [a, b]) {
        await http().get(`/requests/${id}/ics`).set(auth(u)).expect(403);
        const mine = await http().get('/approvals').set(auth(u)).expect(200);
        const own = mine.body.find((x: { request_id?: string }) => x.request_id === id);
        expect(own).toMatchObject({ kind: 'calendar.add', status: 'pending' });
        await approve(u, own.id).expect(200);
        const ics = await http().get(`/requests/${id}/ics`).set(auth(u)).expect(200);
        expect(ics.text).toContain('SUMMARY:송년회');
      }

      const entries = await audits(roomId);
      expect(entries).toContainEqual(
        expect.objectContaining({
          kind: 'request_create',
          stage: 'created',
          origin: 'agent_claim',
          request_id: id,
          answerer: 'agent',
        }),
      );
      const stored = await prisma().agentAuditEntry.findMany({ where: { roomId } });
      expect(JSON.stringify(stored)).not.toContain('송년회');
    });

    it('US1.2 records a room mention by the owner as checked by the server', async () => {
      const roomId = await room();
      // Only a member whose AI has a saved profile can be mentioned from the web.
      await prisma().agentGrant.updateMany({
        where: { userId: a.userId },
        data: { profile: { name: '가온 비서', face: 1, color: 3 } },
      });
      const socket = await connectChat(t.url, a.token);
      let source: string;
      try {
        const ack = await emitAck<{ ok: boolean; data: { id: string } }>(socket, 'message.send', {
          room_id: roomId,
          text: '송년회 날짜 투표 만들어 줘',
          mentions: [],
          ai_targets: [a.userId],
        });
        expect(ack).toMatchObject({ ok: true });
        source = ack.data.id;
      } finally {
        socket.close();
      }
      const made = await call(roomId, { source_message_id: source });
      expect(made).toMatchObject({ status: 'created', already_existed: false });
      expect(await audits(roomId)).toContainEqual(
        expect.objectContaining({
          kind: 'request_create',
          origin: 'room_mention',
          request_id: made.request_id,
        }),
      );
    });

    it('US1.3 does the same over REST', async () => {
      const roomId = await room();
      const post = (body: Record<string, unknown>, bearer = agent) =>
        http()
          .post(`/agent/rooms/${roomId}/requests`)
          .set('Authorization', `Bearer ${bearer}`)
          .send(body);
      const made = await post(form());
      expect(made.status).toBe(201);
      expect(made.body).toMatchObject({ status: 'created', request_status: 'voting' });
      expect(await call(roomId)).toMatchObject({
        request_id: made.body.request_id,
        already_existed: true,
      });
      const ask = await post(form({ title: '신년회', asked_by_user: false }));
      expect(ask.status).toBe(200);
      expect(ask.body.status).toBe('needs_confirmation');
      const { asked_by_user: _omitted, ...silent } = form();
      await post(silent).expect(400, { error: 'invalid_arguments' });
      await post(form({ note: '정의하지 않은 값' })).expect(400);
      await post(form({ time_zone: 'Mars/Base' })).expect(400, { error: 'invalid_arguments' });
      await post(form(), 'wrong').expect(401);
    });

    it('US1.4 says when no time works, and leaves no vote card', async () => {
      const roomId = await room();
      await prisma().delegationCard.deleteMany({ where: { roomId } });
      expect(await call(roomId)).toMatchObject({ status: 'created', request_status: 'open' });
      expect(await kinds(roomId)).toEqual(['request', 'system']);
      const last = await prisma().message.findFirst({ where: { roomId, kind: 'system' } });
      expect(last?.text).toBe(SCHEDULING_TEXT.none);
    });
  });

  describe('US2 not asked by the user', () => {
    it('US2.1 asks the owner first whenever the source is not their own mention', async () => {
      const mention = { mentions: [a.userId] };
      const sources: [string, (roomId: string) => Promise<string>][] = [
        ["another member's mention", (r) => say(r, b, '가온 AI야 송년회 투표 만들어', mention)],
        ['the owner without a mention', (r) => say(r, a, '송년회 언제 하지')],
        [
          'the owner calling everyone',
          (r) => say(r, a, '모두 봐 줘', { ...mention, mentionAll: true }),
        ],
        [
          "the owner's own AI",
          async (r) =>
            (
              await prisma().message.create({
                data: {
                  roomId: r,
                  userId: a.userId,
                  authorKind: 'agent',
                  text: '만들까요',
                  ...mention,
                },
              })
            ).id,
        ],
        [
          'the server',
          async (r) =>
            (
              await prisma().message.create({
                data: { roomId: r, authorKind: 'system', kind: 'system', text: '안내', ...mention },
              })
            ).id,
        ],
      ];
      for (const [name, make] of sources) {
        const roomId = await room();
        const source = await make(roomId);
        const before = await traces(roomId);
        const asked = await call(roomId, { source_message_id: source });
        expect(asked, name).toEqual({
          status: 'needs_confirmation',
          approval_id: expect.any(String),
          expires_at: expect.any(String),
        });
        expect(await traces(roomId), name).toEqual({ ...before, approvals: 1 });
      }
    });

    it('takes no question from before access was turned off and on, whoever asked (063 US2.7)', async () => {
      const mention = { mentions: [a.userId] };
      const sources: [string, (roomId: string) => Promise<string>][] = [
        ['the owner', (r) => say(r, a, '송년회 투표 만들어', mention)],
        ['another member', (r) => say(r, b, '송년회 투표 만들어', mention)],
        ['@모두', (r) => say(r, b, '송년회 투표 어때', { mentionAll: true })],
      ];
      const check = vi.spyOn(t.app.get(AiGuardService), 'checkInput');
      for (const [name, make] of sources)
        for (const asked_by_user of [true, false]) {
          const roomId = await room();
          const closed = await make(roomId);
          const rooms = t.app.get(RoomsService);
          await rooms.setAiAccess(a.userId, roomId, false);
          clock.advance(1_000);
          await rooms.setAiAccess(a.userId, roomId, true);
          const before = await traces(roomId);
          check.mockClear();
          const refused = await call(roomId, { source_message_id: closed, asked_by_user });
          expect(refused, name).toEqual({ error: expect.stringContaining('not_found') });
          expect(await traces(roomId), name).toEqual(before);
          expect(check, name).not.toHaveBeenCalled();

          const fresh = await make(roomId);
          await prisma().message.update({
            where: { id: fresh },
            data: { createdAt: new Date(clock.now().getTime() + 1_000) },
          });
          clock.advance(2_000);
          const result = await call(roomId, { source_message_id: fresh, asked_by_user });
          expect(result.status, name).toBe(
            name === 'the owner' && asked_by_user ? 'created' : 'needs_confirmation',
          );
        }
    });

    it('US2.2 asks first for its own idea, even with a real mention as the source', async () => {
      const roomId = await room();
      const source = await say(roomId, a, '송년회 어때', { mentions: [a.userId] });
      for (const extra of [{}, { source_message_id: source }]) {
        const asked = await call(roomId, { asked_by_user: false, ...extra });
        expect(asked.status).toBe('needs_confirmation');
      }
      expect(await traces(roomId)).toEqual({ messages: 1, requests: 0, approvals: 1 });
      const mine = await http().get('/approvals').set(auth(a)).expect(200);
      const own = mine.body.find((x: { room_id: string }) => x.room_id === roomId);
      expect(own).toMatchObject({ kind: 'request.create', status: 'pending' });
      // N5: dates and time zone in words, not internal formats.
      expect(own.summary).toMatch(
        /^약속 투표 만들기: 송년회 \(\d{1,2}월 \d{1,2}일 \([일월화수목금토]\)~\d{1,2}월 \d{1,2}일 \([일월화수목금토]\), 18:00~23:00, 120분, 한국 시간\)$/,
      );
      expect(own.payload).toBeUndefined();
      const theirs = await http().get('/approvals').set(auth(b)).expect(200);
      expect(JSON.stringify(theirs.body)).not.toContain(own.id);
      expect(await audits(roomId)).toContainEqual(
        expect.objectContaining({
          kind: 'request_create',
          stage: 'asked',
          approval_id: own.id,
        }),
      );
    });

    it('US2.3 creates exactly once when the owner approves, even at the same time', async () => {
      const roomId = await room();
      const { approval_id: id } = await call(roomId, { asked_by_user: false });
      await approve(b, id).expect(404);
      expect(await traces(roomId)).toEqual({ messages: 0, requests: 0, approvals: 1 });
      const results = await Promise.all([approve(a, id), approve(a, id), approve(a, id)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      expect(results.find((r) => r.status === 200)?.body.status).toBe('consumed');
      expect(await kinds(roomId)).toEqual(['request', 'vote']);
      const made = await prisma().schedulingRequest.findFirstOrThrow({ where: { roomId } });
      expect(made).toMatchObject({ requesterId: a.userId, title: '송년회', status: 'voting' });
      expect(await audits(roomId)).toContainEqual(
        expect.objectContaining({
          kind: 'request_create',
          origin: 'owner_confirmed',
          request_id: made.id,
        }),
      );
      // Asking for the same thing afterwards finds the request instead of asking again.
      expect(await call(roomId, { asked_by_user: false })).toMatchObject({
        status: 'created',
        request_id: made.id,
        already_existed: true,
      });
    });

    it('US2.3 creates nothing when rejected or after one hour', async () => {
      const roomId = await room();
      const first = await call(roomId, { asked_by_user: false });
      await http().post(`/approvals/${first.approval_id}/reject`).set(auth(a)).expect(200);
      await approve(a, first.approval_id).expect(409);
      const second = await call(roomId, { asked_by_user: false });
      expect(second.approval_id).not.toBe(first.approval_id);
      clock.advance(60 * MINUTE);
      try {
        await approve(a, second.approval_id).expect(409);
      } finally {
        clock.advance(-60 * MINUTE);
      }
      expect(await traces(roomId)).toEqual({ messages: 0, requests: 0, approvals: 2 });
    });

    it('US2.4 changed content needs a new confirmation', async () => {
      const roomId = await room();
      const old = await call(roomId, { asked_by_user: false });
      const next = await call(roomId, { asked_by_user: false, duration_minutes: 180 });
      expect(next.approval_id).not.toBe(old.approval_id);
      await approve(a, old.approval_id).expect(409);
      expect((await traces(roomId)).requests).toBe(0);
      await approve(a, next.approval_id).expect(200);
      const made = await prisma().schedulingRequest.findMany({ where: { roomId } });
      expect(made.map((r) => r.durationMinutes)).toEqual([180]);
    });

    it('US2.5 asks first when the mention is more than a day old', async () => {
      const roomId = await room();
      const source_message_id = await say(roomId, a, '투표 만들어 줘', { mentions: [a.userId] });
      const age = (ms: number) =>
        prisma().message.update({
          where: { id: source_message_id },
          data: { createdAt: new Date(clock.now().getTime() - ms) },
        });
      await age(24 * 60 * MINUTE + 1000);
      expect((await call(roomId, { source_message_id })).status).toBe('needs_confirmation');
      expect((await traces(roomId)).requests).toBe(0);
      await age(24 * 60 * MINUTE - MINUTE);
      // Another title, because the question about the first one is still open (US2.7).
      expect((await call(roomId, { source_message_id, title: '신년회' })).status).toBe('created');
    });

    it("US2.6 tells the owner that it came from someone else's message, and nothing more", async () => {
      const mark = '다른 구성원의 메시지를 보고 AI가 제안했어요.';
      const summaryOf = async (id: string) =>
        (await prisma().approval.findUniqueOrThrow({ where: { id } })).summary;
      const asAgent = async (roomId: string) =>
        (
          await prisma().message.create({
            data: { roomId, userId: b.userId, authorKind: 'agent', text: '비밀 장소에서 모여요' },
          })
        ).id;
      for (const make of [(r: string) => say(r, b, '비밀 장소에서 모여요'), asAgent]) {
        const roomId = await room();
        const plain = await call(roomId, { asked_by_user: false });
        expect(await summaryOf(plain.approval_id)).not.toContain(mark);
        const asked = await call(roomId, { source_message_id: await make(roomId) });
        const summary = await summaryOf(asked.approval_id);
        expect(summary).toContain(mark);
        expect(summary).not.toContain('비밀 장소');
        expect(summary).not.toContain('나래');
        await approve(a, plain.approval_id).expect(409);
        // Dropping the source changes neither the question nor what it says.
        for (const asked_by_user of [false, true])
          expect(await call(roomId, { asked_by_user })).toEqual(asked);
        // Nor does naming an earlier mention by the owner instead.
        const earlier = await say(roomId, a, '이따 보자', { mentions: [a.userId] });
        await prisma().message.update({
          where: { id: earlier },
          data: { createdAt: new Date(clock.now().getTime() - MINUTE) },
        });
        for (const asked_by_user of [false, true])
          expect(await call(roomId, { asked_by_user, source_message_id: earlier })).toEqual(asked);
        expect((await traces(roomId)).requests).toBe(0);
      }
      const own = await room();
      const source = await say(own, a, '송년회 언제 하지');
      const asked = await call(own, { source_message_id: source });
      expect(await summaryOf(asked.approval_id)).not.toContain(mark);
    });
  });

  describe('US2.7 the agent cannot talk its way past the owner', () => {
    it('keeps asking while the question is open, even after other content replaced it', async () => {
      const roomId = await room();
      const asked = await call(roomId, { asked_by_user: false });
      expect(await call(roomId)).toEqual(asked);
      await call(roomId, { title: '신년회', asked_by_user: false });
      expect((await call(roomId)).status).toBe('needs_confirmation');
      expect((await traces(roomId)).requests).toBe(0);
      // Other content was never in question.
      expect((await call(roomId, { title: '회의' })).status).toBe('created');
    });

    it('asks again for an hour after a refusal, unless the owner mentions it anew', async () => {
      const roomId = await room();
      const { approval_id: id } = await call(roomId, { asked_by_user: false });
      const at = async (text: string, ms: number) => {
        const mentioned = await say(roomId, a, text, { mentions: [a.userId] });
        await prisma().message.update({
          where: { id: mentioned },
          data: { createdAt: new Date(clock.now().getTime() + ms) },
        });
        return mentioned;
      };
      const before = await at('투표 만들어 줘', -MINUTE);
      await http().post(`/approvals/${id}/reject`).set(auth(a)).expect(200);
      const again = await call(roomId);
      expect(again.status).toBe('needs_confirmation');
      expect(again.approval_id).not.toBe(id);
      // Changing the title or the time does not get around the refusal either.
      for (const extra of [
        { source_message_id: before },
        { title: '송년회!' },
        { duration_minutes: 180, source_message_id: before },
      ]) {
        await prisma().approval.updateMany({
          where: { roomId, status: { not: 'rejected' } },
          data: { createdAt: new Date(clock.now().getTime() - 11 * MINUTE) },
        });
        expect((await call(roomId, extra)).status).toBe('needs_confirmation');
      }
      expect((await traces(roomId)).requests).toBe(0);
      const after = await at('역시 만들어 줘', 1000);
      expect((await call(roomId, { source_message_id: after, title: '신년회' })).status).toBe(
        'created',
      );
    });

    it('takes the agent at its word again after the hour', async () => {
      const roomId = await room();
      const { approval_id: id } = await call(roomId, { asked_by_user: false });
      await http().post(`/approvals/${id}/reject`).set(auth(a)).expect(200);
      const anHourAgo = new Date(clock.now().getTime() - 61 * MINUTE);
      await prisma().approval.update({
        where: { id },
        data: { createdAt: anHourAgo, decidedAt: anHourAgo },
      });
      expect((await call(roomId, { title: '송년회!' })).status).toBe('created');
    });
  });

  describe('US3 refusals, duplicates and limits', () => {
    it('US3.1 refuses rooms and tokens without permission and changes nothing', async () => {
      const closed = await room({ bind: false });
      const foreign = (
        await http().post('/rooms').set(auth(outsider)).send({ name: '바깥 방' }).expect(201)
      ).body.id as string;
      for (const asked_by_user of [true, false]) {
        for (const roomId of [closed, foreign, 'r_missing'])
          expect(await call(roomId, { asked_by_user })).toEqual({ error: 'not_found' });
      }
      expect(await traces(closed)).toEqual(NOTHING);
      expect(await traces(foreign)).toEqual(NOTHING);

      const open = await room();
      const elsewhere = await say(closed, a, '다른 방', { mentions: [a.userId] });
      for (const source_message_id of [elsewhere, 'm_missing'])
        expect(await call(open, { source_message_id })).toEqual({ error: 'not_found' });
      expect(await call(open, { date_from: day(5), date_to: day(3) })).toEqual({
        error: 'invalid_arguments',
      });
      expect(await call('r_missing', {}, 'wrong')).toEqual({ error: 401 });
      expect(await traces(open)).toEqual(NOTHING);
    });

    it('US3.1 needs both the request and the room write permission', async () => {
      const u = await signInConnected(t, uniqueEmail('cs'), '다솜');
      const made = await http().post('/rooms').set(auth(u)).send({ name: '범위 방' }).expect(201);
      const roomId: string = made.body.id;
      for (const scope of ['rooms:read rooms:write', 'rooms:read requests:write']) {
        const { access } = await connectAgent(t, u.token, { clientId, scope, bindRooms: [roomId] });
        const res = await http()
          .post(`/agent/rooms/${roomId}/requests`)
          .set('Authorization', `Bearer ${access}`)
          .send(form());
        expect([res.status, res.body]).toEqual([403, { error: 'insufficient_scope' }]);
      }
      expect(await traces(roomId)).toEqual(NOTHING);
    });

    it('US3.2 a read-only account cannot approve a waiting request', async () => {
      const u = await signInConnected(t, uniqueEmail('cr'), '라온');
      const made = await http().post('/rooms').set(auth(u)).send({ name: '끊긴 방' }).expect(201);
      const roomId: string = made.body.id;
      const { access } = await connectAgent(t, u.token, { clientId, bindRooms: [roomId] });
      const { approval_id: id } = await call(roomId, { asked_by_user: false }, access);
      expect(id).toEqual(expect.any(String));
      await prisma().oAuthToken.updateMany({
        where: { grant: { userId: u.userId } },
        data: { revokedAt: clock.now() },
      });
      expect(await call(roomId, {}, access)).toEqual({ error: 401 });
      await approve(u, id).expect(403);
      expect(await traces(roomId)).toEqual({ messages: 0, requests: 0, approvals: 1 });
    });

    it('US3.2 approving waits while the room is closed to the owner’s AI', async () => {
      const roomId = await room();
      const { approval_id: id } = await call(roomId, { asked_by_user: false });
      await prisma().agentRoomBinding.deleteMany({ where: { roomId, userId: a.userId } });
      const refused = await approve(a, id).expect(409);
      expect(refused.body.reason).toBe('ai_access_off');
      expect(await traces(roomId)).toEqual({ messages: 0, requests: 0, approvals: 1 });
      await bindRoomsForUser(t, a.userId, [roomId]);
      expect((await approve(a, id).expect(200)).body.status).toBe('consumed');
      expect(await kinds(roomId)).toEqual(['request', 'vote']);
    });

    it('US3.3 repeated and simultaneous calls make one card', async () => {
      const roomId = await room();
      const results = await Promise.all(Array.from({ length: 5 }, () => call(roomId)));
      results.push(await call(roomId));
      expect(new Set(results.map((r) => r.request_id)).size).toBe(1);
      expect(results.filter((r) => r.already_existed === false)).toHaveLength(1);
      expect(await kinds(roomId)).toEqual(['request', 'vote']);

      const asks = await room();
      const pending = await Promise.all(
        Array.from({ length: 4 }, () => call(asks, { asked_by_user: false })),
      );
      expect(new Set(pending.map((r) => r.approval_id)).size).toBe(1);
    });

    it('US3.3 one mention makes one request, whatever the content', async () => {
      const roomId = await room();
      const source_message_id = await say(roomId, a, '투표 만들어 줘', { mentions: [a.userId] });
      const first = await call(roomId, { source_message_id });
      const second = await call(roomId, { source_message_id, title: '다른 제목' });
      expect(second).toMatchObject({ request_id: first.request_id, already_existed: true });
      expect((await traces(roomId)).requests).toBe(1);
    });

    it('US3.4 shares the ten-minute limit with room.post', async () => {
      const roomId = await room();
      const talk = () => say(roomId, b, '응');
      const post = await http()
        .post(`/agent/rooms/${roomId}/messages`)
        .set('Authorization', `Bearer ${agent}`)
        .send({ text: '안녕하세요' });
      expect(post.body.status).toBe('posted');
      for (const title of ['하나', '둘']) {
        await talk();
        expect((await call(roomId, { title })).status).toBe('created');
      }
      await talk();
      const before = await traces(roomId);
      const denied = await call(roomId, { title: '셋' });
      expect(denied).toEqual({
        status: 'denied',
        rule: 'rate_limit',
        retry_after: expect.any(String),
      });
      const wait = new Date(denied.retry_after).getTime() - clock.now().getTime();
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(10 * MINUTE);
      expect(await traces(roomId)).toEqual(before);
      expect(await audits(roomId)).toContainEqual(
        expect.objectContaining({ kind: 'denied', rule: 'rate_limit' }),
      );
      // A checked mention is answered once outside the limit, like room.post.
      const source_message_id = await say(roomId, a, '하나 더', { mentions: [a.userId] });
      expect((await call(roomId, { title: '셋', source_message_id })).status).toBe('created');
    });

    it('US3.4 stops after three AI messages in a row, also for an approval', async () => {
      const roomId = await room();
      const { approval_id: id } = await call(roomId, { title: '대기', asked_by_user: false });
      for (const title of ['하나', '둘', '셋'])
        expect((await call(roomId, { title })).status).toBe('created');
      const before = await traces(roomId);
      expect(await call(roomId, { title: '넷' })).toEqual({
        status: 'denied',
        rule: 'consecutive_bot',
      });
      const refused = await approve(a, id).expect(409);
      expect(refused.body.reason).toBe('consecutive_bot');
      expect(await traces(roomId)).toEqual(before);
      const waiting = await prisma().approval.findUniqueOrThrow({ where: { id } });
      expect(waiting.status).toBe('pending');
    });

    it('US3.4 limits confirmation requests to three in ten minutes', async () => {
      const roomId = await room();
      for (const title of ['하나', '둘', '셋'])
        expect((await call(roomId, { title, asked_by_user: false })).status).toBe(
          'needs_confirmation',
        );
      expect(await call(roomId, { title: '넷', asked_by_user: false })).toMatchObject({
        status: 'denied',
        rule: 'rate_limit',
      });
      // The last question still stands.
      expect((await call(roomId, { title: '셋', asked_by_user: false })).status).toBe(
        'needs_confirmation',
      );
      clock.advance(11 * MINUTE);
      try {
        expect((await call(roomId, { title: '넷', asked_by_user: false })).status).toBe(
          'needs_confirmation',
        );
      } finally {
        clock.advance(-11 * MINUTE);
      }
    });

    it('US3.5 refuses a title with private information instead of masking it', async () => {
      const roomId = await room();
      for (const asked_by_user of [true, false])
        expect(await call(roomId, { title: '문의 010-0000-1234', asked_by_user })).toEqual({
          status: 'denied',
          rule: 'private_info',
        });
      expect(await traces(roomId)).toEqual(NOTHING);
    });

    it('creates nothing when the audit entry cannot be stored', async () => {
      const roomId = await room();
      const audit = t.app.get(AuditService);
      const record = audit.record.bind(audit);
      vi.spyOn(audit, 'record').mockImplementation(async (entry, tx) => {
        if (entry.kind === 'request_create') throw new AuditWriteFailedError();
        return record(entry, tx);
      });
      expect(await call(roomId)).toEqual({ error: 'unavailable' });
      expect(await call(roomId, { asked_by_user: false })).toEqual({ error: 'unavailable' });
      expect(await traces(roomId)).toEqual(NOTHING);
    });
  });

  it('US4.1 the owner cancels at once; other members cannot', async () => {
    // B owns the room, so A may cancel only as the requester.
    const roomId = await room({ owner: b });
    const c = await signInConnected(t, uniqueEmail('cc'), '마루');
    const detail = await http().get(`/rooms/${roomId}`).set(auth(b)).expect(200);
    await http()
      .post('/rooms/join')
      .set(auth(c))
      .send({ invite_code: detail.body.invite_code })
      .expect(200);
    const { request_id: id } = await call(roomId);
    await http().post(`/requests/${id}/cancel`).set(auth(c)).expect(403);
    const mine = await http().get(`/requests/${id}`).set(auth(a)).expect(200);
    expect(mine.body.can_cancel).toBe(true);
    const done = await http().post(`/requests/${id}/cancel`).set(auth(a)).expect(200);
    expect(done.body.status).toBe('cancelled');
  });

  it('US4.2 after a cancel, only a new mention creates without asking', async () => {
    const roomId = await room();
    const mention = (text: string) => say(roomId, a, text, { mentions: [a.userId] });
    const used = await mention('투표 만들어 줘');
    const unused = await mention('그것도 부탁해');
    const at = (id: string, ms: number) =>
      prisma().message.update({
        where: { id },
        data: { createdAt: new Date(clock.now().getTime() + ms) },
      });
    await at(used, -2 * MINUTE);
    await at(unused, -MINUTE);
    const first = await call(roomId, { source_message_id: used });
    await http().post(`/requests/${first.request_id}/cancel`).set(auth(a)).expect(200);

    expect(await call(roomId, { source_message_id: used })).toMatchObject({
      request_id: first.request_id,
      request_status: 'cancelled',
      already_existed: true,
    });
    for (const extra of [{}, { title: '신년회' }, { source_message_id: unused }])
      expect((await call(roomId, extra)).status).toBe('needs_confirmation');
    expect((await traces(roomId)).requests).toBe(1);

    const fresh = await mention('다시 만들어 줘');
    await at(fresh, 1000);
    expect(await call(roomId, { source_message_id: fresh })).toMatchObject({
      status: 'created',
      already_existed: false,
    });
    // An hour after the cancel, and after the question about this title, the claim counts again.
    const anHourAgo = new Date(clock.now().getTime() - 61 * MINUTE);
    await prisma().schedulingRequest.update({
      where: { id: first.request_id },
      data: { closedAt: anHourAgo },
    });
    await prisma().approval.updateMany({ where: { roomId }, data: { createdAt: anHourAgo } });
    expect((await call(roomId, { title: '신년회' })).status).toBe('created');
  });

  describe('US5 the switch', () => {
    const tools = async () => {
      const res = await http()
        .post('/mcp')
        .set(MCP_HEADERS)
        .set('Authorization', `Bearer ${agent}`)
        .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
      return rpcResult(res).result.tools as { name: string }[];
    };

    it('US5.2 adds one tool, its guide and the new consent text, and nothing else', async () => {
      const on = await tools();
      const doc = (await http().get('/connect.md').expect(200)).text;
      const query = authorizeQuery(t, clientId, pkcePair().challenge);
      const consent = await http()
        .get(`/oauth/authorize/request?${query}`)
        .set(auth(a))
        .expect(200);
      expect(consent.body.scopes).toContainEqual({
        scope: 'requests:write',
        label: '약속과 투표를 만들고, 답하고, 대신 투표하기',
      });
      expect(doc).toContain('/agent/rooms/{room_id}/requests');
      delete process.env.AI_REQUEST_CREATE_ENABLED;
      const off = await tools();
      expect(on.filter((tool) => tool.name !== 'request.create')).toEqual(off);
      expect(on).toHaveLength(off.length + 1);
      expect((await http().get('/connect.md').expect(200)).text).not.toContain('request.create');
    });

    it('only the exact value 1 switches it on', async () => {
      for (const value of ['', '0', 'true', ' 1']) {
        process.env.AI_REQUEST_CREATE_ENABLED = value;
        expect((await tools()).map((tool) => tool.name)).not.toContain('request.create');
      }
    });

    it('a waiting approval creates nothing once it is switched off', async () => {
      const roomId = await room();
      const { approval_id: id } = await call(roomId, { asked_by_user: false });
      process.env.AI_REQUEST_CREATE_ENABLED = '0';
      await approve(a, id).expect(409);
      expect(await traces(roomId)).toEqual({ messages: 0, requests: 0, approvals: 1 });
    });
  });
});
