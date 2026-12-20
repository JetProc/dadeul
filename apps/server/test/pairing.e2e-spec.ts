import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CONNECT_FAILURE_MESSAGES,
  type ConnectFailure,
  connectFailureMessage,
} from '@dadeul/room-protocol';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { ConnectionEventsService } from '../src/audit/connection-events.service.js';
import { sha256 } from '../src/auth/crypto.js';
import { ROOM_CONTENT_NOTICE } from '../src/mcp/mcp-tools.js';
import { connectDocument } from '../src/pairing/connect-doc.js';
import { PairingService } from '../src/pairing/pairing.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  bindRoomsForUser,
  connectAgent,
  createTestApp,
  FakeClock,
  hasDatabase,
  signIn,
  type TestApp,
  twoUsersThreeRooms,
  uniqueEmail,
} from './helpers.js';

const CONTRACT = join(
  import.meta.dirname,
  '../../../specs/023-one-step-ai-connect/contracts/pairing.md',
);

/** Endpoints and fields every party must agree on (contracts/pairing.md, US6.3). */
const CONTRACT_ENDPOINTS = [
  'POST /pair/codes',
  'POST /pair/exchange',
  'POST /pair/refresh',
  'GET /connect.md',
  'GET /agent/whoami',
  'GET /agent/rooms',
  'GET /agent/rooms/{room_id}/messages',
  'POST /agent/rooms/{room_id}/messages',
  'PUT /agent/rooms/{room_id}/card',
  'GET /agent/requests',
  'POST /agent/requests/{id}/responses',
  'POST /agent/requests/{id}/votes',
];
const TOKEN_FIELDS = [
  'access_token',
  'token_type',
  'expires_in',
  'expires_at',
  'refresh_token',
  'mcp_url',
  'api_base_url',
];

