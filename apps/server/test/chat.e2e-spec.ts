import type { ChatAck, ChatMessage, MessageHistoryPage, RoomDetail } from '@dadeul/room-protocol';
import { Logger } from '@nestjs/common';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { MessagesService } from '../src/chat/messages.service.js';
import { MultiMentionRetries } from '../src/chat/multi-mention-retries.js';
import { RealtimeService } from '../src/chat/realtime.service.js';
import { RoomsService } from '../src/chat/rooms.service.js';
import { CLOCK, type Clock } from '../src/common/clock.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  bindRoomsForUser,
  collect,
  connectAgentWithAccess,
  connectChat,
  createTestApp,
  emitAck,
  hasDatabase,
  nextEvent,
  signInConnected,
  type TestApp,
} from './helpers.js';

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

it('061 T003 bounds each sending socket independently and expires its selection', () => {
  vi.useFakeTimers();
  try {
    const retries = new MultiMentionRetries();
    const open = (key: string, id: string) =>
      retries.open(key, { id, roomId: 'room', userId: 'asker' }, ['a', 'b'], new Date());
    open('tab', 'other');
    for (let index = 0; index <= 100; index++) open('first', String(index));
    expect(retries.get('first', '0')).toBeUndefined();
    expect(retries.get('first', '1')).toBeDefined();
    retries.disconnect('first');
    expect(retries.get('first', '100')).toBeUndefined();
    expect(retries.get('tab', 'other')).toBeDefined();
    vi.advanceTimersByTime(300_000);
    expect(retries.get('tab', 'other')).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

describe.skipIf(!hasDatabase)('rooms and real-time chat (e2e, database)', () => {
  let t: TestApp;
  const sockets: Socket[] = [];
  const http = () => request(t.app.getHttpServer());
  const as = (token: string) => ({
    get: (path: string) => http().get(path).set('Authorization', `Bearer ${token}`),
    post: (path: string, body?: object) =>
      http().post(path).set('Authorization', `Bearer ${token}`).send(body),
  });
  const chat = async (token: string) => {
    const socket = await connectChat(t.url, token);
    sockets.push(socket);
    return socket;
  };
  const send = (socket: Socket, room_id: string, text: string, client_id?: string) =>
    emitAck<ChatAck<ChatMessage>>(socket, 'message.send', { room_id, text, client_id });

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterEach(() => {
    for (const s of sockets.splice(0)) s.close();
  });

  afterAll(async () => {
    await t.app.close();
  });

  async function roomWithTwoMembers() {
    const minji = await signInConnected(t, undefined, '민지');
    const junho = await signInConnected(t, undefined, '준호');
    const created = await as(minji.token).post('/rooms', { name: '금요일 저녁' }).expect(201);
    const room: RoomDetail = created.body;
    await as(junho.token).post('/rooms/join', { invite_code: room.invite_code }).expect(200);
    return { minji, junho, room };
  }

  it('032 validates selected targets and only lets the owner customize a connected AI', async () => {
    const { minji, junho, room } = await roomWithTwoMembers();
    const socket = await chat(minji.token);
    const post = (data: object) =>
      emitAck<ChatAck<ChatMessage>>(socket, 'message.send', {
        room_id: room.id,
        text: '질문',
        ...data,
      });
    for (const data of [
      { ai_targets: [junho.userId] },
      { ai_targets: ['1', '2', '3', '4'] },
      { mentions: ['missing'], strict_mentions: true },
    ]) {
      expect(await post(data)).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    }
    await connectAgentWithAccess(t, junho.token);
    const list = await as(junho.token).get('/agent-connections').expect(200);
    const path = `/agent-connections/${list.body[0].id}`;
    const profile = { name: '보리', face: 1, color: 3 };
    const save = (token: string, body: object) =>
      http().put(`${path}/profile`).set('Authorization', `Bearer ${token}`).send(body);
    await save(minji.token, profile).expect(404);
    await save(junho.token, { ...profile, face: 8 }).expect(400);
    await save(junho.token, profile).expect(204);
    const members = async () => (await as(minji.token).get(`/rooms/${room.id}`)).body.members;
    expect(await members()).toContainEqual(
      expect.objectContaining({ user_id: junho.userId, ai_profile: profile }),
    );
    const progress = collect<{ pending: number; done: boolean }>(socket, 'mention.all.progress');
    const ack = await post({ ai_targets: 'all', evidence: 'calendar' });
    // Spec 036: @모두 stores a bundle flag instead of expanding personal mentions.
    expect(ack).toMatchObject({ ok: true, data: { mentions: [], mention_all: true } });
    if (!ack.ok) throw new Error('expected accepted message');
    expect(ack.data).not.toHaveProperty('evidence');
    expect(progress).toEqual([]);
    const retry = { roomId: room.id, requestId: ack.data.id, ownerId: junho.userId };
    expect(await emitAck(socket, 'mention.retry', retry)).toMatchObject({ ok: false });
    const history = await emitAck<ChatAck<MessageHistoryPage>>(socket, 'message.history', {
      room_id: room.id,
    });
    expect(
      history.ok && history.data.messages.filter((m) => m.author_kind === 'human'),
    ).toHaveLength(1);
    await http().delete(path).set('Authorization', `Bearer ${junho.token}`).expect(204);
    expect(await members()).not.toContainEqual(expect.objectContaining({ ai_profile: profile }));
  });
  it('061 T003 retries only the original AI selection on its sending socket, once in [30s, 5m)', async () => {
    const { minji, junho, room } = await roomWithTwoMembers();
    const third = await signInConnected(t);
    const person = await signInConnected(t);
    const db = t.app.get(PrismaService);
    for (const member of [third, person]) {
      await as(member.token).post('/rooms/join', { invite_code: room.invite_code }).expect(200);
    }
    for (const member of [junho, third, person]) {
      await db.agentGrant.update({
        where: { userId: member.userId },
        data: { profile: { name: '보리', face: 1, color: 3 } },
      });
    }
    const socket = await chat(minji.token);
    const tab = await chat(minji.token);
    const ask = async () => {
      const result = await emitAck<ChatAck<ChatMessage>>(socket, 'message.send', {
        room_id: room.id,
        text: '오늘 어때요',
        mentions: [person.userId],
        ai_targets: [junho.userId, third.userId],
      });
      if (!result.ok) throw new Error('expected accepted message');
      return result.data.id;
    };
    const retry = (requestId: string, ownerId = junho.userId, client = socket, roomId = room.id) =>
      emitAck<ChatAck<true>>(client, 'mention.retry', { roomId, requestId, ownerId });
    const started = Date.now();
    let elapsed = 0;
    const timer = vi
      .spyOn(t.app.get<Clock>(CLOCK), 'now')
      .mockImplementation(() => new Date(started + elapsed));
    const other = await as(minji.token).post('/rooms', { name: '별도 방' }).expect(201);
    const allowed = { ok: true, data: true };
    const denied = { ok: false, error: { code: 'forbidden' } };
    try {
      const question = await ask();
      const limit = await ask();
      const expired = await ask();
      const deleted = await ask();
      elapsed = 29_999;
      expect(await retry(question)).toMatchObject(denied);
      elapsed = 30_000;
      expect(await retry(question, person.userId)).toMatchObject(denied);
      expect(await retry(question, junho.userId, tab)).toMatchObject(denied);
      expect(await retry(question, junho.userId, socket, other.body.id)).toMatchObject(denied);
      const simultaneous = await Promise.all([retry(question), retry(question, third.userId)]);
      expect(simultaneous.filter((r) => r.ok)).toEqual([allowed]);
      expect(await retry(question)).toMatchObject(denied);
      await db.message.delete({ where: { id: deleted } });
      expect(await retry(deleted)).toMatchObject(denied);
      elapsed = 299_999;
      expect(await retry(limit)).toEqual(allowed);
      elapsed = 300_000;
      expect(await retry(expired)).toMatchObject(denied);
      const beforeLeave = await ask();
      await t.app.get(RoomsService).leave(minji.userId, room.id, junho.userId);
      await as(minji.token).post('/rooms/join', { invite_code: room.invite_code }).expect(200);
      elapsed += 30_000;
      expect(await retry(beforeLeave)).toMatchObject(denied);
    } finally {
      timer.mockRestore();
    }
  });

  it('046 hides room permission and connection state from other members, and shows the owner their own', async () => {
    const { minji, junho, room } = await roomWithTwoMembers();
    const prisma = t.app.get(PrismaService);
    const rowSeenBy = async (token: string) =>
      ((await as(token).get(`/rooms/${room.id}`).expect(200)).body as RoomDetail).members.find(
        (m) => m.user_id === junho.userId,
      );
    const where = { userId: junho.userId, roomId: room.id };
    const setProfile = (profile: object) =>
      prisma.agentGrant.update({ where: { userId: junho.userId }, data: { profile } });
    const expire = () =>
      prisma.oAuthToken.updateMany({
        where: { grant: { userId: junho.userId } },
        data: { expiresAt: new Date(0) },
      });

    // Without a saved profile, others see the same row whether or not the room is allowed.
    const before = await rowSeenBy(minji.token);
    expect(before).not.toHaveProperty('ai_profile');
    expect(await rowSeenBy(junho.token)).not.toHaveProperty('ai_profile');
    await bindRoomsForUser(t, junho.userId, [room.id]);
    expect(await rowSeenBy(minji.token)).toEqual(before);
    // The owner sees that their own AI is in this room.
    expect(await rowSeenBy(junho.token)).toMatchObject({ ai_profile: null });

    // With a saved profile, neither removing the permission nor an expired connection shows.
    const profile = { name: '보리', face: 1, color: 3 };
    await setProfile(profile);
    const allowed = await rowSeenBy(minji.token);
    expect(allowed).toMatchObject({ ai_profile: profile });
    await prisma.agentRoomBinding.deleteMany({ where });
    expect(await rowSeenBy(minji.token)).toEqual(allowed);
    await expire();
    expect(await rowSeenBy(minji.token)).toEqual(allowed);
  });
  it('creates, joins, lists and describes rooms', async () => {
    const { minji, junho, room } = await roomWithTwoMembers();
    expect(room.invite_code).toMatch(/^[A-Za-z0-9_-]{12}$/);

    const detail = await as(junho.token).get(`/rooms/${room.id}`).expect(200);
    expect(detail.body.members).toEqual([
      { user_id: minji.userId, display_name: '민지' },
      { user_id: junho.userId, display_name: '준호' },
    ]);

    // Joining twice is a no-op.
    await as(junho.token).post('/rooms/join', { invite_code: room.invite_code }).expect(200);
    const list = await as(junho.token).get('/rooms').expect(200);
    expect(list.body).toEqual([
      {
        id: room.id,
        name: '금요일 저녁',
        member_count: 2,
        preview_members: [{ user_id: minji.userId, display_name: '민지' }],
        last_message: null,
      },
    ]);
  });

  it('delivers messages in real time to the room only', async () => {
    const { minji, junho, room } = await roomWithTwoMembers();
    const outsider = await signInConnected(t, undefined, '수아');
    await as(outsider.token).post('/rooms', { name: '다른 방' }).expect(201);

    const [a, b, c] = await Promise.all([
      chat(minji.token),
      chat(junho.token),
      chat(outsider.token),
    ]);
    const outsiderInbox = collect<ChatMessage>(c, 'message.new');
    const received = nextEvent<ChatMessage>(b, 'message.new');

    const ack = await send(a, room.id, '  7시 어때? ', 'tmp-1');
    expect(ack).toMatchObject({ ok: true, data: { text: '7시 어때?', client_id: 'tmp-1' } });
    if (!ack.ok) throw new Error('send failed');

    const message = await received;
    expect(message).toEqual(ack.data);
    expect(message).toMatchObject({
      room_id: room.id,
      user_id: minji.userId,
      author_kind: 'human',
      kind: 'chat',
      mentions: [],
    });

    // The reply goes the other way too.
    const reply = nextEvent<ChatMessage>(a, 'message.new');
    await send(b, room.id, '좋아');
    expect((await reply).user_id).toBe(junho.userId);

    await pause(100);
    expect(outsiderInbox).toEqual([]);
  });

  it('keeps only mentions of room members', async () => {
    const { minji, junho, room } = await roomWithTwoMembers();
    const outsider = await signInConnected(t, undefined, '수아');
    const a = await chat(minji.token);
    const ack = await emitAck<ChatAck<ChatMessage>>(a, 'message.send', {
      room_id: room.id,
      text: '준호야',
      mentions: [junho.userId, outsider.userId, junho.userId],
    });
    expect(ack).toMatchObject({ ok: true, data: { mentions: [junho.userId] } });
  });

  it('starts delivering to a connected socket as soon as its user joins', async () => {
    const minji = await signInConnected(t, undefined, '민지');
    const junho = await signInConnected(t, undefined, '준호');
    const room: RoomDetail = (await as(minji.token).post('/rooms', { name: '방' })).body;
    const [a, b] = await Promise.all([chat(minji.token), chat(junho.token)]);

    await as(junho.token).post('/rooms/join', { invite_code: room.invite_code }).expect(200);
    const received = nextEvent<ChatMessage>(b, 'message.new');
    await send(a, room.id, '왔어?');
    expect((await received).text).toBe('왔어?');
  });

  it('keeps non-members out over HTTP and the socket', async () => {
    const { room } = await roomWithTwoMembers();
    const outsider = await signInConnected(t, undefined, '수아');
    const o = as(outsider.token);

    await o.get(`/rooms/${room.id}`).expect(403);
    await o.get(`/rooms/${room.id}/messages`).expect(403);
    await o.post(`/rooms/${room.id}/leave`).expect(403);
    await o.get('/rooms/does-not-exist').expect(403);

    const socket = await chat(outsider.token);
    expect(await send(socket, room.id, 'hi')).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    expect(await emitAck(socket, 'message.history', { room_id: room.id })).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
  });

  it('does not restore a stale subscription when another device leaves before ready', async () => {
    const { minji, junho, room } = await roomWithTwoMembers();
    const otherDevice = await signInConnected(t, junho.email);
    const sender = await chat(minji.token);
    const rooms = t.app.get(RoomsService);
    const read = rooms.roomIdsForUser.bind(rooms);
    let captured!: () => void;
    let resume!: () => void;
    const snapshot = new Promise<void>((resolve) => {
      captured = resolve;
    });
    const delayed = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const spy = vi.spyOn(rooms, 'roomIdsForUser').mockImplementationOnce(async (userId) => {
      const ids = await read(userId);
      captured();
      await delayed;
      return ids;
    });
    const connecting = chat(junho.token);
    try {
      await snapshot;
      await as(otherDevice.token).post(`/rooms/${room.id}/leave`).expect(204);
    } finally {
      resume();
      spy.mockRestore();
    }
    const device = await connecting;
    const inbox = collect<ChatMessage>(device, 'message.new');
    expect(await send(sender, room.id, 'after leave')).toMatchObject({ ok: true });
    // The ack follows all earlier events on this connection.
    expect(await send(device, room.id, 'forbidden')).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    expect(inbox).toEqual([]);
  });

  it('tells members already in the room when someone joins or leaves, with ids only (N11)', async () => {
    const minji = await signInConnected(t, undefined, '민지');
    const created = await as(minji.token).post('/rooms', { name: '인원 시험' }).expect(201);
    const room: RoomDetail = created.body;
    const socket = await chat(minji.token);
    const changes = collect<Record<string, unknown>>(socket, 'room.members.changed');
    const junho = await signInConnected(t, undefined, '준호');
    await as(junho.token).post('/rooms/join', { invite_code: room.invite_code }).expect(200);
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    await as(junho.token).post(`/rooms/${room.id}/leave`).expect(204);
    await vi.waitFor(() => expect(changes).toHaveLength(2));
    // Deleting an account leaves every room too.
    const seoyeon = await signInConnected(t, undefined, '서연');
    await as(seoyeon.token).post('/rooms/join', { invite_code: room.invite_code }).expect(200);
    await vi.waitFor(() => expect(changes).toHaveLength(3));
    await http().delete('/auth/me').set('Authorization', `Bearer ${seoyeon.token}`).expect(204);
    await vi.waitFor(() => expect(changes).toHaveLength(4));
    for (const change of changes) expect(change).toEqual({ room_id: room.id });
  });
  it('stops delivery and posting after leaving', async () => {
    const { minji, junho, room } = await roomWithTwoMembers();
    const [a, b] = await Promise.all([chat(minji.token), chat(junho.token)]);
    const inbox = collect<ChatMessage>(b, 'message.new');

    await as(junho.token).post(`/rooms/${room.id}/leave`).expect(204);
    await send(a, room.id, '어디 갔어');
    await pause(100);
    expect(inbox).toEqual([]);
    expect(await send(b, room.id, '나 왔어')).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });

    const list = await as(junho.token).get('/rooms').expect(200);
    expect(list.body).toEqual([]);
    // Reading is blocked too, over HTTP and the socket (spec 009 US3.2).
    await as(junho.token).get(`/rooms/${room.id}`).expect(403);
    await as(junho.token).get(`/rooms/${room.id}/messages`).expect(403);
    expect(
      await emitAck<ChatAck<MessageHistoryPage>>(b, 'message.history', { room_id: room.id }),
    ).toMatchObject({ ok: false, error: { code: 'forbidden' } });
  });

  it('lets a reconnected member page back over more than one page without gaps (spec 009 US2.3)', async () => {
    const { minji, junho, room } = await roomWithTwoMembers();
    const a = await chat(minji.token);
    let b = await chat(junho.token);
    const first = await send(a, room.id, '끊기기 전');
    if (!first.ok) throw new Error('send failed');
    const anchor = first.data.id;
    b.close();

    const sent: string[] = [];
    for (let i = 1; i <= 51; i++) {
      const ack = await send(a, room.id, `놓친 글 ${i}`);
      if (!ack.ok) throw new Error('send failed');
      sent.push(ack.data.id);
    }

    b = await chat(junho.token);
    // Like the web client: newest page first, then `before` = first id until the anchor shows up.
    const pages: ChatMessage[][] = [];
    let before: string | undefined;
    for (;;) {
      const query = before ? `?limit=50&before=${before}` : '?limit=50';
      const page: MessageHistoryPage = (
        await as(junho.token).get(`/rooms/${room.id}/messages${query}`).expect(200)
      ).body;
      pages.unshift(page.messages);
      if (page.messages.some((m) => m.id === anchor) || !page.has_more) break;
      before = page.messages[0]?.id;
    }
    expect(pages).toHaveLength(2);
    const ids = pages.flat().map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.slice(ids.indexOf(anchor) + 1)).toEqual(sent);

    // Live delivery resumes on the new connection with the same stored id.
    const live = nextEvent<ChatMessage>(b, 'message.new');
    const after = await send(a, room.id, '다시 연결 후');
    if (!after.ok) throw new Error('send failed');
    expect((await live).id).toBe(after.data.id);
  });

  it('validates input', async () => {
    const { minji, room } = await roomWithTwoMembers();
    await as(minji.token).post('/rooms', { name: '' }).expect(400);
    await as(minji.token).post('/rooms/join', { invite_code: 'nope' }).expect(404);
    await as(minji.token).get(`/rooms/${room.id}/messages?limit=1000`).expect(400);

    const socket = await chat(minji.token);
    expect(await send(socket, room.id, '   ')).toMatchObject({
      ok: false,
      error: { code: 'invalid_input' },
    });
  });

  it('pages history and keeps it across a server restart', async () => {
    const { minji, junho, room } = await roomWithTwoMembers();
    const a = await chat(minji.token);
    for (let i = 1; i <= 5; i++) await send(a, room.id, `메시지 ${i}`);
    a.close();

    // A fresh app instance reads what the old one stored.
    await t.app.close();
    t = await createTestApp();

    const b = await chat(junho.token);
    const page1 = await emitAck<ChatAck<MessageHistoryPage>>(b, 'message.history', {
      room_id: room.id,
      limit: 3,
    });
    if (!page1.ok) throw new Error('history failed');
    expect(page1.data.messages.map((m) => m.text)).toEqual(['메시지 3', '메시지 4', '메시지 5']);
    expect(page1.data.has_more).toBe(true);

    const before = page1.data.messages[0]?.id;
    const page2 = await as(junho.token)
      .get(`/rooms/${room.id}/messages?limit=3&before=${before}`)
      .expect(200);
    expect(page2.body.messages.map((m: ChatMessage) => m.text)).toEqual(['메시지 1', '메시지 2']);
    expect(page2.body.has_more).toBe(false);

    const list = await as(junho.token).get('/rooms').expect(200);
    expect(list.body[0].last_message.text).toBe('메시지 5');
  });
});

