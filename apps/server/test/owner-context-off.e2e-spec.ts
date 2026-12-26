import request from 'supertest';
import { CardsService } from '../src/cards/cards.service.js';
import {
  authorizeQuery,
  connectAgentWithAccess,
  createTestApp,
  hasDatabase,
  pkcePair,
  registerAgent,
  rpcResult,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';

const MCP_HEADERS = {
  Accept: 'application/json, text/event-stream',
  'Content-Type': 'application/json',
  'MCP-Protocol-Version': '2025-11-25',
};

/**
 * Specs 041 US7.9 and 040 US11.7: with `AI_OWNER_CONTEXT_ENABLED` unset, no response differs from
 * the server before the feature, whether or not `request.create` is on. The snapshot was recorded
 * before any product code changed; do not update it for this feature.
 */
describe.skipIf(!hasDatabase).each([
  ['off', undefined],
  ['on', '1'],
])('owner context switched off, request.create %s (041, 040, e2e, database)', (_, create) => {
  let t: TestApp;
  let world: Awaited<ReturnType<typeof twoUsersThreeRooms>>;
  let token: string;
  let writeOnly: string;
  const http = () => request(t.app.getHttpServer());
  const owner = () => ({ Authorization: `Bearer ${world.a.token}` });
  const rpc = async (bearer: string, method: string, params: Record<string, unknown> = {}) => {
    const res = await http()
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ jsonrpc: '2.0', id: 1, method, params });
    return { status: res.status, body: rpcResult(res) };
  };
  /** Ports, ids and times differ between runs; everything else is compared byte for byte. */
  const stable = (value: unknown) =>
    JSON.parse(
      JSON.stringify(value)
        .replaceAll(t.url, 'http://server')
        .replaceAll(world.rooms.shared, 'ROOM')
        .replaceAll(/"((?:entity_)?id)":"c[a-z0-9]{20,}"/g, '"$1":"ID"')
        .replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'TIME'),
    );
  const answer = (res: request.Response) => stable({ status: res.status, body: res.body });

  beforeAll(async () => {
    expect(process.env.AI_OWNER_CONTEXT_ENABLED).toBeUndefined();
    if (create) process.env.AI_REQUEST_CREATE_ENABLED = create;
    t = await createTestApp();
    world = await twoUsersThreeRooms(t);
    token = (await connectAgentWithAccess(t, world.a.token)).access;
    writeOnly = (await connectAgentWithAccess(t, world.b.token, { scope: 'rooms:write' })).access;
  });
  afterAll(async () => {
    delete process.env.AI_REQUEST_CREATE_ENABLED;
    await t.app.close();
  });

  it('US7.9 keeps the server info and the whole tool list', async () => {
    const init = await rpc(token, 'initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'off', version: '0' },
    });
    expect(stable(init)).toMatchSnapshot('initialize');
    expect(stable(await rpc(token, 'tools/list'))).toMatchSnapshot('tools/list');
  });

  it('US7.9 answers calls to the tool like calls to any unknown tool', async () => {
    const args = { room_id: world.rooms.shared };
    for (const bearer of [token, writeOnly]) {
      const call = await rpc(bearer, 'tools/call', { name: 'context.read', arguments: args });
      const other = await rpc(bearer, 'tools/call', { name: 'context.reax', arguments: args });
      expect(JSON.stringify(call).replaceAll('context.read', 'X')).toBe(
        JSON.stringify(other).replaceAll('context.reax', 'X'),
      );
      expect(stable(call)).toMatchSnapshot('tools/call');
    }
  });

  it('US7.9, US11.7 answers the new paths like any unknown path, signed in or not', async () => {
    const room = world.rooms.shared;
    const paths = [
      ['get', `/agent/rooms/${room}/context`, token],
      ['get', `/rooms/${room}/privacy/ai-context`, world.a.token],
      ['post', `/rooms/${room}/privacy/ai-context/confirm`, world.a.token],
      ['get', '/memory/sharing', world.a.token],
    ] as const;
    for (const [method, path, bearer] of paths) {
      for (const headers of [{}, { Authorization: `Bearer ${bearer}` }]) {
        const res = await http()[method](path).set(headers);
        const other = await http()[method](`${path}x`).set(headers);
        expect(res.status).toBe(other.status);
        expect(res.text).toBe(other.text.replaceAll(`${path}x`, path));
        expect(Object.keys(res.headers).sort()).toEqual(Object.keys(other.headers).sort());
        expect(answer(res)).toMatchSnapshot('path');
      }
    }
  });

  it('US7.9 keeps the connect document, the consent text and the company scopes', async () => {
    const document = await http().get('/connect.md').expect(200);
    expect(document.text.replaceAll(t.url, 'http://server')).toMatchSnapshot('connect.md');
    const clientId = await registerAgent(t);
    const query = authorizeQuery(t, clientId, pkcePair().challenge);
    const consent = await http().get(`/oauth/authorize/request?${query}`).set(owner()).expect(200);
    expect(consent.body.scopes).toMatchSnapshot('consent');
    const metadata = await http().get('/.well-known/oauth-protected-resource/mcp').expect(200);
    expect(stable(metadata.body)).toMatchSnapshot('protected resource');
  });

  it.skipIf(create)('US7.9, US11.7 keeps the room privacy API', async () => {
    const path = `/rooms/${world.rooms.shared}/privacy`;
    expect(answer(await http().get(path).set(owner()))).toMatchSnapshot('defaults');
    for (const body of [
      {
        levels: { food: 'preferences', time: 'availability' },
        expectedLevels: { food: 'none', time: 'availability' },
      },
      { levels: { time: 'none' } },
      {
        levels: { time: 'availability', location: 'station' },
        expectedLevels: { time: 'none', location: 'station' },
      },
      { levels: { favorites: 'shared' } },
      { levels: { dates: 'shared', time: 'details' } },
      { levels: { errands: 'nope' } },
      { levels: { contact: 'none' } },
      { levels: {} },
    ])
      expect(answer(await http().post(path).set(owner()).send(body))).toMatchSnapshot(
        JSON.stringify(body.levels),
      );
  });

  it.skipIf(create)('US11.7 keeps the memory API', async () => {
    const created = await http().post('/memory/items').set(owner()).send({
      category: 'food',
      content: '오이를 못 먹어요',
      public_field: 'none',
      field_level: 'none',
      source: 'manual',
    });
    expect(answer(created)).toMatchSnapshot('create');
    const path = `/memory/items/${created.body.item.id}`;
    const visibility = { kind: 'room', room_id: world.rooms.shared };
    for (const body of [
      { content: '오이는 빼 주세요', version: 1 },
      { content: '오이는 빼 주세요', version: 2, visibility },
      { version: 2, visibility },
      { version: 2, visibility: { kind: 'owner_only' } },
      { version: 2 },
      { content: '오이는 빼 주세요', version: 1 },
    ])
      expect(answer(await http().patch(path).set(owner()).send(body))).toMatchSnapshot(
        JSON.stringify(stable(body)),
      );
    expect(answer(await http().get('/memory/categories/food').set(owner()))).toMatchSnapshot(
      'category',
    );
    expect(answer(await http().get('/memory').set(owner()))).toMatchSnapshot('home');
    expect(answer(await http().get('/memory/audit').set(owner()))).toMatchSnapshot('audit');
  });

  it('US7.9 keeps the results of existing agent calls and the activity list', async () => {
    await t.app.get(CardsService).saveManual(world.a.userId, world.rooms.shared, {
      food: { avoid: ['오이'], like: [] },
    });
    const room = `/agent/rooms/${world.rooms.shared}`;
    const agent = { Authorization: `Bearer ${token}` };
    expect(answer(await http().get(`${room}/messages`).set(agent))).toMatchSnapshot('read');
    const card = {
      room_id: world.rooms.shared,
      valid_until: new Date(Date.now() + 86_400_000).toISOString(),
      food: { avoid: ['가지'], like: [] },
      budget: { per_person_max: 30000 },
    };
    expect(answer(await http().put(`${room}/card`).set(agent).send({ card }))).toMatchSnapshot(
      'card',
    );
    const audit = await http().get(`/audit/rooms/${world.rooms.shared}/entries`).set(owner());
    expect(answer(audit)).toMatchSnapshot('activity');
  });
});