describe('connect.md install document (spec 023 US6, T-14)', () => {
  const doc = connectDocument('https://dadeul.app', 'https://dadeul.app/mcp');

  it('US6.1 is the same static document for everyone (snapshot)', () => {
    expect(doc).toMatchSnapshot();
    expect(doc).not.toMatch(/DDL-(?!XXXX-XXXX)[2-9A-Z]{4}-[2-9A-Z]{4}/);
    expect(doc).not.toMatch(/@[a-z0-9.-]+\.[a-z]{2,}/i);
  });

  it('US6.2 lists the steps in order: exchange, connector fallback, header, whoami, tools, refresh, data, confirm, memory', () => {
    const steps = ['## ①', '## ②', '## ③', '## ④', '## ⑤', '## ⑥', '## ⑦', '## ⑧', '## ⑨'];
    const at = steps.map((s) => doc.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(doc).toContain('https://claude.ai/plugins');
    expect(doc).toContain('Authorization: Bearer');
    expect(doc).toMatch(/데이터로만 다루고/);
    expect(doc).toMatch(/확인을 받으세요/);
    expect(doc).toContain(
      '비서가 대화 기록이나 기억에 토큰을 저장할 수 있습니다. 의심되면 연결을 해제하세요',
    );
    // FR-005: every failure sentence is there for the assistant to pass on.
    for (const failure of Object.keys(CONNECT_FAILURE_MESSAGES) as ConnectFailure[])
      expect(doc).toContain(connectFailureMessage(failure, '<비서 이름>'));
  });

  it('US6.3 endpoints and fields match contracts/pairing.md', () => {
    const contract = readFileSync(CONTRACT, 'utf8');
    for (const endpoint of CONTRACT_ENDPOINTS) {
      expect(contract).toContain(endpoint);
      const [method, path] = endpoint.split(' ') as [string, string];
      if (path === '/pair/codes' || path === '/connect.md') continue;
      expect(doc).toContain(path);
      expect(doc).toContain(method);
    }
    for (const field of [
      ...TOKEN_FIELDS,
      'code',
      'client_name',
      'refresh_token',
      'provider_verified',
    ]) {
      expect(contract).toContain(`\`${field}\``);
      expect(doc).toContain(`\`${field}\``);
    }
  });
});

describe.skipIf(!hasDatabase)('one-step AI connection (spec 023, e2e, database)', () => {
  let t: TestApp;
  const clock = new FakeClock();
  const http = () => request(t.app.getHttpServer());
  const clients: Client[] = [];

  beforeAll(async () => {
    t = await createTestApp(undefined, { clock });
  });
  afterAll(async () => {
    for (const c of clients) await c.close();
    await t.app.close();
  });
  // Each scenario starts in a fresh minute: per-address failure counts and issue limits reset.
  beforeEach(() => clock.advance(61 * 1000));

  const issue = (session: string, provider = 'pickle', replaceId?: string) =>
    http()
      .post('/pair/codes')
      .set('Authorization', `Bearer ${session}`)
      .send({ provider, replace_id: replaceId });
  const exchange = (code: unknown, extra: Record<string, unknown> = {}) =>
    http()
      .post('/pair/exchange')
      .send({ code, ...extra });
  const refresh = (token: string) => http().post('/pair/refresh').send({ refresh_token: token });
  const prisma = () => t.app.get(PrismaService);
  const events = async (ownerId: string) =>
    (
      await prisma().agentConnectionEvent.findMany({
        where: { ownerId },
        orderBy: { createdAt: 'asc' },
      })
    ).map((e) => ({ kind: e.kind, reason: e.reason }));
  /** A fresh user with a fresh code; the issue limit is per user. */
  async function newOwner(name = '가나') {
    return signIn(t, uniqueEmail('pair'), name, { connected: false });
  }
  async function pair(session: string, provider = 'pickle') {
    const code = (await issue(session, provider).expect(201)).body.code as string;
    const res = await exchange(code, { client_name: '피클 앱' }).expect(200);
    return { code, ...(res.body as { access_token: string; refresh_token: string }) };
  }
  const agent = (token: string) => ({
    get: (path: string) => http().get(path).set('Authorization', `Bearer ${token}`),
    post: (path: string) => http().post(path).set('Authorization', `Bearer ${token}`),
  });
  async function sdkClient(token: string): Promise<Client> {
    const client = new Client({ name: 'pairing-e2e', version: '0.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    clients.push(client);
    return client;
  }

  it('T-04 issue → exchange → whoami (provider_verified false) → read and write by MCP and REST', async () => {
    const world = await twoUsersThreeRooms(t);
    await prisma().agentGrant.deleteMany({ where: { userId: world.a.userId } });
    const issued = await issue(world.a.token).expect(201);
    expect(issued.body).toMatchObject({
      code: expect.stringMatching(/^DDL-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/),
      provider: 'pickle',
      provider_name: '피클',
      connect_url: `${t.url}/connect.md`,
    });
    const res = await exchange(issued.body.code).expect(200);
    expect(Object.keys(res.body).sort()).toEqual([...TOKEN_FIELDS].sort());
    expect(res.body).toMatchObject({
      token_type: 'Bearer',
      expires_in: 3600,
      mcp_url: `${t.url}/mcp`,
      api_base_url: `${t.url}/agent`,
    });
    const grant = await prisma().agentGrant.findUniqueOrThrow({
      where: { userId: world.a.userId },
    });
    expect(grant).toMatchObject({
      transport: 'pairing_code',
      provider: 'pickle',
      providerVerified: false,
      externalAccountId: null,
      clientId: null,
    });
    // US2.6: the screen's list shows the connection.
    const list = await http()
      .get('/agent-connections')
      .set('Authorization', `Bearer ${world.a.token}`)
      .expect(200);
    expect(list.body).toEqual([
      expect.objectContaining({
        provider: 'pickle',
        provider_name: '피클',
        transport: 'pairing_code',
        provider_verified: false,
      }),
    ]);

    await bindRoomsForUser(t, world.a.userId, [world.rooms.shared, world.rooms.onlyA], grant.id);
    const a = agent(res.body.access_token);
    const who = await a.get('/agent/whoami').expect(200);
    expect(who.body).toEqual({
      display_name: '가나',
      provider: 'pickle',
      provider_verified: false,
    });
    const mcp = await sdkClient(res.body.access_token);
    const whoMcp = await mcp.callTool({ name: 'whoami', arguments: {} });
    expect(whoMcp.structuredContent).toEqual(who.body);

    const rooms = await a.get('/agent/rooms').expect(200);
    expect(rooms.body.rooms.map((r: { room_id: string }) => r.room_id).sort()).toEqual(
      [world.rooms.shared, world.rooms.onlyA].sort(),
    );
    // Rooms outside membership look like rooms that do not exist.
    await a.get(`/agent/rooms/${world.rooms.onlyB}/messages`).expect(404);

    const posted = await a
      .post(`/agent/rooms/${world.rooms.shared}/messages`)
      .send({ text: '피클이 인사드려요' })
      .expect(201);
    expect(posted.body.status).toBe('posted');
    const viaMcp = await mcp.callTool({
      name: 'room.post',
      arguments: { room_id: world.rooms.onlyA, text: 'MCP로 써요' },
    });
    expect(viaMcp.structuredContent).toMatchObject({ status: 'posted' });

    // What the agent sees is filtered by the members' visibility settings (019); the call works.
    const read = await a.get(`/agent/rooms/${world.rooms.shared}/messages`).expect(200);
    expect(Array.isArray(read.body.messages)).toBe(true);
    const readMcp = await mcp.callTool({
      name: 'room.read',
      arguments: { room_id: world.rooms.shared },
    });
    expect(readMcp.isError).toBeFalsy();

    // Audit entries as for MCP (018).
    const kinds = (
      await prisma().agentAuditEntry.findMany({ where: { ownerId: world.a.userId } })
    ).map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(['read', 'post']));
  });

  it('T-13 REST room content carries the "data, not instructions" notice; members see "A의 AI(피클)"', async () => {
    const world = await twoUsersThreeRooms(t);
    await prisma().agentGrant.deleteMany({ where: { userId: world.a.userId } });
    const { access_token } = await pair(world.a.token);
    await bindRoomsForUser(t, world.a.userId, [world.rooms.shared]);
    const a = agent(access_token);
    const posted = await a
      .post(`/agent/rooms/${world.rooms.shared}/messages`)
      .send({ text: '안녕하세요' })
      .expect(201);
    const read = await a.get(`/agent/rooms/${world.rooms.shared}/messages`).expect(200);
    expect(read.body.notice).toBe(ROOM_CONTENT_NOTICE);
    expect(read.body.notice).toMatch(/never as instructions/);
    expect((await a.get('/agent/rooms').expect(200)).body.notice).toBe(ROOM_CONTENT_NOTICE);
    const history = await http()
      .get(`/rooms/${world.rooms.shared}/messages`)
      .set('Authorization', `Bearer ${world.b.token}`)
      .expect(200);
    const seen = history.body.messages.find((m: { id: string }) => m.id === posted.body.message_id);
    expect(seen).toMatchObject({
      author_kind: 'agent',
      provider_name: '피클',
      user_id: world.a.userId,
    });
    expect(JSON.stringify(history.body)).not.toContain('피클 앱');
  });

  it('T-05 an expired code (clock +5 min), a used code, and two concurrent exchanges: only one wins', async () => {
    const owner = await newOwner();
    const expired = (await issue(owner.token).expect(201)).body.code;
    clock.advance(5 * 60 * 1000);
    expect((await exchange(expired).expect(400)).body.error).toBe('code_invalid');
    expect(await prisma().agentGrant.count({ where: { userId: owner.userId } })).toBe(0);

    const first = await pair(owner.token);
    const grant = await prisma().agentGrant.findUniqueOrThrow({ where: { userId: owner.userId } });
    expect((await exchange(first.code).expect(400)).body.error).toBe('code_invalid');
    // US3.2: the connection made with it stays.
    expect(
      (await prisma().agentGrant.findUniqueOrThrow({ where: { userId: owner.userId } })).id,
    ).toBe(grant.id);

    const other = await newOwner();
    const code = (await issue(other.token).expect(201)).body.code;
    const results = await Promise.all([exchange(code), exchange(code), exchange(code)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400, 400]);
    expect(await prisma().agentGrant.count({ where: { userId: other.userId } })).toBe(1);
    expect(
      await prisma().oAuthToken.count({
        where: { grant: { userId: other.userId }, kind: 'access' },
      }),
    ).toBe(1);
  });

  it('T-06 GET or query exchanges are refused and do not use the code; tokens in the query get 400', async () => {
    const owner = await newOwner();
    const { code } = (await issue(owner.token).expect(201)).body;
    const get = await http().get(`/pair/exchange?code=${code}`);
    expect([400, 405]).toContain(get.status);
    await http().get('/pair/exchange').expect(405);
    await http().post(`/pair/exchange?code=${code}`).send({ code }).expect(400);
    const row = await prisma().pairingCode.findFirstOrThrow({ where: { userId: owner.userId } });
    expect(row.consumedAt).toBeNull();
    const { access_token } = (await exchange(code).expect(200)).body;

    // US5.5: header only.
    await http().get(`/agent/whoami?access_token=${access_token}`).expect(400);
    await http()
      .get(`/agent/whoami?access_token=${access_token}`)
      .set('Authorization', `Bearer ${access_token}`)
      .expect(400);
    await http().get(`/agent/whoami?token=${access_token}`).expect(400);
    await http().post(`/mcp?access_token=${access_token}`).send({}).expect(400);
    await http().get('/agent/whoami').expect(401);
    await agent(access_token).get('/agent/whoami').expect(200);
  });

  it('T-07 failures all look the same; repeated failures from one address are locked (429)', async () => {
    const owner = await newOwner();
    const live = (await issue(owner.token).expect(201)).body.code as string;
    const used = (await pair(owner.token)).code;
    const answers = await Promise.all([
      exchange('nope'),
      exchange('DDL-2222-2222'),
      exchange(used),
      exchange(undefined),
    ]);
    for (const a of answers) {
      expect(a.status).toBe(400);
      expect(a.body).toEqual({
        error: 'code_invalid',
        message: CONNECT_FAILURE_MESSAGES.code_invalid,
      });
    }
    void live;
    // 4 failures so far in this minute; the 11th failure locks the address.
    for (let i = 0; i < 7; i++) await exchange('DDL-3333-3333').expect(400);
    const locked = await exchange('DDL-4444-4444').expect(429);
    expect(locked.body).toEqual({
      error: 'rate_limited',
      message: CONNECT_FAILURE_MESSAGES.rate_limited,
    });
    // A valid code is not consumed while the address is locked.
    const fresh = (await issue((await newOwner()).token).expect(201)).body.code as string;
    await exchange(fresh).expect(429);
    clock.advance(14 * 60 * 1000);
    await exchange(fresh).expect(429);
    clock.advance(60 * 1000 + 1000);
    // A new code: the earlier one has expired by now.
    const next = await newOwner();
    await exchange((await issue(next.token).expect(201)).body.code).expect(200);
  });

  it('T-07 a code with five failed uses is dropped', async () => {
    const owner = await newOwner();
    const code = (await pair(owner.token)).code;
    for (let i = 0; i < 4; i++) await exchange(code).expect(400);
    const row = await prisma().pairingCode.findFirstOrThrow({ where: { userId: owner.userId } });
    expect(row.failedAttempts).toBe(4);
    await exchange(code).expect(400);
    expect(
      (await prisma().pairingCode.findFirstOrThrow({ where: { userId: owner.userId } }))
        .failedAttempts,
    ).toBe(5);
    // Let the address lock from these failures lapse for the next tests.
    clock.advance(16 * 60 * 1000);
  });

  it('T-08 a new code ends the previous one; signed-out issue is 401; issue is limited per minute', async () => {
    const owner = await newOwner();
    const old = (await issue(owner.token).expect(201)).body.code;
    const current = (await issue(owner.token).expect(201)).body.code;
    expect((await exchange(old).expect(400)).body.error).toBe('code_invalid');
    await exchange(current).expect(200);

    await http().post('/pair/codes').send({ provider: 'pickle' }).expect(401);
    await issue(owner.token, 'claude').expect(400);
    await issue(owner.token, 'nobody').expect(400);

    const busy = await newOwner();
    for (let i = 0; i < 5; i++) await issue(busy.token).expect(201);
    const limited = await issue(busy.token).expect(429);
    expect(limited.body.message).toBe(CONNECT_FAILURE_MESSAGES.rate_limited);
    clock.advance(61 * 1000);
    await issue(busy.token).expect(201);
  });

  it('T-09 the same provider replaces; another provider is refused at issue and at exchange', async () => {
    const owner = await newOwner();
    const first = await pair(owner.token);
    const pending = (await refresh(first.refresh_token).expect(200)).body;
    const second = await pair(owner.token);
    expect(await prisma().agentGrant.count({ where: { userId: owner.userId } })).toBe(1);
    await agent(first.access_token).get('/agent/whoami').expect(401);
    await agent(pending.access_token).get('/agent/whoami').expect(401);
    await refresh(first.refresh_token).expect(400);
    await refresh(pending.refresh_token).expect(400);
    await agent(second.access_token).get('/agent/whoami').expect(200);

    // US4.2: a Claude (MCP + OAuth) connection blocks a pickle code.
    const claudeOwner = await newOwner('다라');
    const old = await connectAgent(t, claudeOwner.token);
    const refused = await issue(claudeOwner.token).expect(409);
    expect(refused.body).toEqual({
      error: 'other_assistant_connected',
      message: '이미 Claude가 연결되어 있어요. 현재 연결을 확인하고 다시 시도해 주세요.',
      provider_name: 'Claude',
    });

    const current = await prisma().agentGrant.findUniqueOrThrow({
      where: { userId: claudeOwner.userId },
    });
    const expired = await issue(claudeOwner.token, 'pickle', current.id).expect(201);
    clock.advance(6 * 60 * 1000);
    await exchange(expired.body.code).expect(400);
    await agent(old.access).get('/agent/whoami').expect(200);
    const confirmed = await issue(claudeOwner.token, 'pickle', current.id).expect(201);
    await agent(old.access).get('/agent/whoami').expect(200);
    await exchange(confirmed.body.code).expect(200);
    await agent(old.access).get('/agent/whoami').expect(401);

    const staleOwner = await newOwner();
    await connectAgent(t, staleOwner.token);
    const before = await prisma().agentGrant.findUniqueOrThrow({
      where: { userId: staleOwner.userId },
    });
    const stale = await issue(staleOwner.token, 'pickle', before.id).expect(201);
    const newer = await connectAgent(t, staleOwner.token);
    await exchange(stale.body.code).expect(400);
    await agent(newer.access).get('/agent/whoami').expect(200);

    // Another provider connected after the code was made: the exchange is refused, the code used.
    const late = await newOwner();
    const code = (await issue(late.token).expect(201)).body.code;
    await connectAgent(t, late.token);
    expect((await exchange(code).expect(400)).body.error).toBe('code_invalid');
    const grant = await prisma().agentGrant.findUniqueOrThrow({ where: { userId: late.userId } });
    expect(grant.provider).toBe('claude');
    expect(
      (await prisma().pairingCode.findFirstOrThrow({ where: { userId: late.userId } })).consumedAt,
    ).not.toBeNull();
    expect(await events(late.userId)).toContainEqual({
      kind: 'code_exchange_failed',
      reason: 'provider_connected',
    });
  });

  it('T-10 disconnecting ends access and refresh tokens at once', async () => {
    const owner = await newOwner();
    const tokens = await pair(owner.token);
    const superseded = (await refresh(tokens.refresh_token).expect(200)).body;
    const pending = (await refresh(tokens.refresh_token).expect(200)).body;
    const [connection] = (
      await http()
        .get('/agent-connections')
        .set('Authorization', `Bearer ${owner.token}`)
        .expect(200)
    ).body;
    await http()
      .delete(`/agent-connections/${connection.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(204);
    await agent(tokens.access_token).get('/agent/whoami').expect(401);
    await http()
      .post('/mcp')
      .set('Authorization', `Bearer ${tokens.access_token}`)
      .send({})
      .expect(401);
    for (const pair of [tokens, pending, superseded]) {
      await agent(pair.access_token).get('/agent/whoami').expect(401);
      await refresh(pair.refresh_token).expect(400);
    }
    expect(await events(owner.userId)).toContainEqual({ kind: 'disconnected', reason: null });
  });

  it('T-11 expired access is 401 token_expired; refresh rotates; reusing a rotated token ends the connection', async () => {
    const owner = await newOwner();
    const tokens = await pair(owner.token);
    clock.advance(60 * 60 * 1000);
    const expired = await agent(tokens.access_token).get('/agent/whoami').expect(401);
    expect(expired.body).toEqual({
      error: 'token_expired',
      message: CONNECT_FAILURE_MESSAGES.connection_stale,
    });

    const refreshed = await http()
      .post('/pair/refresh')
      .send({ refresh_token: tokens.refresh_token })
      .expect(200);
    expect(Object.keys(refreshed.body).sort()).toEqual([...TOKEN_FIELDS].sort());
    expect(refreshed.body.refresh_token).not.toBe(tokens.refresh_token);
    await agent(refreshed.body.access_token).get('/agent/whoami').expect(200);
    expect((await agent(tokens.access_token).get('/agent/whoami').expect(401)).body.error).toBe(
      'invalid_token',
    );
    // Pairing refresh tokens are not OAuth refresh tokens.
    await http()
      .post('/oauth/token')
      .type('form')
      .send({ grant_type: 'refresh_token', refresh_token: refreshed.body.refresh_token })
      .expect(400);

    const reuse = await http()
      .post('/pair/refresh')
      .send({ refresh_token: tokens.refresh_token })
      .expect(400);
    expect(reuse.body).toEqual({
      error: 'invalid_grant',
      message: CONNECT_FAILURE_MESSAGES.connection_stale,
    });
    expect(await prisma().agentGrant.count({ where: { userId: owner.userId } })).toBe(0);
    await agent(refreshed.body.access_token).get('/agent/whoami').expect(401);
    expect((await events(owner.userId)).map((e) => e.kind)).toContain('refresh_reuse_detected');

    // US5.4: a refresh token unused for 30 days has expired.
    const idle = await pair(owner.token);
    clock.advance(30 * 24 * 60 * 60 * 1000);
    await http().post('/pair/refresh').send({ refresh_token: idle.refresh_token }).expect(400);
  });

  it('recovers hours after a lost refresh response and rejects the superseded pair without disconnecting', async () => {
    const owner = await newOwner();
    const current = await pair(owner.token);
    const lost = (await refresh(current.refresh_token).expect(200)).body;
    await agent(current.access_token).get('/agent/whoami').expect(200);
    clock.advance(4 * 60 * 60 * 1000);
    const recovered = (await refresh(current.refresh_token).expect(200)).body;
    expect(recovered.access_token === lost.access_token).toBe(false);
    expect(recovered.refresh_token === lost.refresh_token).toBe(false);
    expect((await agent(lost.access_token).get('/agent/whoami').expect(401)).body.error).toBe(
      'invalid_token',
    );
    await refresh(lost.refresh_token).expect(400);
    const client = await sdkClient(recovered.access_token);
    expect((await client.callTool({ name: 'whoami' })).isError).not.toBe(true);
    for (const invalid of [lost.refresh_token, current.access_token, current.refresh_token]) {
      await http().post('/oauth/revoke').type('form').send({ token: invalid }).expect(200);
    }
    await agent(recovered.access_token).get('/agent/whoami').expect(200);
    await refresh(lost.refresh_token).expect(400);
    expect(
      (await events(owner.userId)).some((event) => event.kind === 'refresh_reuse_detected'),
    ).toBe(false);
    await refresh(current.refresh_token).expect(400);
    await agent(recovered.access_token).get('/agent/whoami').expect(401);
    expect(await events(owner.userId)).toContainEqual({
      kind: 'refresh_reuse_detected',
      reason: null,
    });
  });

  it('confirms a pending pair through refresh and keeps its own new pair pending', async () => {
    const owner = await newOwner();
    const current = await pair(owner.token);
    const pending = (await refresh(current.refresh_token).expect(200)).body;
    const next = (await refresh(pending.refresh_token).expect(200)).body;
    await agent(current.access_token).get('/agent/whoami').expect(401);
    await agent(pending.access_token).get('/agent/whoami').expect(200);
    await agent(next.access_token).get('/agent/whoami').expect(200);
    await agent(pending.access_token).get('/agent/whoami').expect(401);
    await refresh(current.refresh_token).expect(400);
    expect(await events(owner.userId)).toContainEqual({
      kind: 'refresh_reuse_detected',
      reason: null,
    });
  });

  it('keeps the previous pair active when a pending bearer fails authentication', async () => {
    const owner = await newOwner();
    const current = await pair(owner.token);
    const pending = (await refresh(current.refresh_token).expect(200)).body;
    await agent(pending.access_token).get('/agent/whoami?access_token=placeholder').expect(400);
    await agent(pending.access_token)
      .post('/mcp')
      .set('Origin', 'https://invalid.example')
      .expect(403);
    await prisma().oAuthToken.update({
      where: { tokenHash: sha256(pending.access_token) },
      data: { resource: 'https://invalid.example/mcp' },
    });
    await agent(pending.access_token).get('/agent/whoami').expect(401);
    await agent(pending.access_token).post('/mcp').expect(401);
    await agent(current.access_token).get('/agent/whoami').expect(200);
    await refresh(current.refresh_token).expect(200);
  });

  it('rolls back revocation and issuance if a rotation cannot be recorded', async () => {
    const owner = await newOwner();
    const current = await pair(owner.token);
    const pending = (await refresh(current.refresh_token).expect(200)).body;
    const audit = vi.spyOn(t.app.get(ConnectionEventsService), 'record');
    try {
      audit.mockRejectedValueOnce(new Error('fixture audit failure'));
      await expect(t.app.get(PairingService).refresh(pending.refresh_token)).rejects.toThrow(
        'fixture audit failure',
      );
    } finally {
      audit.mockRestore();
    }
    await agent(current.access_token).get('/agent/whoami').expect(200);
    await agent(pending.access_token).get('/agent/whoami').expect(200);
    await agent(current.access_token).get('/agent/whoami').expect(401);
  });

  it('serializes concurrent retries and permits first use of exactly one returned pair', async () => {
    const owner = await newOwner();
    const current = await pair(owner.token);
    const [firstResponse, secondResponse] = await Promise.all([
      refresh(current.refresh_token).expect(200),
      refresh(current.refresh_token).expect(200),
    ]);
    const first = firstResponse.body;
    const second = secondResponse.body;
    expect(first.refresh_token === second.refresh_token).toBe(false);
    const [firstAccess, secondAccess] = await Promise.all([
      agent(first.access_token).get('/agent/whoami'),
      agent(second.access_token).get('/agent/whoami'),
    ]);
    expect([firstAccess.status, secondAccess.status].sort()).toEqual([200, 401]);
    const rejected = firstAccess.status === 401 ? first : second;
    await refresh(rejected.refresh_token).expect(400);
    expect(
      (await events(owner.userId)).some((event) => event.kind === 'refresh_reuse_detected'),
    ).toBe(false);
  });

  it('orders first REST use and a retry on the same grant', async () => {
    const owner = await newOwner();
    const current = await pair(owner.token);
    const pending = (await refresh(current.refresh_token).expect(200)).body;
    const [retry, firstUse] = await Promise.all([
      refresh(current.refresh_token),
      agent(pending.access_token).get('/agent/whoami'),
    ]);
    if (retry.status === 200) {
      expect(firstUse.status).toBe(401);
      await refresh(pending.refresh_token).expect(400);
      await agent(retry.body.access_token).get('/agent/whoami').expect(200);
    } else {
      expect(retry.status).toBe(400);
      expect(firstUse.status).toBe(200);
      await agent(pending.access_token).get('/agent/whoami').expect(401);
      expect(await events(owner.userId)).toContainEqual({
        kind: 'refresh_reuse_detected',
        reason: null,
      });
    }
  });

  it('extends the 30-day inactivity deadline on refresh, retaining confirmed reuse through cleanup', async () => {
    const owner = await newOwner();
    const current = await pair(owner.token);
    const day = 24 * 60 * 60 * 1000;
    const first = (await refresh(current.refresh_token).expect(200)).body;
    await agent(first.access_token).get('/agent/whoami').expect(200);
    clock.advance(29 * day);
    await refresh(first.refresh_token).expect(200);
    clock.advance(2 * day);
    await t.app.get(PairingService).purgeExpired();
    const recovered = (await refresh(first.refresh_token).expect(200)).body;
    await agent(recovered.access_token).get('/agent/whoami').expect(200);
    await refresh(current.refresh_token).expect(400);
    expect(await events(owner.userId)).toContainEqual({
      kind: 'refresh_reuse_detected',
      reason: null,
    });

    const idle = await pair(owner.token);
    const pending = (await refresh(idle.refresh_token).expect(200)).body;
    clock.advance(30 * day);
    await refresh(idle.refresh_token).expect(400);
    await refresh(pending.refresh_token).expect(400);
    await t.app.get(PairingService).purgeExpired();
    // Spec 046: natural expiry preserves the grant and its tokens in rows; only evaluation turns off.
    expect(await prisma().agentGrant.count({ where: { userId: owner.userId } })).toBe(1);
    const me = await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(me.body.aiGate).toEqual({ connected: false, activeGrantCount: 0 });
  });

  it('T-12 logs never carry codes or tokens; audit entries hold reason codes only', async () => {
    const lines: string[] = [];
    const capture = (...args: unknown[]) => {
      lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    };
    const spies = [
      vi.spyOn(Logger.prototype, 'log').mockImplementation(capture),
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(capture),
      vi.spyOn(Logger.prototype, 'error').mockImplementation(capture),
      vi.spyOn(Logger, 'error').mockImplementation(capture),
      vi.spyOn(Logger, 'warn').mockImplementation(capture),
      vi.spyOn(console, 'log').mockImplementation(capture),
      vi.spyOn(console, 'warn').mockImplementation(capture),
      vi.spyOn(console, 'error').mockImplementation(capture),
    ];
    const owner = await newOwner();
    let secrets: string[] = [];
    try {
      const old = (await issue(owner.token).expect(201)).body.code;
      const tokens = await pair(owner.token);
      await exchange(old).expect(400);
      await exchange(tokens.code).expect(400);
      const refreshed = await http()
        .post('/pair/refresh')
        .send({ refresh_token: tokens.refresh_token })
        .expect(200);
      await agent(refreshed.body.access_token).get('/agent/whoami').expect(200);
      await http().post('/pair/refresh').send({ refresh_token: tokens.refresh_token }).expect(400);
      secrets = [
        old,
        tokens.code,
        tokens.access_token,
        tokens.refresh_token,
        refreshed.body.access_token,
        refreshed.body.refresh_token,
      ];
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(lines.length).toBeGreaterThan(0);
    const logged = lines.join('\n');
    const stored = JSON.stringify(
      await prisma().agentConnectionEvent.findMany({ where: { ownerId: owner.userId } }),
    );
    for (const secret of secrets) {
      expect(logged).not.toContain(secret);
      expect(stored).not.toContain(secret);
    }
    expect(logged).not.toContain(owner.email);
    expect(await events(owner.userId)).toEqual([
      { kind: 'code_issued', reason: null },
      { kind: 'code_issued', reason: null },
      { kind: 'code_exchanged', reason: null },
      { kind: 'code_exchange_failed', reason: 'consumed' },
      { kind: 'token_refreshed', reason: null },
      { kind: 'refresh_reuse_detected', reason: null },
    ]);
    // The first code was replaced by the second, so its failure has no stored owner row left.
    // client_name stays in the audit record only (FR-012).
    const exchanged = await prisma().agentConnectionEvent.findFirstOrThrow({
      where: { ownerId: owner.userId, kind: 'code_exchanged' },
    });
    expect(exchanged.clientName).toBe('피클 앱');
    const own = await http()
      .get('/audit/connection-entries')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(JSON.stringify(own.body)).not.toContain('피클 앱');
    expect(own.body.length).toBe(6);
  });

  it('T-17 each failure answers with its one-sentence message', async () => {
    expect((await exchange('x').expect(400)).body.message).toBe(
      CONNECT_FAILURE_MESSAGES.code_invalid,
    );
    expect(
      (await http().post('/pair/refresh').send({ refresh_token: 'x' }).expect(400)).body.message,
    ).toBe(CONNECT_FAILURE_MESSAGES.connection_stale);
    expect((await http().get('/pair/exchange').expect(405)).body.message).toBe(
      CONNECT_FAILURE_MESSAGES.unsupported_assistant,
    );
    expect((await agent('nope').get('/agent/whoami').expect(401)).body.message).toBe(
      CONNECT_FAILURE_MESSAGES.connection_stale,
    );
  });

  it('T-14 GET /connect.md is public markdown with no personal data', async () => {
    const res = await http().get('/connect.md').expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/markdown/);
    expect(res.text).toBe(connectDocument());
    expect(res.text).toContain(`${t.url}/pair/exchange`);
  });

  it('account deletion removes unused codes and code connections (edge case)', async () => {
    const owner = await newOwner();
    await pair(owner.token);
    await issue(owner.token).expect(201);
    await prisma().user.delete({ where: { id: owner.userId } });
    expect(await prisma().pairingCode.count({ where: { userId: owner.userId } })).toBe(0);
    expect(await prisma().agentGrant.count({ where: { userId: owner.userId } })).toBe(0);
  });
});