describe.skipIf(!hasDatabase)('chat failure logs (e2e, database)', () => {
  let t: TestApp;
  let lines: string[];
  const sockets: Socket[] = [];
  const http = () => request(t.app.getHttpServer());
  // Synthetic values that a database or driver error could carry.
  const body = 'SYNTH-BODY-7731';
  const secretsIn = (logs: string, values: string[]) => values.filter((v) => logs.includes(v));
  const prismaLike = (message: string) =>
    Object.assign(new Error(message), {
      name: 'PrismaClientKnownRequestError',
      code: 'P2002',
      meta: { modelName: 'Room', driverAdapterError: { cause: { detail: message } } },
    });

  beforeAll(async () => {
    t = await createTestApp();
  });

  beforeEach(() => {
    lines = [];
    const record = (...args: unknown[]) => {
      lines.push(
        args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : String(a))).join(' '),
      );
    };
    for (const level of ['log', 'error', 'warn', 'fatal'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation(record);
      vi.spyOn(Logger, level).mockImplementation(record);
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const s of sockets.splice(0)) s.close();
  });

  afterAll(async () => {
    await t.app.close();
  });

  const entries = () => lines.map((line) => JSON.parse(line.slice(line.indexOf('{'))));

  it('logs only allowlisted fields for unexpected HTTP failures and keeps the 500 body', async () => {
    const { token } = await signInConnected(t);
    const invite = 'SYNTHINVITE42';
    vi.spyOn(RoomsService.prototype, 'join').mockRejectedValueOnce(
      prismaLike(`Key (invite_code)=(${invite}) already exists; ${body}; token ${token}`),
    );
    const res = await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${token}`)
      .send({ invite_code: invite })
      .expect(500);
    expect(res.body).toEqual({ statusCode: 500, message: 'Internal server error' });

    expect(entries()).toEqual([
      {
        event: 'chat.http_failed',
        route: 'POST /rooms/join',
        error: 'PrismaClientKnownRequestError',
        prisma_code: 'P2002',
      },
    ]);
    expect(secretsIn(lines.join('\n'), [invite, body, token, 'invite_code', ' at '])).toEqual([]);
  });

  it('leaves HTTP errors and their responses unchanged', async () => {
    const owner = await signInConnected(t);
    const stranger = await signInConnected(t);
    const created = await http()
      .post('/rooms')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: '합성 방' })
      .expect(201);
    const res = await http()
      .get(`/rooms/${created.body.id}`)
      .set('Authorization', `Bearer ${stranger.token}`)
      .expect(403);
    expect(res.body).toEqual({
      message: 'Not a member of this room',
      error: 'Forbidden',
      statusCode: 403,
    });
    await http().get('/rooms').expect(401);
    expect(lines).toEqual([]);
  });

  it('logs the route pattern, never the raw path, query or a crafted error', async () => {
    const { token } = await signInConnected(t);
    const roomId = 'SYNTH-ROOMID-5521';
    // A thrown value whose fields look like the allowlisted ones but carry user data.
    const crafted = Object.assign(new Error(`history failed for ${roomId}: ${body}`), {
      name: `PrismaClientKnownRequestError ${body}`,
      code: `P2002 ${body}`,
      route: `GET /rooms/${roomId}`,
      event: body,
    });
    vi.spyOn(RoomsService.prototype, 'assertMember').mockRejectedValueOnce(crafted);
    const res = await http()
      .get(`/rooms/${roomId}/messages?before=${body}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(500);
    expect(res.body).toEqual({ statusCode: 500, message: 'Internal server error' });
    expect(entries()).toEqual([
      { event: 'chat.http_failed', route: 'GET /rooms/:roomId/messages', error: 'unknown' },
    ]);
    expect(secretsIn(lines.join('\n'), [roomId, body, token])).toEqual([]);
  });

  it('logs only allowlisted fields when a socket event fails', async () => {
    const { token } = await signInConnected(t);
    const created = await http()
      .post('/rooms')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: '합성 방' })
      .expect(201);
    const socket = await connectChat(t.url, token);
    sockets.push(socket);
    vi.spyOn(MessagesService.prototype, 'post').mockRejectedValueOnce(
      Object.assign(prismaLike(`insert failed: ${body}`), { name: `Leak ${body}` }),
    );
    const ack = await emitAck<ChatAck<ChatMessage>>(socket, 'message.send', {
      room_id: created.body.id,
      text: body,
    });
    expect(ack).toEqual({
      ok: false,
      error: { code: 'internal', message: 'Something went wrong' },
    });
    expect(entries()).toEqual([
      { event: 'chat.event_failed', error: 'unknown', prisma_code: 'P2002' },
    ]);
    expect(secretsIn(lines.join('\n'), [body, token])).toEqual([]);
  });

  it('logs only allowlisted fields when joining rooms on connect fails', async () => {
    const { token } = await signInConnected(t);
    vi.spyOn(RealtimeService.prototype, 'subscribe').mockRejectedValueOnce(
      prismaLike(`subscribe failed: ${body}`),
    );
    const socket = connectChat(t.url, token).catch(() => null);
    await pause(500);
    void socket.then((s) => s?.close());
    expect(entries()).toEqual([
      {
        event: 'chat.connect_failed',
        error: 'PrismaClientKnownRequestError',
        prisma_code: 'P2002',
      },
    ]);
    expect(secretsIn(lines.join('\n'), [body, token])).toEqual([]);
  });
});
