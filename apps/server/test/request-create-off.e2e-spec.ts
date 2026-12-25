import request from 'supertest';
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
 * Spec 054 US5.1: with `AI_REQUEST_CREATE_ENABLED` unset, nothing an assistant or a directory
 * reviewer can read differs from the server before the feature. The snapshot was recorded before
 * any product code changed; do not update it for this feature.
 */
describe.skipIf(!hasDatabase)('request.create switched off (spec 054, e2e, database)', () => {
  let t: TestApp;
  let world: Awaited<ReturnType<typeof twoUsersThreeRooms>>;
  let token: string;
  let readOnly: string;
  const http = () => request(t.app.getHttpServer());
  const rpc = async (bearer: string, method: string, params: Record<string, unknown> = {}) => {
    const res = await http()
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ jsonrpc: '2.0', id: 1, method, params });
    return { status: res.status, body: rpcResult(res) };
  };
  /** The test server listens on a random port; everything else is compared byte for byte. */
  const stable = (value: unknown) =>
    JSON.parse(
      JSON.stringify(value)
        .replaceAll(t.url, 'http://server')
        .replaceAll(world.rooms.shared, 'ROOM'),
    );

  beforeAll(async () => {
    expect(process.env.AI_REQUEST_CREATE_ENABLED).toBeUndefined();
    t = await createTestApp();
    world = await twoUsersThreeRooms(t);
    token = (await connectAgentWithAccess(t, world.a.token)).access;
    readOnly = (await connectAgentWithAccess(t, world.b.token, { scope: 'rooms:read' })).access;
  });
  afterAll(async () => {
    await t.app.close();
  });

  it('US5.1 keeps the server info and the whole tool list', async () => {
    const init = await rpc(token, 'initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'off', version: '0' },
    });
    expect(stable(init)).toMatchSnapshot('initialize');
    expect(stable(await rpc(token, 'tools/list'))).toMatchSnapshot('tools/list');
  });

  it('US5.1 answers calls to the tool like calls to any unknown tool', async () => {
    const args = { room_id: world.rooms.shared, title: '송년회', asked_by_user: true };
    for (const bearer of [token, readOnly]) {
      const call = await rpc(bearer, 'tools/call', { name: 'request.create', arguments: args });
      const other = await rpc(bearer, 'tools/call', { name: 'request.creatx', arguments: args });
      expect(JSON.stringify(call).replaceAll('request.create', 'X')).toBe(
        JSON.stringify(other).replaceAll('request.creatx', 'X'),
      );
      expect(stable(call)).toMatchSnapshot('tools/call');
    }
  });

  it('US5.1 answers the REST path like any unknown path, signed in or not', async () => {
    const path = `/agent/rooms/${world.rooms.shared}/requests`;
    for (const headers of [{}, { Authorization: `Bearer ${token}` }]) {
      const res = await http().post(path).set(headers).send({ title: '송년회' });
      const other = await http().post(`${path}x`).set(headers).send({ title: '송년회' });
      expect(res.status).toBe(other.status);
      expect(res.text).toBe(other.text.replaceAll(`${path}x`, path));
      const names = (r: request.Response) => Object.keys(r.headers).sort();
      expect(names(res)).toEqual(names(other));
      expect(stable({ status: res.status, body: res.body })).toMatchSnapshot('rest');
    }
  });

  it('US5.1 keeps the connect document, the consent text and the company scopes', async () => {
    expect(
      (await http().get('/connect.md').expect(200)).text.replaceAll(t.url, 'http://server'),
    ).toMatchSnapshot('connect.md');
    const clientId = await registerAgent(t);
    const query = authorizeQuery(t, clientId, pkcePair().challenge);
    const consent = await http()
      .get(`/oauth/authorize/request?${query}`)
      .set('Authorization', `Bearer ${world.a.token}`)
      .expect(200);
    expect(consent.body.scopes).toMatchSnapshot('consent');
    const metadata = await http().get('/.well-known/oauth-protected-resource/mcp').expect(200);
    expect(stable(metadata.body)).toMatchSnapshot('protected resource');
  });
});
