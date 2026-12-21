import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import request from 'supertest';
import { AiGuardService } from '../src/ai-guard/ai-guard.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  connectAgent,
  connectAgentWithAccess,
  createTestApp,
  FakeClock,
  FakeGuardProvider,
  hasDatabase,
  signIn,
  signInConnected,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

const ORIGIN = 'http://localhost:5173';
const PLACEHOLDER = '[비공개]';

describe.skipIf(!hasDatabase)('040 memory boundary for connected agents (e2e, database)', () => {
  let t: TestApp;
  const clock = new FakeClock();
  const guard = new FakeGuardProvider();
  const clients: Client[] = [];
  const http = () => request(t.app.getHttpServer());
  const prisma = () => t.app.get(PrismaService);

  beforeAll(async () => {
    t = await createTestApp(undefined, { clock, guardProvider: guard });
    process.env.AGENT_EVENTS_MAX_WAIT_MS = '50';
  });
  afterAll(async () => {
    delete process.env.AGENT_EVENTS_MAX_WAIT_MS;
    for (const client of clients) await client.close();
    await t.app.close();
  });
  beforeEach(() => {
    clock.advance(61_000);
    guard.reset();
  });

  async function session(token: string) {
    const me = await http().get('/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
    const csrf = me.body.csrf_token as string;
    return {
      token,
      csrf,
      get: (path: string) => http().get(path).set('Authorization', `Bearer ${token}`),
      post: (path: string, body?: object) =>
        http()
          .post(path)
          .set('Authorization', `Bearer ${token}`)
          .set('Origin', ORIGIN)
          .set('X-CSRF-Token', csrf)
          .send(body),
      put: (path: string, body?: object) =>
        http()
          .put(path)
          .set('Authorization', `Bearer ${token}`)
          .set('Origin', ORIGIN)
          .set('X-CSRF-Token', csrf)
          .send(body),
      delete: (path: string) =>
        http()
          .delete(path)
          .set('Authorization', `Bearer ${token}`)
          .set('Origin', ORIGIN)
          .set('X-CSRF-Token', csrf),
    };
  }

  async function owner(name = '민지') {
    const user = await signInConnected(t, uniqueEmail('memb'), name);
    const s = await session(user.token);
    const room = async (roomName: string) =>
      http()
        .post('/rooms')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ name: roomName })
        .expect(201);
    return { ...s, userId: user.userId, room };
  }

  const tokenOf = (link: string) => new URL(link).searchParams.get('token') as string;

  async function sdkClient(token: string, host = 'localhost'): Promise<Client> {
    const client = new Client({ name: 'memory-boundary-e2e', version: '0.0.0' });
    const url = new URL(`${t.url}/mcp`);
    if (host === '127.0.0.1') url.hostname = host;
    await client.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    clients.push(client);
    return client;
  }

  async function pathAConnect(s: Awaited<ReturnType<typeof owner>>, roomId: string) {
    const issued = await s.post('/pair/links', { room_id: roomId }).expect(201);
    const token = tokenOf(issued.body.link);
    const exchanged = await http()
      .post('/join/exchange')
      .send({ token, provider: 'dots' })
      .expect(200);
    await s
      .post(`/pair/links/${issued.body.request_id}/decision`, {
        approve: true,
        user_code: exchanged.body.user_code,
      })
      .expect(200);
    const claimed = await http()
      .post('/join/claim')
      .send({ claim_key: exchanged.body.claim_key })
      .expect(200);
    return { issued: issued.body, claimed: claimed.body, token };
  }

  async function addMemory(s: Awaited<ReturnType<typeof owner>>, content: string) {
    await http()
      .post('/memory/items')
      .set('Authorization', `Bearer ${s.token}`)
      .send({
        category: 'food',
        content,
        public_field: 'none',
        field_level: 'none',
        source: 'manual',
      })
      .expect(201);
  }

  async function addRequest(roomId: string, requesterId: string, title: string) {
    return prisma().schedulingRequest.create({
      data: {
        roomId,
        requesterId,
        title,
        dateFrom: '2026-12-20',
        dateTo: '2026-12-21',
        durationMinutes: 60,
        timeZone: 'Asia/Seoul',
        status: 'voting',
      },
    });
  }

  it('hides private memories and pending candidates from agent room/request lists and external guard calls, keeping normal values', async () => {
    const s = await owner();
    const secretMemory = '합성 비공개 기억 7f3a';
    const secretCandidate = '나 요즘 두유 끊었어';
    const privateRoom = await s.room(`비밀 ${secretMemory}`);
    const candidateRoom = await s.room(`대기 ${secretCandidate}`);
    const normalRoom = await s.room('정상 방');
    await addMemory(s, secretMemory);
    await s
      .post(`/rooms/${privateRoom.body.id}/privacy`, { scope: 'full_room', consent: true })
      .expect(200);
    await s
      .post(`/rooms/${normalRoom.body.id}/privacy`, { scope: 'full_room', consent: true })
      .expect(200);
    const speaker = t.app.get(MessagesService);
    await speaker.post({
      roomId: privateRoom.body.id,
      userId: s.userId,
      authorKind: 'human',
      text: secretCandidate,
    });
    await speaker.post({
      roomId: normalRoom.body.id,
      userId: s.userId,
      authorKind: 'human',
      text: `공개 문장 ${secretMemory} 포함`,
    });
    await speaker.post({
      roomId: normalRoom.body.id,
      userId: s.userId,
      authorKind: 'human',
      text: '정상 공개 문장',
    });
    expect(await prisma().memoryCandidate.count({ where: { roomId: privateRoom.body.id } })).toBe(
      1,
    );
    await addRequest(privateRoom.body.id, s.userId, `약속 ${secretMemory}`);
    await addRequest(privateRoom.body.id, s.userId, `약속 ${secretCandidate}`);
    await addRequest(normalRoom.body.id, s.userId, '정상 약속');

    const agent = await connectAgentWithAccess(t, s.token);
    const rest = {
      get: (path: string) => http().get(path).set('Authorization', `Bearer ${agent.access}`),
      put: (path: string, body: object) =>
        http().put(path).set('Authorization', `Bearer ${agent.access}`).send(body),
    };

    const rooms = await rest.get('/agent/rooms').expect(200);
    expect(JSON.stringify(rooms.body)).not.toContain(secretMemory);
    expect(JSON.stringify(rooms.body)).not.toContain(secretCandidate);
    expect(rooms.body.rooms).toEqual(
      expect.arrayContaining([
        { room_id: privateRoom.body.id, name: PLACEHOLDER },
        { room_id: candidateRoom.body.id, name: PLACEHOLDER },
        { room_id: normalRoom.body.id, name: '정상 방' },
      ]),
    );

    const requests = await rest.get('/agent/requests').expect(200);
    const requestText = JSON.stringify(requests.body);
    expect(requestText).not.toContain(secretMemory);
    expect(requestText).not.toContain(secretCandidate);
    expect(requests.body.requests.map((r: { title: string }) => r.title)).toEqual(
      expect.arrayContaining([PLACEHOLDER, '정상 약속']),
    );

    const read = await rest.get(`/agent/rooms/${normalRoom.body.id}/messages`).expect(200);
    const readText = JSON.stringify(read.body);
    expect(readText).not.toContain(secretMemory);
    expect(readText).not.toContain(secretCandidate);
    expect(readText).toContain('정상 공개 문장');
    // Reading a room whose name repeats hidden memory is blocked before any data is returned.
    const blockedRead = await rest.get(`/agent/rooms/${privateRoom.body.id}/messages`).expect(403);
    expect(JSON.stringify(blockedRead.body)).not.toContain(secretMemory);

    const mcp = await sdkClient(agent.access);
    const mcpRooms = await mcp.callTool({ name: 'rooms.list', arguments: {} });
    expect(JSON.stringify(mcpRooms)).not.toContain(secretMemory);
    expect(JSON.stringify(mcpRooms)).not.toContain(secretCandidate);
    expect(mcpRooms.structuredContent).toMatchObject({
      rooms: expect.arrayContaining([
        { room_id: privateRoom.body.id, name: PLACEHOLDER },
        { room_id: candidateRoom.body.id, name: PLACEHOLDER },
        { room_id: normalRoom.body.id, name: '정상 방' },
      ]),
    });
    const mcpRequests = await mcp.callTool({ name: 'request.list', arguments: {} });
    expect(JSON.stringify(mcpRequests)).not.toContain(secretMemory);
    expect(JSON.stringify(mcpRequests)).not.toContain(secretCandidate);
    expect(
      (mcpRequests.structuredContent as { requests: { title: string }[] }).requests.map(
        (r) => r.title,
      ),
    ).toEqual(expect.arrayContaining([PLACEHOLDER, '정상 약속']));

    // The owner card path skips local hidden-value blocking for owner input, but external
    // provider fields still replace the hidden room name before any classifier call.
    guard.reset();
    const until = new Date(clock.now().getTime() + 3 * 86_400_000).toISOString();
    await rest
      .put(`/agent/rooms/${privateRoom.body.id}/card`, {
        card: {
          room_id: privateRoom.body.id,
          valid_until: until,
          availability: [
            {
              start: '2026-12-26T18:00+09:00',
              end: '2026-12-26T23:00+09:00',
              status: 'free',
            },
          ],
        },
      })
      .expect(200);
    const providerInput = JSON.stringify({
      moderation: guard.moderationCalls,
      guardrail: guard.guardrailCalls,
    });
    expect(guard.moderationCalls.length + guard.guardrailCalls.length).toBeGreaterThan(0);
    expect(providerInput).not.toContain(secretMemory);
    expect(providerInput).not.toContain(secretCandidate);
    expect(providerInput).toContain(PLACEHOLDER);
  });

  it('masks one-character, other-member and pending-candidate memories before external guard providers', async () => {
    const s = await owner('가나');
    const other = await signInConnected(t, uniqueEmail('memb-other'), '다라');
    const room = await s.room('☕ 모임');
    const detail = await s.get(`/rooms/${room.body.id}`).expect(200);
    await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${other.token}`)
      .send({ invite_code: detail.body.invite_code })
      .expect(200);
    await addMemory(s, '봄');
    await addMemory(s, '☕');
    const otherMemory = '합성 다른 구성원 기억 4d9a';
    await http()
      .post('/memory/items')
      .set('Authorization', `Bearer ${other.token}`)
      .send({
        category: 'food',
        content: otherMemory,
        public_field: 'none',
        field_level: 'none',
        source: 'manual',
      })
      .expect(201);
    await s
      .post(`/rooms/${room.body.id}/privacy`, { scope: 'full_room', consent: true })
      .expect(200);
    const candidateText = '나 요즘 팥빙수 끊었어';
    await t.app.get(MessagesService).post({
      roomId: room.body.id,
      userId: s.userId,
      authorKind: 'human',
      text: candidateText,
    });
    expect(await prisma().memoryCandidate.count({ where: { roomId: room.body.id } })).toBe(1);

    const agent = await connectAgentWithAccess(t, s.token);
    guard.reset();
    const until = new Date(clock.now().getTime() + 3 * 86_400_000).toISOString();
    await http()
      .put(`/agent/rooms/${room.body.id}/card`)
      .set('Authorization', `Bearer ${agent.access}`)
      .send({
        card: {
          room_id: room.body.id,
          valid_until: until,
          availability: [
            {
              start: '2026-12-26T18:00+09:00',
              end: '2026-12-26T23:00+09:00',
              status: 'free',
            },
          ],
        },
      })
      .expect(200);
    const cardProvider = JSON.stringify({
      moderation: guard.moderationCalls,
      guardrail: guard.guardrailCalls,
    });
    expect(cardProvider).not.toContain('봄');
    expect(cardProvider).not.toContain('☕');
    expect(cardProvider).not.toContain(otherMemory);
    expect(cardProvider).not.toContain(candidateText);
    expect(cardProvider).toContain(PLACEHOLDER);

    guard.reset();
    const verdict = await t.app.get(AiGuardService).checkInput({
      path: 'card_update',
      roomId: room.body.id,
      skipHiddenValueBlock: true,
      fields: [
        { source: 'room_name', text: '☕ 모임' },
        { source: 'one_char_room_name', text: '봄 모임' },
        { source: 'other_member', text: `메모 ${otherMemory}` },
        { source: 'candidate', text: candidateText },
        { source: 'normal', text: '정상 방 이름' },
      ],
      providerFields: [
        { source: 'room_name', text: '☕ 모임' },
        { source: 'one_char_room_name', text: '봄 모임' },
        { source: 'other_member', text: `메모 ${otherMemory}` },
        { source: 'candidate', text: candidateText },
        { source: 'normal', text: '정상 방 이름' },
      ],
    });
    expect(verdict.verdict).toBe('allow');
    const directProvider = JSON.stringify({
      moderation: guard.moderationCalls,
      guardrail: guard.guardrailCalls,
    });
    expect(directProvider).not.toContain('봄');
    expect(directProvider).not.toContain('☕');
    expect(directProvider).not.toContain(otherMemory);
    expect(directProvider).not.toContain(candidateText);
    expect(directProvider).toContain(PLACEHOLDER);
    expect(directProvider).toContain('정상 방 이름');
  });

  it('hides hidden memory text from the read-only summary room name', async () => {
    const s = await owner();
    const secretMemory = '합성 요약 비공개 기억 c81d';
    const secretCandidate = '나 요즘 보리차 끊었어';
    const room = await s.room(`가족 ${secretMemory}`);
    await addMemory(s, secretMemory);
    await s
      .post(`/rooms/${room.body.id}/privacy`, { scope: 'full_room', consent: true })
      .expect(200);
    await t.app.get(MessagesService).post({
      roomId: room.body.id,
      userId: s.userId,
      authorKind: 'human',
      text: secretCandidate,
    });
    await t.app.get(MessagesService).post({
      roomId: room.body.id,
      userId: s.userId,
      authorKind: 'human',
      text: '공개 요약 문장',
    });
    expect(await prisma().memoryCandidate.count({ where: { roomId: room.body.id } })).toBe(1);

    const issued = await s.post('/pair/links', { room_id: room.body.id }).expect(201);
    const current = await s.get('/pair/links/current').expect(200);
    const approved = await s
      .post(`/pair/links/${issued.body.request_id}/read-only`, {
        approve: true,
        user_code: current.body.user_code,
        include: ['messages'],
      })
      .expect(200);
    const pass = new URL(approved.body.summary_link).searchParams.get('pass') as string;
    const summary = await http().get(`/join/summary?pass=${pass}`).expect(200);
    const bodyText = JSON.stringify(summary.body);
    expect(bodyText).not.toContain(secretMemory);
    expect(bodyText).not.toContain(secretCandidate);
    expect(summary.body.room).toEqual({ id: room.body.id, name: PLACEHOLDER });
    expect(summary.body.summary.messages.map((m: { text: string }) => m.text)).toEqual([
      '공개 요약 문장',
    ]);

    // A normal room keeps its real name.
    const normal = await s.room('정상 가족방');
    const second = await s.post('/pair/links', { room_id: normal.body.id }).expect(201);
    const current2 = await s.get('/pair/links/current').expect(200);
    const approved2 = await s
      .post(`/pair/links/${second.body.request_id}/read-only`, {
        approve: true,
        user_code: current2.body.user_code,
        include: ['plan'],
      })
      .expect(200);
    const pass2 = new URL(approved2.body.summary_link).searchParams.get('pass') as string;
    const normalSummary = await http().get(`/join/summary?pass=${pass2}`).expect(200);
    expect(normalSummary.body.room).toEqual({ id: normal.body.id, name: '정상 가족방' });
  });

  it('enforces Path A room binding, scope narrowing, memory protection, output blocking and disconnect', async () => {
    const s = await owner();
    const secretMemory = '합성 연결 비공개 기억 2b4e';
    const secretCandidate = '나 요즘 우유 끊었어';
    const boundRoom = await s.room('연결 정상 방');
    const otherRoom = await s.room('다른 방');
    await addMemory(s, secretMemory);
    await s
      .post(`/rooms/${boundRoom.body.id}/privacy`, { scope: 'full_room', consent: true })
      .expect(200);
    const speaker = t.app.get(MessagesService);
    await speaker.post({
      roomId: boundRoom.body.id,
      userId: s.userId,
      authorKind: 'human',
      text: secretCandidate,
    });
    await speaker.post({
      roomId: boundRoom.body.id,
      userId: s.userId,
      authorKind: 'human',
      text: '연결 공개 대화',
    });
    await addRequest(boundRoom.body.id, s.userId, `연결 약속 ${secretMemory}`);
    await addRequest(boundRoom.body.id, s.userId, '연결 정상 약속');

    const connected = await pathAConnect(s, boundRoom.body.id);
    const access = connected.claimed.access_token as string;
    const agent = {
      get: (path: string) => http().get(path).set('Authorization', `Bearer ${access}`),
      post: (path: string, body: object) =>
        http().post(path).set('Authorization', `Bearer ${access}`).send(body),
    };

    // Room binding: only the bound room is visible; out-of-scope looks missing.
    const rooms = await agent.get('/agent/rooms').expect(200);
    expect(rooms.body.rooms).toEqual([{ room_id: boundRoom.body.id, name: '연결 정상 방' }]);
    await agent.get(`/agent/rooms/${otherRoom.body.id}/messages`).expect(404);
    await agent.get(`/agent/rooms/${boundRoom.body.id}/messages`).expect(200);
    const who = await agent.get('/agent/whoami').expect(200);
    expect(who.body).toMatchObject({
      room_id: boundRoom.body.id,
      tier: 'full',
      provider: 'dots',
    });

    // Requests hide hidden memory text and keep ordinary titles.
    const requests = await agent.get('/agent/requests').expect(200);
    expect(JSON.stringify(requests.body)).not.toContain(secretMemory);
    expect(requests.body.requests.map((r: { title: string }) => r.title)).toEqual(
      expect.arrayContaining([PLACEHOLDER, '연결 정상 약속']),
    );

    // Message and MCP reads drop private memories and pending candidates.
    const mcp = await sdkClient(access, '127.0.0.1');
    const mcpRooms = await mcp.callTool({ name: 'rooms.list', arguments: {} });
    expect(mcpRooms.structuredContent).toEqual({
      rooms: [{ room_id: boundRoom.body.id, name: '연결 정상 방' }],
    });
    const mcpRequests = await mcp.callTool({ name: 'request.list', arguments: {} });
    expect(JSON.stringify(mcpRequests)).not.toContain(secretMemory);
    expect(
      (mcpRequests.structuredContent as { requests: { title: string }[] }).requests.map(
        (r) => r.title,
      ),
    ).toEqual(expect.arrayContaining([PLACEHOLDER, '연결 정상 약속']));
    const messages = await agent.get(`/agent/rooms/${boundRoom.body.id}/messages`).expect(200);
    expect(JSON.stringify(messages.body)).not.toContain(secretMemory);
    expect(JSON.stringify(messages.body)).not.toContain(secretCandidate);
    expect(JSON.stringify(messages.body)).toContain('연결 공개 대화');

    // Narrowing the owner's room scope removes chat from the linked agent immediately.
    const narrow = await agent.get(`/agent/rooms/${boundRoom.body.id}/messages`).expect(200);
    expect(JSON.stringify(narrow.body)).toContain('연결 공개 대화');
    await s.post(`/rooms/${boundRoom.body.id}/privacy`, { scope: 'schedule_signals' }).expect(200);
    const narrowed = await agent.get(`/agent/rooms/${boundRoom.body.id}/messages`).expect(200);
    expect(JSON.stringify(narrowed.body)).not.toContain('연결 공개 대화');
    await s
      .post(`/rooms/${boundRoom.body.id}/privacy`, { scope: 'full_room', consent: true })
      .expect(200);

    // Output/input guard blocks private memory from leaving through the linked agent.
    const blockedPost = await agent
      .post(`/agent/rooms/${boundRoom.body.id}/messages`, {
        text: `기억은 ${secretMemory} 이야`,
      })
      .expect(201);
    expect(blockedPost.body).toMatchObject({ status: 'denied', rule: 'blocked' });
    const rowsAfter = await prisma().message.findMany({
      where: { roomId: boundRoom.body.id },
    });
    expect(JSON.stringify(rowsAfter)).not.toContain(secretMemory);
    expect(rowsAfter.some((m) => m.authorKind === 'agent')).toBe(false);

    // Output check alone also blocks a generated agent answer with hidden memory.
    const outputBlocked = await speaker.post({
      roomId: boundRoom.body.id,
      userId: s.userId,
      authorKind: 'agent',
      text: `생성된 답 ${secretMemory}`,
      guard: { path: 'mcp_room_post', inputChecked: true },
    });
    expect(outputBlocked).toEqual({ status: 'denied', reason: 'guard_blocked' });
    expect(
      await prisma().message.count({ where: { roomId: boundRoom.body.id, authorKind: 'agent' } }),
    ).toBe(0);
    expect(
      await prisma().message.count({
        where: { roomId: boundRoom.body.id, text: { contains: secretMemory } },
      }),
    ).toBe(0);

    // Disconnecting the connection revokes the linked credentials at once.
    const connections = await s.get('/agent-connections').expect(200);
    const grantId = connections.body.find(
      (connection: { transport?: string }) => connection.transport === 'connection_link',
    )?.id;
    expect(typeof grantId).toBe('string');
    await s.delete(`/agent-connections/${grantId}`).expect(204);
    await agent.get('/agent/whoami').expect(401);
    await agent.get(`/agent/rooms/${boundRoom.body.id}/messages`).expect(401);
  });
});
