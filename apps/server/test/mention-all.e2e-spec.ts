import {
  type ChatAck,
  type ChatMessage,
  type MentionAllHandoff,
  MentionAllHandoffEvent,
  type MentionAllNotice,
  MentionAllNoticeEvent,
  type MentionAllProgress,
  MentionAllProgressEvent,
  type RoomDetail,
} from '@dadeul/room-protocol';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { CardsService } from '../src/cards/cards.service.js';
import { MentionAllService } from '../src/chat/mention-all.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import { RealtimeService } from '../src/chat/realtime.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PrivacySettingsService } from '../src/privacy/privacy-settings.service.js';
import type { ProxyModel, ProxyModelInput } from '../src/proxy/proxy-model.js';
import { ProxyRuntime } from '../src/proxy/proxy-runtime.js';
import {
  bindRoomsForUser,
  collect,
  connectAgent,
  connectAgentWithAccess,
  connectChat,
  createTestApp,
  emitAck,
  FakeClock,
  hasDatabase,
  nextEvent,
  signIn,
  signInConnected,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

class FakeModel implements ProxyModel {
  inputs: ProxyModelInput[] = [];
  answer: () => Promise<string> = async () => '대리인 답변이에요';
  reply(input: ProxyModelInput) {
    this.inputs.push(input);
    return this.answer();
  }
}

describe.skipIf(!hasDatabase)('@모두 mention all (spec 036, e2e, database)', () => {
  let t: TestApp;
  let clock: FakeClock;
  let model: FakeModel;
  const sockets: Socket[] = [];
  const http = () => request(t.app.getHttpServer());
  const prisma = () => t.app.get(PrismaService);

  beforeEach(async () => {
    clock = new FakeClock();
    model = new FakeModel();
    t = await createTestApp(undefined, { clock, proxyModel: model });
  });
  afterEach(async () => {
    for (const s of sockets.splice(0)) s.close();
    await t.app.close();
  });

  const as = (token: string) => ({
    get: (path: string) => http().get(path).set('Authorization', `Bearer ${token}`),
    post: (path: string, body?: object) =>
      http().post(path).set('Authorization', `Bearer ${token}`).send(body),
    put: (path: string, body?: object) =>
      http().put(path).set('Authorization', `Bearer ${token}`).send(body),
    delete: (path: string) => http().delete(path).set('Authorization', `Bearer ${token}`),
  });
  async function roomWith(names: string[], ownerIndex = 0) {
    const users = await Promise.all(
      names.map((name) => signInConnected(t, uniqueEmail('all'), name)),
    );
    const created = await as(users[ownerIndex]!.token)
      .post('/rooms', { name: '같이 방' })
      .expect(201);
    const room = created.body as RoomDetail;
    for (const user of users) {
      if (user.userId === users[ownerIndex]!.userId) continue;
      await as(user.token).post('/rooms/join', { invite_code: room.invite_code }).expect(200);
    }
    return { users, room };
  }
  async function giveCard(userId: string, roomId: string, extra: Record<string, unknown> = {}) {
    const until = new Date(clock.now().getTime() + 3 * 24 * 60 * 60 * 1000).toISOString();
    const result = await t.app.get(CardsService).update(userId, {
      room_id: roomId,
      card: {
        room_id: roomId,
        valid_until: until,
        availability: [
          { start: '2026-12-26T18:00+09:00', end: '2026-12-26T23:00+09:00', status: 'free' },
        ],
        busy_reasons: [
          { start: '2026-12-24T18:00+09:00', end: '2026-12-24T22:00+09:00', title: 'SECRET-TITLE' },
        ],
        budget: { per_person_max: 44110 },
        ...extra,
      },
    });
    expect(result.ok).toBe(true);
  }
  async function connect(userIdToken: string) {
    return connectAgentWithAccess(t, userIdToken);
  }
  async function chat(token: string) {
    const socket = await connectChat(t.url, token);
    sockets.push(socket);
    return socket;
  }
  const sendAll = (socket: Socket, roomId: string, text = '토요일 저녁 어때?', extra = {}) =>
    emitAck<ChatAck<ChatMessage>>(socket, 'message.send', {
      room_id: roomId,
      text,
      ai_targets: 'all',
      ...extra,
    });
  // The gateway starts the proxy before acknowledging the question. Wait for that work
  // to finish before reading the bundle or closing the app with a transaction in flight.
  async function sendForImmediateAnswer(socket: Socket, roomId: string, text: string, extra = {}) {
    const proxy = vi.spyOn(t.app.get(ProxyRuntime), 'onMentionAll');
    try {
      const ack = await sendAll(socket, roomId, text, extra);
      expect(ack.ok).toBe(true);
      if (!ack.ok) throw new Error('expected posted');
      expect(proxy.mock.calls[0]?.[0].id).toBe(ack.data.id);
      await proxy.mock.results[0]?.value;
      return ack.data;
    } finally {
      proxy.mockRestore();
    }
  }
  const postReply = (access: string, roomId: string, text: string, replyTo: string) =>
    http()
      .post(`/agent/rooms/${roomId}/messages`)
      .set('Authorization', `Bearer ${access}`)
      .send({ text, reply_to: replyTo });

  async function seedOtherRoomCopy(userId: string) {
    const text = '송년회는 십이월 이십사일 저녁 가상호프에서 합니다';
    const other = await prisma().room.create({
      data: {
        name: '다른 방',
        inviteCode: `other-${Math.random().toString(36).slice(2)}`,
        members: { create: { userId } },
      },
    });
    await prisma().message.create({
      data: { roomId: other.id, authorKind: 'system', kind: 'system', text },
    });
    return text;
  }
  const bundleMessages = (roomId: string, bundleId: string) =>
    prisma().message.findMany({
      where: { roomId, bundleId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  const noticesOn = (socket: Socket) => collect<MentionAllNotice>(socket, MentionAllNoticeEvent);

  // Freeze the injected clock only. HTTP and Socket.IO keep using real timers.
  function freezeClock() {
    let now = clock.now().getTime();
    vi.spyOn(clock, 'now').mockImplementation(() => new Date(now));
    return (ms: number) => {
      now += ms;
    };
  }

  it.each(['absent', 'hidden', 'waiting'])(
    '061 keeps the same empty result for %s targets',
    async (state) => {
      const advance = freezeClock();
      const {
        users: [sender, other],
        room,
      } = await roomWith(['나', '친구']);
      if (state !== 'absent') await connect(other!.token);
      if (state === 'hidden')
        await as(other!.token).post(`/rooms/${room.id}/privacy`, { scope: 'mentions' }).expect(200);
      const socket = await chat(sender!.token);
      const notices = noticesOn(socket);
      const progress = collect(socket, MentionAllProgressEvent);
      const ack = await sendAll(socket, room.id);
      if (!ack.ok) throw new Error('expected posted');
      const request = await prisma().mentionAllRequest.findUniqueOrThrow({
        where: { messageId: ack.data.id },
        include: { targets: true },
      });
      expect(request.targets.map((t) => t.canView)).toEqual(
        state === 'absent' ? [] : [state === 'waiting'],
      );
      const service = t.app.get(MentionAllService);
      advance(299_999);
      await service.sweepDue();
      expect(notices).toEqual([]);
      advance(1);
      await Promise.all([service.sweepDue(), service.sweepDue()]);
      await vi.waitFor(() => expect(notices.map((n) => n.code)).toEqual(['no_answers']));
      expect(progress).toEqual([]);
    },
  );

  it('061 restores no retired work after disabling and re-enabling access to one room', async () => {
    const {
      users: [sender, other],
      room,
    } = await roomWith(['나', '친구']);
    const conn = await connect(other!.token);
    const socket = await chat(sender!.token);
    const receiver = await chat(other!.token);
    const handoffs = collect<MentionAllHandoff>(receiver, MentionAllHandoffEvent);
    const progress = collect(socket, MentionAllProgressEvent);
    const question = await sendAll(socket, room.id);
    if (!question.ok) throw new Error('expected posted');
    const path = `/rooms/${room.id}`;
    const list = async () =>
      (await as(other!.token).get(`${path}/mention-all/handoffs`).expect(200)).body.handoffs;
    expect(await list()).toHaveLength(1);
    const me = await as(other!.token).get('/auth/me').expect(200);
    const allow = (allowed: boolean) =>
      as(other!.token)
        .put(`${path}/ai-access`, { allowed })
        .set('Origin', 'http://localhost:5173')
        .set('X-CSRF-Token', me.body.csrf_token)
        .expect(200);
    await allow(false);
    expect(await list()).toEqual([]);
    await vi.waitFor(() => expect(handoffs.map((h) => h.available)).toEqual([true, false]));
    await allow(true);
    expect(await list()).toEqual([]);
    expect((await postReply(conn.access, room.id, '이전 답', question.data.id)).body.status).toBe(
      'denied',
    );
    const fresh = await sendAll(socket, room.id);
    if (!fresh.ok) throw new Error('expected posted');
    expect((await postReply(conn.access, room.id, '새 답', fresh.data.id)).body.status).toBe(
      'posted',
    );
    expect(progress).toEqual([]);
  });

  it('061 retires only the removed source and does not restore prior handoffs on rejoin', async () => {
    const { users, room } = await roomWith(['나', '친구']);
    const [sender, other] = users;
    if (!sender || !other) throw new Error('Expected two members');
    const conn = await connect(other.token);
    const socket = await chat(sender.token);
    const first = await sendAll(socket, room.id);
    const second = await sendAll(socket, room.id);
    if (!first.ok || !second.ok) throw new Error('Expected two questions');
    const list = async () =>
      (await as(other.token).get(`/rooms/${room.id}/mention-all/handoffs`).expect(200)).body
        .handoffs;
    await prisma().message.delete({ where: { id: first.data.id } });
    expect(await list()).toEqual([expect.objectContaining({ message_id: second.data.id })]);
    expect(
      await prisma().mentionAllRequest.findUnique({ where: { messageId: first.data.id } }),
    ).toBeNull();
    await as(other.token).post(`/rooms/${room.id}/leave`, {}).expect(204);
    await as(other.token).post('/rooms/join', { invite_code: room.invite_code }).expect(200);
    await bindRoomsForUser(t, other.userId, [room.id]);
    expect(await list()).toEqual([]);
    expect((await postReply(conn.access, room.id, '이전 답', second.data.id)).body.status).toBe(
      'denied',
    );
    expect(await bundleMessages(room.id, second.data.id)).toHaveLength(0);
  });

  it('061 keeps a confirmed early agent reply after a lost response, late proxy and expiry', async () => {
    const advance = freezeClock();
    const {
      users: [sender, other],
      room,
    } = await roomWith(['나', '친구']);
    const conn = await connect(sender!.token);
    await connect(other!.token);
    await giveCard(sender!.userId, room.id);
    let release!: (text: string) => void;
    const started = new Promise<void>((started) => {
      model.answer = () =>
        new Promise((resolve) => {
          release = resolve;
          started();
        });
    });
    const socket = await chat(sender!.token);
    const activity = collect<{ stage: string }>(socket, 'mention.progress');
    const notices = noticesOn(socket);
    const progress = collect(socket, MentionAllProgressEvent);
    const handoffs = collect<MentionAllHandoff>(socket, MentionAllHandoffEvent);
    const proxy = vi.spyOn(t.app.get(ProxyRuntime), 'onMentionAll');
    const question = await sendAll(socket, room.id);
    if (!question.ok) throw new Error('expected posted');
    const id = question.data.id;
    await started;
    advance(9_999);
    // Drop the HTTP response after the transaction commits, before the client receives it.
    const messages = t.app.get(MessagesService);
    const deliver = messages.deliver.bind(messages);
    const controller = new AbortController();
    vi.spyOn(messages, 'deliver').mockImplementationOnce((...args) => {
      const message = deliver(...args);
      controller.abort();
      return message;
    });
    await expect(
      fetch(`${t.url}/agent/rooms/${room.id}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${conn.access}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '먼저 도착한 답', reply_to: id }),
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    release('나중에 온 답');
    await proxy.mock.results[0]?.value;
    expect((await postReply(conn.access, room.id, '먼저 도착한 답', id)).body.status).toBe(
      'denied',
    );
    const answers = await bundleMessages(room.id, id);
    expect(answers.map((m) => m.authorKind)).toEqual(['agent']);
    advance(290_001);
    await t.app.get(MentionAllService).sweepDue();
    await as(sender!.token).get(`/rooms/${room.id}/messages`).expect(200);
    expect(
      activity.map((p) => p.stage).filter((stage) => stage === 'done' || stage === 'handoff'),
    ).toEqual(['done']);
    expect(handoffs.map((h) => h.available)).toEqual([false]);
    expect(notices).toEqual([]);
    expect(progress).toEqual([]);
  });

  it('061 rechecks the deadline at the final write and leaves no answer on rollback', async () => {
    const advance = freezeClock();
    const {
      users: [sender, other],
      room,
    } = await roomWith(['나', '친구']);
    await connect(other!.token);
    const socket = await chat(sender!.token);
    const owner = await chat(other!.token);
    const activity = collect<{ stage: string }>(owner, 'mention.progress');
    const question = await sendAll(socket, room.id);
    if (!question.ok) throw new Error('expected posted');
    const id = question.data.id;
    const messages = t.app.get(MessagesService);
    const persist = messages.persistChecked.bind(messages);
    const bot = {
      roomId: room.id,
      userId: other!.userId,
      authorKind: 'agent' as const,
      text: '제 답이에요',
      bundleId: id,
    };
    const run = async () => messages.post(bot);
    const spy = vi.spyOn(messages, 'persistChecked').mockImplementationOnce(async (...args) => {
      await persist(...args);
      throw new Error('synthetic rollback');
    });
    await expect(run()).rejects.toThrow('synthetic rollback');
    expect(await bundleMessages(room.id, id)).toHaveLength(0);
    expect(
      (await prisma().mentionAllTarget.findFirstOrThrow({ where: { request: { messageId: id } } }))
        .status,
    ).toBe('handoff');
    expect(activity.some((p) => p.stage === 'done')).toBe(false);
    advance(299_999);
    spy.mockImplementationOnce((...args) => {
      advance(1);
      return persist(...args);
    });
    expect((await run()).status).toBe('denied');
    expect(await bundleMessages(room.id, id)).toEqual([]);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('061 waits for the posting transaction before deciding whether to send an empty notice', async () => {
    const advance = freezeClock();
    const {
      users: [sender, other],
      room,
    } = await roomWith(['나', '친구']);
    await connect(other!.token);
    const socket = await chat(sender!.token);
    const notices = noticesOn(socket);
    const question = await sendAll(socket, room.id);
    if (!question.ok) throw new Error('expected posted');
    const id = question.data.id;
    const messages = t.app.get(MessagesService);
    const service = t.app.get(MentionAllService);
    const persist = messages.persistChecked.bind(messages);
    let sweep: Promise<void> | undefined;
    vi.spyOn(messages, 'persistChecked').mockImplementationOnce(async (...args) => {
      const row = await persist(...args);
      advance(1);
      sweep = service.sweepDue();
      return row;
    });
    advance(299_999);
    const result = await messages.post({
      roomId: room.id,
      userId: other!.userId,
      authorKind: 'agent',
      text: '제 답이에요',
      bundleId: id,
    });
    expect(result.status).toBe('posted');
    expect(sweep).toBeDefined();
    await sweep;
    expect(await prisma().mentionAllRequest.findUnique({ where: { messageId: id } })).toBeNull();
    expect(await bundleMessages(room.id, id)).toHaveLength(1);
    await sendAll(socket, room.id);
    expect(notices).toEqual([]);
  });

  it('061 lets only the designated proxy answer, and only until the handoff', async () => {
    const advance = freezeClock();
    const {
      users: [sender, a, b],
      room,
    } = await roomWith(['나', '가', '나리']);
    await connect(a!.token);
    const conn = await connect(b!.token);
    await giveCard(a!.userId, room.id);
    const service = t.app.get(MentionAllService);
    const call = await service.createQuestion(
      room.id,
      sender!.userId,
      '이번 주 어때요?',
      [],
      undefined,
    );
    if (!call) throw new Error('expected question');
    const id = call.message.id;
    const proxy = (userId: string) =>
      t.app
        .get(MessagesService)
        .post({ roomId: room.id, userId, authorKind: 'proxy', text: '즉시 답', bundleId: id });
    expect((await proxy(b!.userId)).status).toBe('denied');
    await service.markHandoff(id, a!.userId);
    expect((await proxy(a!.userId)).status).toBe('denied');
    advance(10_000);
    expect((await postReply(conn.access, room.id, '첫 답', id)).body.status).toBe('posted');
    expect(
      (
        await t.app.get(MessagesService).post({
          roomId: room.id,
          userId: a!.userId,
          authorKind: 'agent',
          text: '그 다음 답',
          bundleId: id,
        })
      ).status,
    ).toBe('posted');
    expect((await bundleMessages(room.id, id)).map((m) => m.userId).sort()).toEqual(
      [a!.userId, b!.userId].sort(),
    );
  });

  it('T001 FR-001 calls every connected AI once, keeps mentions empty, picks one immediate answer and bundles it under the question', async () => {
    const { users, room } = await roomWith(['나', '가', '다', '라', '민지']);
    const [sender, ...targets] = users;
    for (const target of targets) {
      await connect(target!.token);
      await giveCard(target!.userId, room.id);
    }
    const socket = await chat(sender!.token);
    const senderProgress = collect<{ ownerId: string; stage: string }>(socket, 'mention.progress');
    const senderAggregate = collect<MentionAllProgress>(socket, MentionAllProgressEvent);
    const ownerSockets = [];
    const ownerProgress: { ownerId: string; progress: { ownerId: string; stage: string }[] }[] = [];
    const ownerHandoffs: { ownerId: string; handoffs: MentionAllHandoff[] }[] = [];
    for (const target of targets) {
      const s = await chat(target!.token);
      ownerSockets.push(s);
      ownerProgress.push({ ownerId: target!.userId, progress: collect(s, 'mention.progress') });
      ownerHandoffs.push({ ownerId: target!.userId, handoffs: collect(s, MentionAllHandoffEvent) });
    }
    const clientId = 'all-retry-1';
    const original = await sendForImmediateAnswer(socket, room.id, '토요일 저녁 어때?', {
      client_id: clientId,
    });
    expect(original).toMatchObject({ mention_all: true, mentions: [] });
    expect(await bundleMessages(room.id, original.id)).toHaveLength(1);
    const request = await prisma().mentionAllRequest.findUniqueOrThrow({
      where: { messageId: original.id },
      include: { targets: true },
    });
    expect(request.targets).toHaveLength(4);
    const rep = request.targets.find((x) => x.id === request.representativeTargetId);
    expect(rep).toBeDefined();
    expect(request.targets.filter((x) => x.status === 'immediate')).toHaveLength(0);
    expect(request.targets.filter((x) => x.status === 'answered')).toHaveLength(1);
    expect(request.targets.filter((x) => x.status === 'handoff')).toHaveLength(3);
    expect(model.inputs).toHaveLength(1);
    expect(model.inputs[0]?.trigger.text).toBe('토요일 저녁 어때?');
    const repUser = await prisma().user.findUniqueOrThrow({ where: { id: rep!.ownerId } });
    expect(model.inputs[0]?.ownerName).toBe(repUser.displayName);

    const [answer] = await bundleMessages(room.id, original.id);
    expect(answer).toMatchObject({
      authorKind: 'proxy',
      userId: rep?.ownerId,
      bundleId: original.id,
      replyToId: null,
    });
    const history = await as(sender!.token).get(`/rooms/${room.id}/messages`).expect(200);
    expect(history.body.messages.find((m: ChatMessage) => m.id === original.id)).toMatchObject({
      mention_all: true,
      mentions: [],
    });
    expect(history.body.messages.find((m: ChatMessage) => m.id === answer?.id)).toMatchObject({
      bundle_id: original.id,
    });
    expect(senderProgress).toEqual([]);
    expect(senderAggregate).toEqual([]);
    for (const entry of ownerProgress)
      for (const event of entry.progress) expect(event.ownerId).toBe(entry.ownerId);
    await vi.waitFor(() => {
      expect(
        ownerProgress.find((x) => x.ownerId === rep!.ownerId)?.progress.length,
      ).toBeGreaterThan(0);
      for (const other of request.targets.filter((t) => t.ownerId !== rep!.ownerId)) {
        expect(
          ownerProgress
            .find((x) => x.ownerId === other.ownerId)
            ?.progress.some((p) => p.stage === 'handoff'),
        ).toBe(true);
        expect(
          ownerHandoffs
            .find((x) => x.ownerId === other.ownerId)
            ?.handoffs.some((h) => h.message_id === original.id && h.available),
        ).toBe(true);
      }
    });
    expect(
      ownerHandoffs
        .find((x) => x.ownerId === rep!.ownerId)
        ?.handoffs.some((h) => h.message_id === original.id && h.available),
    ).toBe(false);

    // A repeated send with the same client_id returns the original message and never calls again.
    const retry = await sendAll(socket, room.id, '토요일 저녁 어때?', { client_id: clientId });
    expect(retry).toMatchObject({ ok: true, data: { id: original.id, client_id: clientId } });
    await new Promise((r) => setTimeout(r, 50));
    expect(model.inputs).toHaveLength(1);
    expect(
      await prisma().message.count({
        where: { roomId: room.id, userId: sender!.userId, authorKind: 'human' },
      }),
    ).toBe(1);
    expect(await bundleMessages(room.id, original.id)).toHaveLength(1);
    expect(await prisma().mentionAllTarget.count({ where: { requestId: request.id } })).toBe(4);

    // Plain text "@모두" without the selection never starts a request.
    const plain = await emitAck<ChatAck<ChatMessage>>(socket, 'message.send', {
      room_id: room.id,
      text: '@모두 토요일 저녁 어때?',
      mentions: [],
    });
    expect(plain).toMatchObject({ ok: true });
    if (!plain.ok) throw new Error('expected posted');
    expect(plain.data).not.toHaveProperty('mention_all');
    expect(
      await prisma().mentionAllRequest.findUnique({ where: { messageId: plain.data.id } }),
    ).toBeNull();
  });

  it('T001 FR-001 keeps zero targets private, same-name people, mixed selections and other rooms', async () => {
    const { users, room } = await roomWith(['나', '민지', '민지']);
    const [sender, sameA, sameB] = users;
    // Same display name members are separate targets.
    await connect(sameA!.token);
    await connect(sameB!.token);
    const socket = await chat(sender!.token);
    const ack = await sendAll(socket, room.id, '이름이 같아도 둘 다', {
      mentions: [sameA!.userId, sameA!.userId],
    });
    expect(ack).toMatchObject({ ok: true, data: { mention_all: true, mentions: [sameA!.userId] } });
    if (!ack.ok) throw new Error('expected posted');
    const request = await prisma().mentionAllRequest.findUniqueOrThrow({
      where: { messageId: ack.data.id },
      include: { targets: true },
    });
    expect(request.targets.map((x) => x.ownerId).sort()).toEqual(
      [sameA!.userId, sameB!.userId].sort(),
    );
    expect(
      await prisma().message.findFirst({ where: { roomId: room.id, bundleId: ack.data.id } }),
    ).toBeNull();

    // A room with no connected AI still accepts the question without a special notice.
    const empty = await roomWith(['혼자']);
    const emptySocket = await chat(empty.users[0]!.token);
    const notices = noticesOn(emptySocket);
    const emptyAck = await sendAll(emptySocket, empty.room.id, '아무도 없을 때');
    expect(emptyAck).toMatchObject({ ok: true, data: { mention_all: true } });
    if (!emptyAck.ok) throw new Error('expected posted');
    expect(notices).toEqual([]);
    expect(
      await prisma().mentionAllRequest.findUnique({ where: { messageId: emptyAck.data.id } }),
    ).not.toBeNull();

    // Outsiders cannot send to a room they are not in; an AI/system post never creates a request.
    const outsider = await signInConnected(t, uniqueEmail('out'), '바깥');
    const outSocket = await chat(outsider.token);
    expect(await sendAll(outSocket, room.id, '침입')).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    const system = await t.app.get(MessagesService).post({
      roomId: room.id,
      userId: null,
      authorKind: 'system',
      text: '공지',
    });
    expect(system.status).toBe('posted');
    expect(await prisma().mentionAllRequest.count({ where: { roomId: room.id } })).toBe(1);
  });

  it('T002 FR-002 picks the earliest eligible representative, respects scope/cards and never sends hidden values', async () => {
    const { users, room } = await roomWith(['나', '가', '다', '라', '바']);
    const [sender, a, b, c, d] = users;
    for (const u of [a!, b!, c!, d!]) await connect(u!.token);
    await giveCard(a!.userId, room.id, { standing_rules: ['SECRET-RULE'] });
    await giveCard(b!.userId, room.id);
    await giveCard(c!.userId, room.id);
    // C's card is expired before the question.
    await prisma().delegationCard.update({
      where: { roomId_userId: { roomId: room.id, userId: c!.userId } },
      data: { validUntil: new Date(clock.now().getTime() + 1000) },
    });
    // D cannot see ordinary schedule-signal messages in mentions-only scope.
    await prisma().roomPrivacySetting.create({
      data: {
        roomId: room.id,
        userId: d!.userId,
        levels: { time: 'availability', location: 'station', budget: 'none', food: 'none' },
        scope: 'mentions',
      },
    });
    clock.advance(2000);
    const socket = await chat(sender!.token);
    const ack = await sendAll(socket, room.id, '토요일 저녁 어때?');
    if (!ack.ok) throw new Error('expected posted');
    await vi.waitFor(async () => {
      expect(
        await prisma().message.count({ where: { roomId: room.id, bundleId: ack.data.id } }),
      ).toBe(1);
    });
    const request = await prisma().mentionAllRequest.findUniqueOrThrow({
      where: { messageId: ack.data.id },
      include: { targets: true },
    });
    const targetsById = [...request.targets].sort(
      (x, y) => x.createdAt.getTime() - y.createdAt.getTime() || (x.id < y.id ? -1 : 1),
    );
    const eligible = targetsById.filter((x) => [a!.userId, b!.userId].includes(x.ownerId));
    expect(request.representativeTargetId).toBe(eligible[0]?.id);
    const repOwner = eligible[0]?.ownerId;
    expect([a!.userId, b!.userId]).toContain(repOwner);
    expect(request.targets.find((x) => x.ownerId === c!.userId)).toMatchObject({
      status: 'handoff',
    });
    expect(request.targets.find((x) => x.ownerId === d!.userId)).toMatchObject({
      canView: false,
      status: 'handoff',
    });
    // Only the representative sees a proxy model input, and only its public card/room/question.
    expect(model.inputs).toHaveLength(1);
    const sent = JSON.stringify(model.inputs[0]);
    expect(model.inputs[0]?.ownerName).toContain(repOwner === a!.userId ? '가' : '다');
    expect(sent).not.toContain('SECRET-TITLE');
    expect(sent).not.toContain('SECRET-RULE');
    expect(sent).not.toContain('44110');
    expect(sent).not.toContain('바');
    expect(sent).toContain('토요일 저녁 어때?');
    const answer = await prisma().message.findFirstOrThrow({
      where: { roomId: room.id, bundleId: ack.data.id },
    });
    expect(answer).toMatchObject({
      authorKind: 'proxy',
      userId: repOwner,
      replyToId: null,
      bundleId: ack.data.id,
    });
    // Delivery audit references only ids, and the hidden-scope owner got no question delivery.
    const dAudit = await prisma().agentAuditEntry.findMany({
      where: { roomId: room.id, ownerId: d!.userId, kind: 'mention_all_delivery' },
    });
    expect(dAudit).toHaveLength(0);
    const deliveryAudit = await prisma().agentAuditEntry.findMany({
      where: { roomId: room.id, ownerId: repOwner, kind: 'mention_all_delivery' },
    });
    expect(
      deliveryAudit.some((e) =>
        (e.refs as { messageIds?: string[] }).messageIds?.includes(ack.data.id),
      ),
    ).toBe(true);
    const readAudit = await prisma().agentAuditEntry.findMany({
      where: { roomId: room.id, ownerId: repOwner, kind: 'read' },
    });
    expect(readAudit).toHaveLength(0);
  });

  it.each([false, true])(
    '045 leaves standing-rule confirmation in private handoff (mixed mentions: %s)',
    async (mixed) => {
      const { users, room } = await roomWith(['나', '대상']);
      const [sender, owner] = users;
      if (!sender || !owner) throw new Error('Expected both room members');
      await connect(owner.token);
      await giveCard(owner.userId, room.id, { standing_rules: ['합성 상시 규칙 표식'] });
      const socket = await chat(sender.token);
      const recipient = await chat(owner.token);
      const senderHandoffs = collect<MentionAllHandoff>(socket, MentionAllHandoffEvent);
      const ownerHandoffs = collect<MentionAllHandoff>(recipient, MentionAllHandoffEvent);
      const ack = await sendAll(
        socket,
        room.id,
        '토요일로 확정할까?',
        mixed ? { mentions: [owner.userId] } : {},
      );
      if (!ack.ok) throw new Error('expected posted');
      await vi.waitFor(
        async () => {
          expect(
            await prisma().mentionAllTarget.findFirst({
              where: { ownerId: owner.userId, request: { messageId: ack.data.id } },
            }),
          ).toMatchObject({ status: 'handoff' });
        },
        { timeout: 2_500 },
      );
      await vi.waitFor(
        () => {
          expect(
            ownerHandoffs.some((item) => item.message_id === ack.data.id && item.available),
          ).toBe(true);
        },
        { timeout: 2_500 },
      );
      expect(senderHandoffs).toEqual([]);
      const path = `/rooms/${room.id}/mention-all/handoffs`;
      expect((await as(owner.token).get(path).expect(200)).body.handoffs).toEqual(
        expect.arrayContaining([expect.objectContaining({ message_id: ack.data.id })]),
      );
      expect((await as(sender.token).get(path).expect(200)).body.handoffs).toEqual([]);
      expect(await prisma().approval.count({ where: { roomId: room.id } })).toBe(0);
      expect(
        await prisma().message.findMany({
          where: { roomId: room.id, id: { not: ack.data.id } },
        }),
      ).toEqual([]);
      expect(model.inputs).toHaveLength(0);
    },
  );

  it('T002 FR-005 drops a late immediate result at 10s, opens handoff, ends at 300s and notifies late owners/senders', async () => {
    const { users, room } = await roomWith(['나', '가', '다']);
    const [sender, a, b] = users;
    const connA = await connect(a!.token);
    const connB = await connect(b!.token);
    // Only A has a card, so A is deterministically the immediate representative.
    await giveCard(a!.userId, room.id);
    const senderSocket = await chat(sender!.token);
    const ownerSocket = await chat(a!.token);
    const ownerNotices = noticesOn(ownerSocket);
    const ownerHandoffs = collect<MentionAllHandoff>(ownerSocket, MentionAllHandoffEvent);
    const ownerProgress = collect<{ ownerId: string; stage: string }>(
      ownerSocket,
      'mention.progress',
    );
    const senderProgress = collect<{ ownerId: string; stage: string }>(
      senderSocket,
      'mention.progress',
    );
    const senderNotices = noticesOn(senderSocket);

    let release!: (value: string) => void;
    model.answer = () =>
      new Promise<string>((resolve) => {
        release = resolve;
      });
    const ack = await sendAll(senderSocket, room.id, '늦게 답할게');
    if (!ack.ok) throw new Error('expected posted');
    const originalId = ack.data.id;
    await vi.waitFor(() => expect(model.inputs).toHaveLength(1));
    const before = await prisma().mentionAllRequest.findUniqueOrThrow({
      where: { messageId: originalId },
      include: { targets: true },
    });
    const rep = before.targets.find((x) => x.id === before.representativeTargetId);
    expect(rep?.ownerId).toBe(a!.userId);
    expect(rep?.status).toBe('immediate');

    clock.advance(10_000);
    await t.app.get(MentionAllService).sweepDue();
    expect(
      (await prisma().mentionAllTarget.findUniqueOrThrow({ where: { id: rep!.id } })).status,
    ).toBe('handoff');
    await vi.waitFor(() =>
      expect(
        ownerHandoffs.some(
          (h) => h.message_id === originalId && h.available && h.provider === 'claude',
        ),
      ).toBe(true),
    );
    expect(ownerProgress.some((p) => p.ownerId === a!.userId && p.stage === 'handoff')).toBe(true);
    expect(senderProgress).toEqual([]);
    // Other owner answers immediately while the representative is late.
    const bAnswer = await postReply(connB.access, room.id, '나는 돼', originalId).expect(201);
    expect(bAnswer.body).toMatchObject({ status: 'posted' });
    expect(await bundleMessages(room.id, originalId)).toHaveLength(1);

    // Late immediate result is dropped and never posted.
    release('늦게 도착한 대리인 답');
    await new Promise((r) => setTimeout(r, 80));
    expect(await bundleMessages(room.id, originalId)).toHaveLength(1);
    expect(
      (await prisma().message.findMany({ where: { roomId: room.id, bundleId: originalId } })).some(
        (m) => m.text.includes('늦게 도착한'),
      ),
    ).toBe(false);

    // A second question with no answers ends at 300s: sender gets "no answers", late owner gets copy.
    await prisma().delegationCard.deleteMany({ where: { roomId: room.id } });
    await t.app.get(MessagesService).post({
      roomId: room.id,
      userId: sender!.userId,
      authorKind: 'human',
      text: '사람',
      mentions: [],
    });
    const second = await sendAll(senderSocket, room.id, '아무도 대답 안 해');
    if (!second.ok) throw new Error('expected posted');
    const secondId = second.data.id;
    clock.advance(5 * 60 * 1000);
    await t.app.get(MentionAllService).sweepDue();
    await vi.waitFor(() =>
      expect(senderNotices.some((n) => n.message_id === secondId && n.code === 'no_answers')).toBe(
        true,
      ),
    );
    expect(
      senderNotices.find((n) => n.message_id === secondId && n.code === 'no_answers')?.text,
    ).toBe('아직 도착한 답이 없어요');
    expect(
      await prisma().mentionAllRequest.findUnique({ where: { messageId: secondId } }),
    ).toBeNull();
    const late = await postReply(connA.access, room.id, '너무 늦은 답', secondId).expect(201);
    expect(late.body).toMatchObject({ status: 'denied' });
    await vi.waitFor(() => expect(ownerNotices.some((n) => n.code === 'late')).toBe(true));
    expect(ownerNotices.find((n) => n.code === 'late')?.text).toBe(
      '답할 시간이 지났어요. 새로 불러 주세요',
    );
  });

  it('T003 FR-004 allows only three AI answers in a row, closes the fourth target and resets only after a person speaks', async () => {
    const { users, room } = await roomWith(['나', '가', '다', '라', '마']);
    const [sender, ...owners] = users;
    const conns = await Promise.all(owners.map((u) => connect(u!.token)));
    const socket = await chat(sender!.token);
    const ack = await sendAll(socket, room.id, '넷이서 대답해 봐');
    if (!ack.ok) throw new Error('expected posted');
    const originalId = ack.data.id;
    // A neutral system notice neither counts nor breaks the run.
    await t.app.get(MessagesService).post({
      roomId: room.id,
      userId: null,
      authorKind: 'system',
      text: '공지',
    });
    const results = await Promise.all(
      owners.map((_, i) => postReply(conns[i]!.access, room.id, `답 ${i + 1}`, originalId)),
    );
    const bodies = results.map((r) => r.body as { status: string; rule?: string });
    expect(bodies.filter((b) => b.status === 'posted')).toHaveLength(3);
    const denied = bodies.filter((b) => b.status === 'denied');
    expect(denied).toHaveLength(1);
    expect(denied[0]?.rule).toBe('consecutive_bot');
    expect(await bundleMessages(room.id, originalId)).toHaveLength(3);
    const closed = await prisma().mentionAllTarget.findFirstOrThrow({
      where: { request: { messageId: originalId }, status: 'closed' },
    });
    // Even after a person speaks, the dropped fourth answer is not resent.
    await emitAck<ChatAck<ChatMessage>>(socket, 'message.send', {
      room_id: room.id,
      text: '사람이 말했어',
      mentions: [],
    });
    const closedConn = conns[owners.findIndex((u) => u!.userId === closed.ownerId)]!;
    const retry = await postReply(closedConn.access, room.id, '다시 보낼게', originalId);
    expect(retry.body).toMatchObject({ status: 'denied' });
    expect(await bundleMessages(room.id, originalId)).toHaveLength(3);

    // A new @모두 question after a person resets the run and can be answered by that same owner.
    const next = await sendAll(socket, room.id, '새 질문');
    if (!next.ok) throw new Error('expected posted');
    const nextAnswer = await postReply(closedConn.access, room.id, '새 답', next.data.id);
    expect(nextAnswer.body).toMatchObject({ status: 'posted' });
  });

  it('T003 FR-004 shares the 10-minute cap across proxy and agent, enforces one answer per owner, and releases at 600s', async () => {
    const { users, room } = await roomWith(['나', '가']);
    const [sender, a] = users;
    const conn = await connect(a!.token);
    await giveCard(a!.userId, room.id);
    const socket = await chat(sender!.token);
    const answer = async (text: string) => {
      const sent = await sendForImmediateAnswer(socket, room.id, text);
      expect(await bundleMessages(room.id, sent.id)).toHaveLength(1);
    };
    // 1: proxy answer.
    await answer('첫 번째');
    // 2: remove the card so the next one is answered by the real agent (handoff).
    await prisma().delegationCard.delete({
      where: { roomId_userId: { roomId: room.id, userId: a!.userId } },
    });
    await t.app.get(MessagesService).post({
      roomId: room.id,
      userId: sender!.userId,
      authorKind: 'human',
      text: '사람',
      mentions: [],
    });
    const q2 = await sendAll(socket, room.id, '두 번째');
    if (!q2.ok) throw new Error('expected posted');
    const agentAnswer = await postReply(conn.access, room.id, '실제 답', q2.data.id).expect(201);
    expect(agentAnswer.body).toMatchObject({ status: 'posted' });
    // A duplicate answer from the same owner to the same question is refused.
    const duplicate = await postReply(conn.access, room.id, '중복 답', q2.data.id).expect(201);
    expect(duplicate.body).toMatchObject({ status: 'denied' });
    expect(await bundleMessages(room.id, q2.data.id)).toHaveLength(1);
    // 3: a new card, proxy again.
    await giveCard(a!.userId, room.id);
    await t.app.get(MessagesService).post({
      roomId: room.id,
      userId: sender!.userId,
      authorKind: 'human',
      text: '사람',
      mentions: [],
    });
    await answer('세 번째');
    // 4: in the same ten minutes the fourth is refused (no answer from this owner).
    await t.app.get(MessagesService).post({
      roomId: room.id,
      userId: sender!.userId,
      authorKind: 'human',
      text: '사람',
      mentions: [],
    });
    const q4 = await sendAll(socket, room.id, '네 번째');
    if (!q4.ok) throw new Error('expected posted');
    await vi.waitFor(async () => {
      expect(
        await prisma().mentionAllTarget.findFirst({
          where: { request: { messageId: q4.data.id }, ownerId: a!.userId },
        }),
      ).toMatchObject({ status: 'closed' });
    });
    expect(await bundleMessages(room.id, q4.data.id)).toHaveLength(0);
    const fourthAgent = await postReply(conn.access, room.id, '네 번째 실제 답', q4.data.id).expect(
      201,
    );
    expect(fourthAgent.body).toMatchObject({ status: 'denied' });

    // At 600s+ the window releases and a new question can be answered again.
    clock.advance(601_000);
    await t.app.get(MessagesService).post({
      roomId: room.id,
      userId: sender!.userId,
      authorKind: 'human',
      text: '시간이 지난 뒤',
      mentions: [],
    });
    await answer('다섯 번째');
  });

  it('T002 FR-002 actual assistant sees an @모두 question through room.read and replies through the single posting path', async () => {
    const { users, room } = await roomWith(['나', '가']);
    const [sender, a] = users;
    const conn = await connect(a!.token);
    const socket = await chat(sender!.token);
    const ack = await sendAll(socket, room.id, '토요일 저녁 어때?');
    if (!ack.ok) throw new Error('expected posted');
    const originalId = ack.data.id;
    await vi.waitFor(async () => {
      expect(
        await prisma().mentionAllTarget.findFirstOrThrow({
          where: { request: { messageId: originalId }, ownerId: a!.userId },
        }),
      ).toMatchObject({ status: 'handoff' });
    });
    // The owner's real assistant reads the room through the real 019 room.read path; the
    // schedule_signals scope must still include the @모두 question.
    const read = await http()
      .get(`/agent/rooms/${room.id}/messages`)
      .set('Authorization', `Bearer ${conn.access}`)
      .expect(200);
    expect(read.body.messages.find((m: ChatMessage) => m.id === originalId)).toMatchObject({
      text: '토요일 저녁 어때?',
      author_kind: 'human',
      mention_all: true,
      mentions: [],
    });
    const posted = await postReply(conn.access, room.id, '토요일 저녁 좋아요', originalId).expect(
      201,
    );
    expect(posted.body).toMatchObject({ status: 'posted' });
    const [answer] = await bundleMessages(room.id, originalId);
    expect(answer).toMatchObject({
      authorKind: 'agent',
      userId: a!.userId,
      bundleId: originalId,
      replyToId: null,
    });
  });

  it('T002 FR-002 holds an answer copied from an @모두 question read in another room (011 US2.2)', async () => {
    const owner = await signInConnected(t, uniqueEmail('owner'), '민지');
    const sender = await signInConnected(t, uniqueEmail('sender'), '지우');
    const conn = await connect(owner.token);
    const makeRoom = async (name: string) => {
      const created = await as(sender.token).post('/rooms', { name }).expect(201);
      await as(owner.token)
        .post('/rooms/join', { invite_code: created.body.invite_code })
        .expect(200);
      return created.body.id as string;
    };
    const roomA = await makeRoom('전체 질문 방');
    const roomB = await makeRoom('복사 확인 방');
    await bindRoomsForUser(t, owner.userId, [roomA, roomB]);
    const senderSocket = await chat(sender.token);
    const copied = '토요일 저녁 일곱 시에 가상호프에서 만나기로 확정했어요';
    const asked = await sendAll(senderSocket, roomA, copied);
    if (!asked.ok) throw new Error('expected posted');
    // The owner's real assistant reads the @모두 question from room A through room.read.
    const read = await http()
      .get(`/agent/rooms/${roomA}/messages`)
      .set('Authorization', `Bearer ${conn.access}`)
      .expect(200);
    expect(read.body.messages.some((m: ChatMessage) => m.id === asked.data.id)).toBe(true);

    const questionB = await sendAll(senderSocket, roomB, '일요일 점심은 어떤가요?');
    if (!questionB.ok) throw new Error('expected posted');
    const copiedReply = await postReply(conn.access, roomB, copied, questionB.data.id).expect(201);
    expect(copiedReply.body).toMatchObject({ status: 'held' });
    expect(await bundleMessages(roomB, questionB.data.id)).toHaveLength(0);
    expect(
      await prisma().message.count({ where: { roomId: roomB, authorKind: { not: 'human' } } }),
    ).toBe(0);
    const held = await prisma().heldMessage.findFirstOrThrow({
      where: { roomId: roomB, ownerId: owner.userId, status: 'pending' },
    });
    expect(held.bundleId).toBe(questionB.data.id);
    expect(JSON.stringify(held.findings)).toContain('other_room');
    const publicHistory = await as(sender.token).get(`/rooms/${roomB}/messages`).expect(200);
    expect(publicHistory.body.messages).toHaveLength(1);
  });

  it('T002 FR-002 reducing the read scope revokes an existing handoff and blocks the answer', async () => {
    const { users, room } = await roomWith(['나', '가']);
    const [sender, a] = users;
    const conn = await connect(a!.token);
    const senderSocket = await chat(sender!.token);
    const ownerSocket = await chat(a!.token);
    const handoffs = collect<MentionAllHandoff>(ownerSocket, MentionAllHandoffEvent);
    const ack = await sendAll(senderSocket, room.id, '범위를 줄일 질문');
    if (!ack.ok) throw new Error('expected posted');
    const originalId = ack.data.id;
    await vi.waitFor(async () => {
      expect(
        await prisma().mentionAllTarget.findFirstOrThrow({
          where: { request: { messageId: originalId }, ownerId: a!.userId },
        }),
      ).toMatchObject({ status: 'handoff' });
    });
    expect(
      (await as(a!.token).get(`/rooms/${room.id}/mention-all/handoffs`).expect(200)).body.handoffs,
    ).toEqual([expect.objectContaining({ message_id: originalId })]);
    await as(a!.token).post(`/rooms/${room.id}/privacy`, { scope: 'mentions' }).expect(200);
    await vi.waitFor(() =>
      expect(handoffs.some((h) => h.message_id === originalId && h.available === false)).toBe(true),
    );
    expect(
      (await as(a!.token).get(`/rooms/${room.id}/mention-all/handoffs`).expect(200)).body.handoffs,
    ).toEqual([]);
    expect(
      (
        await prisma().mentionAllTarget.findFirstOrThrow({
          where: { request: { messageId: originalId }, ownerId: a!.userId },
        })
      ).status,
    ).toBe('closed');
    const denied = await postReply(conn.access, room.id, '범위 밖 답', originalId).expect(201);
    expect(denied.body).toMatchObject({ status: 'denied' });
    expect(await bundleMessages(room.id, originalId)).toHaveLength(0);
  });

  async function handedOff() {
    const { users, room } = await roomWith(['나', '가'], 1);
    const [sender, owner] = users;
    if (!sender || !owner) throw new Error('Expected two members');
    const conn = await connect(owner.token);
    const socket = await chat(sender.token);
    const statusOf = async (messageId: string) =>
      (
        await prisma().mentionAllTarget.findFirstOrThrow({
          where: { request: { messageId }, ownerId: owner.userId },
        })
      ).status;
    return {
      room,
      owner,
      conn,
      statusOf,
      pending: async () => {
        const ack = await sendAll(socket, room.id);
        if (!ack.ok) throw new Error('expected posted');
        await vi.waitFor(async () => expect(await statusOf(ack.data.id)).toBe('handoff'));
        return ack.data.id;
      },
      scope: (scope: string) =>
        as(owner.token)
          .post(`/rooms/${room.id}/privacy`, { scope })
          .expect(200)
          .then((res) => res),
    };
  }

  it('063 US3.3 keeps an old question closed when the scope widens right after narrowing', async () => {
    const w = await handedOff();
    for (let i = 0; i < 5; i++) {
      const id = await w.pending();
      // Queue the widening behind the narrowing, so nothing runs between their transactions.
      let changes: Promise<unknown> = Promise.resolve();
      await prisma().$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${w.room.id} FOR UPDATE`;
        const waiting = (count: number) =>
          vi.waitFor(async () => {
            const [row] = await prisma().$queryRaw<[{ count: bigint }]>`
              SELECT count(*) FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`;
            expect(Number(row.count)).toBe(count);
          });
        const narrow = w.scope('mentions');
        await waiting(1);
        const widen = w.scope('schedule_signals');
        await waiting(2);
        changes = Promise.all([narrow, widen]);
      });
      await changes;
      expect(await w.statusOf(id)).toBe('closed');
      const late = await postReply(w.conn.access, w.room.id, '이전 답', id);
      expect(late.body.status).toBe('denied');
    }
    // And widen after the narrowing commits but before its own call returns.
    const id = await w.pending();
    const db = prisma();
    const commit = db.$transaction.bind(db) as (run: unknown) => Promise<unknown>;
    const spy = vi.spyOn(db, '$transaction').mockImplementationOnce((async (run: unknown) => {
      const result = await commit(run);
      await w.scope('schedule_signals');
      return result;
    }) as never);
    await t.app.get(PrivacySettingsService).change(w.owner.userId, w.room.id, {
      scope: 'mentions',
    });
    spy.mockRestore();
    expect(await w.statusOf(id)).toBe('closed');
    const fresh = await w.pending();
    expect((await postReply(w.conn.access, w.room.id, '새 답', fresh)).body.status).toBe('posted');
  });

  it('063 US3.3 a room policy change also closes what a member can no longer see', async () => {
    const w = await handedOff();
    const id = await w.pending();
    const setting = { roomId_userId: { roomId: w.room.id, userId: w.owner.userId } };
    const store = (scope: 'mentions' | 'schedule_signals') =>
      prisma().roomPrivacySetting.upsert({
        where: setting,
        create: { roomId: w.room.id, userId: w.owner.userId, scope, levels: {} },
        update: { scope },
      });
    // No policy hides @모두 by itself, so leave the question open behind a narrower scope.
    await store('mentions');
    const emit = vi.spyOn(t.app.get(RealtimeService), 'emitToUser');
    await as(w.owner.token)
      .post(`/rooms/${w.room.id}/policy`, { fullRoomForbidden: true })
      .expect(200);
    expect(await w.statusOf(id)).toBe('closed');
    expect(emit).toHaveBeenCalledWith(w.owner.userId, MentionAllHandoffEvent, {
      room_id: w.room.id,
      message_id: id,
      available: false,
    });
    await store('schedule_signals');
    expect((await postReply(w.conn.access, w.room.id, '이전 답', id)).body.status).toBe('denied');
  });

  it('T002 FR-002 scope reduction during the immediate window closes the target without offering handoff', async () => {
    const { users, room } = await roomWith(['나', '가']);
    const [sender, a] = users;
    const conn = await connect(a!.token);
    await giveCard(a!.userId, room.id);
    let release!: (value: string) => void;
    model.answer = () =>
      new Promise<string>((resolve) => {
        release = resolve;
      });
    const senderSocket = await chat(sender!.token);
    const ownerSocket = await chat(a!.token);
    const handoffs = collect<MentionAllHandoff>(ownerSocket, MentionAllHandoffEvent);
    const ack = await sendAll(senderSocket, room.id, '즉시 답변 중 범위 축소');
    if (!ack.ok) throw new Error('expected posted');
    const originalId = ack.data.id;
    await vi.waitFor(() => expect(model.inputs).toHaveLength(1));
    await as(a!.token).post(`/rooms/${room.id}/privacy`, { scope: 'mentions' }).expect(200);
    clock.advance(10_000);
    await t.app.get(MentionAllService).sweepDue();
    expect(
      (
        await prisma().mentionAllTarget.findFirstOrThrow({
          where: { request: { messageId: originalId }, ownerId: a!.userId },
        })
      ).status,
    ).toBe('closed');
    expect(handoffs.some((h) => h.message_id === originalId && h.available === true)).toBe(false);
    expect(
      (await as(a!.token).get(`/rooms/${room.id}/mention-all/handoffs`).expect(200)).body.handoffs,
    ).toEqual([]);
    release('늦은 답');
    await new Promise((r) => setTimeout(r, 80));
    expect(await bundleMessages(room.id, originalId)).toHaveLength(0);
    const denied = await postReply(conn.access, room.id, '실제 답', originalId).expect(201);
    expect(denied.body).toMatchObject({ status: 'denied' });
  });

  it('T002 FR-002/003 restores only current server-allowed handoffs and retracts them on reconnect or expiry', async () => {
    const { users, room } = await roomWith(['나', '가', '다']);
    const [sender, a, b] = users;
    await connect(a!.token);
    const connB = await connect(b!.token);
    await giveCard(a!.userId, room.id);
    const socket = await chat(sender!.token);
    const first = await sendAll(socket, room.id, '첫 질문');
    if (!first.ok) throw new Error('expected posted');
    await vi.waitFor(async () => {
      expect(await bundleMessages(room.id, first.data.id)).toHaveLength(1);
    });
    // The answered representative gets no handoff; the remaining target gets one.
    expect(
      (await as(a!.token).get(`/rooms/${room.id}/mention-all/handoffs`).expect(200)).body.handoffs,
    ).toEqual([]);
    const bAllowed = await as(b!.token).get(`/rooms/${room.id}/mention-all/handoffs`).expect(200);
    expect(bAllowed.body.handoffs).toEqual([
      expect.objectContaining({
        message_id: first.data.id,
        provider: 'claude',
        expires_at: expect.any(String),
      }),
    ]);

    // Replacing the connection makes the old snapshot ineligible, even before expiry.
    await connect(b!.token);
    expect(
      (await as(b!.token).get(`/rooms/${room.id}/mention-all/handoffs`).expect(200)).body.handoffs,
    ).toEqual([]);
    // Old token is revoked; owner session still sees nothing for the mismatched snapshot.
    expect(
      (await as(b!.token).get(`/rooms/${room.id}/mention-all/handoffs`).expect(200)).body.handoffs,
    ).toEqual([]);

    // A fresh question captures the new connection and is allowed until its 5-minute expiry.
    await t.app.get(MessagesService).post({
      roomId: room.id,
      userId: sender!.userId,
      authorKind: 'human',
      text: '사람',
      mentions: [],
    });
    const second = await sendForImmediateAnswer(socket, room.id, '두 번째 질문');
    await vi.waitFor(async () => {
      const handoffs = (
        await as(b!.token).get(`/rooms/${room.id}/mention-all/handoffs`).expect(200)
      ).body.handoffs as { message_id: string }[];
      expect(handoffs.some((h) => h.message_id === second.id)).toBe(true);
    });
    clock.advance(5 * 60 * 1000 + 1000);
    await t.app.get(MentionAllService).sweepDue();
    expect(
      (await as(b!.token).get(`/rooms/${room.id}/mention-all/handoffs`).expect(200)).body.handoffs,
    ).toEqual([]);
    expect(connB.access).toBeTruthy();
  });

  it('T003 a refused held approval commits target closure and denial audit, and retry after a person still fails', async () => {
    const { users, room } = await roomWith(['나', '가', '다', '라', '마']);
    const [sender, a, b, c, d] = users;
    const connA = await connect(a!.token);
    const connB = await connect(b!.token);
    const connC = await connect(c!.token);
    const connD = await connect(d!.token);
    await giveCard(a!.userId, room.id);
    model.answer = async () => {
      throw new Error('fail');
    };
    const socket = await chat(sender!.token);
    const ack = await sendAll(socket, room.id, '보류와 한도');
    if (!ack.ok) throw new Error('expected posted');
    const originalId = ack.data.id;
    await vi.waitFor(async () => {
      expect(
        await prisma().mentionAllTarget.findFirstOrThrow({
          where: { request: { messageId: originalId }, ownerId: a!.userId },
        }),
      ).toMatchObject({ status: 'handoff' });
    });
    const copied = await seedOtherRoomCopy(a!.userId);
    const held = await postReply(
      connA.access,
      room.id,
      `그쪽 방 얘기인데 ${copied}`,
      originalId,
    ).expect(201);
    expect(held.body).toMatchObject({ status: 'held' });
    const hold = await prisma().heldMessage.findFirstOrThrow({
      where: { roomId: room.id, ownerId: a!.userId, status: 'pending' },
    });
    // Three other targets answer, filling the consecutive run and the owner's cap bucket.
    for (const [conn, text] of [
      [connB, '가 답'],
      [connC, '다 답'],
      [connD, '라 답'],
    ] as const) {
      const res = await postReply(conn.access, room.id, text, originalId).expect(201);
      expect(res.body).toMatchObject({ status: 'posted' });
    }
    // Approving the held fourth answer is refused; target closure and audit commit before the error.
    await as(a!.token)
      .post(`/rooms/${room.id}/held/${hold.id}/revise`, { text: '수정한 답' })
      .expect(409);
    expect(
      (
        await prisma().mentionAllTarget.findFirstOrThrow({
          where: { request: { messageId: originalId }, ownerId: a!.userId },
        })
      ).status,
    ).toBe('closed');
    const deniedBefore = await prisma().agentAuditEntry.findMany({
      where: { roomId: room.id, ownerId: a!.userId, kind: 'denied' },
      orderBy: { createdAt: 'asc' },
    });
    expect(
      deniedBefore.some(
        (e) => (e.snapshot as { rule?: string } | null)?.rule === 'consecutive_bot',
      ),
    ).toBe(true);
    const deniedCount = deniedBefore.length;

    // A person speaks, but the closed target still refuses the same held answer on retry.
    const human = await emitAck<ChatAck<ChatMessage>>(socket, 'message.send', {
      room_id: room.id,
      text: '사람이 말했어',
      mentions: [],
    });
    expect(human).toMatchObject({ ok: true });
    await as(a!.token)
      .post(`/rooms/${room.id}/held/${hold.id}/revise`, { text: '수정한 답' })
      .expect(409);
    expect(await bundleMessages(room.id, originalId)).toHaveLength(3);
    expect(
      (
        await prisma().mentionAllTarget.findFirstOrThrow({
          where: { request: { messageId: originalId }, ownerId: a!.userId },
        })
      ).status,
    ).toBe('closed');
    expect(
      await prisma().agentAuditEntry.count({
        where: { roomId: room.id, ownerId: a!.userId, kind: 'denied' },
      }),
    ).toBeGreaterThanOrEqual(deniedCount);
    expect(
      await prisma().agentAuditEntry.findMany({
        where: { roomId: room.id, ownerId: a!.userId, kind: 'denied' },
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          snapshot: expect.objectContaining({ rule: 'consecutive_bot' }),
        }),
      ]),
    );
  });

  it('T003 rechecks held answers on approval, rejects duplicates/connection changes and supports audit deletion', async () => {
    const { users, room } = await roomWith(['나', '가']);
    const [sender, a] = users;
    const conn = await connect(a!.token);
    await giveCard(a!.userId, room.id);
    // Make the immediate proxy fail so this owner is a handoff target for the same question.
    model.answer = async () => {
      throw new Error('no model today');
    };
    const socket = await chat(sender!.token);
    const ack = await sendAll(socket, room.id, '보류 시험');
    if (!ack.ok) throw new Error('expected posted');
    const originalId = ack.data.id;
    await vi.waitFor(async () => {
      expect(
        await prisma().mentionAllTarget.findFirstOrThrow({
          where: { request: { messageId: originalId }, ownerId: a!.userId },
        }),
      ).toMatchObject({ status: 'handoff' });
    });

    // Agent answer copying another room is held for owner review.
    const copied = await seedOtherRoomCopy(a!.userId);
    const held = await postReply(
      conn.access,
      room.id,
      `그쪽 방 얘기인데 ${copied}`,
      originalId,
    ).expect(201);
    expect(held.body).toMatchObject({ status: 'held' });
    const holdRow = await prisma().heldMessage.findFirstOrThrow({
      where: { roomId: room.id, ownerId: a!.userId, status: 'pending' },
    });
    expect(holdRow.bundleId).toBe(originalId);
    expect(await bundleMessages(room.id, originalId)).toHaveLength(0);

    // Before approval the owner answers normally; approving the held message is now a duplicate.
    const normal = await postReply(conn.access, room.id, '정상 답', originalId).expect(201);
    expect(normal.body).toMatchObject({ status: 'posted' });
    await as(a!.token)
      .post(`/rooms/${room.id}/held/${holdRow.id}/revise`, { text: '수정한 답' })
      .expect(409);
    expect(await bundleMessages(room.id, originalId)).toHaveLength(1);

    // Audit entries for the mention-all delivery/post exist and can be deleted by the owner.
    const audit = await prisma().agentAuditEntry.findMany({
      where: { roomId: room.id, ownerId: a!.userId },
    });
    expect(audit.some((e) => e.kind === 'mention_all_delivery')).toBe(true);
    expect(audit.some((e) => e.kind === 'post')).toBe(true);
    await as(a!.token).delete(`/audit/rooms/${room.id}/entries`).expect(204);
    expect(
      await prisma().agentAuditEntry.count({ where: { roomId: room.id, ownerId: a!.userId } }),
    ).toBe(0);

    // A held answer approved after the connection changes is refused and nothing is posted.
    model.answer = async () => {
      throw new Error('fail');
    };
    const q3 = await sendAll(socket, room.id, '보류 뒤 연결 변경');
    if (!q3.ok) throw new Error('expected posted');
    await vi.waitFor(async () => {
      expect(
        await prisma().mentionAllTarget.findFirstOrThrow({
          where: { request: { messageId: q3.data.id }, ownerId: a!.userId },
        }),
      ).toMatchObject({ status: 'handoff' });
    });
    const copied2 = await seedOtherRoomCopy(a!.userId);
    const held2 = await postReply(
      conn.access,
      room.id,
      `그쪽 방 얘기인데 ${copied2}`,
      q3.data.id,
    ).expect(201);
    expect(held2.body).toMatchObject({ status: 'held' });
    const row2 = await prisma().heldMessage.findFirstOrThrow({
      where: { roomId: room.id, ownerId: a!.userId, status: 'pending' },
    });
    // Reconnect replaces the connection snapshot, so approving the held answer must fail.
    await connect(a!.token);
    await as(a!.token)
      .post(`/rooms/${room.id}/held/${row2.id}/revise`, { text: '안전한 답' })
      .expect(409);
    expect(await bundleMessages(room.id, q3.data.id)).toHaveLength(0);
  });
});
