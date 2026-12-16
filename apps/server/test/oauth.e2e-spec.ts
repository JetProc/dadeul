import request from 'supertest';
import { ClientsService } from '../src/oauth/clients.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  authorizeQuery,
  type CimdFixture,
  connectAgent,
  createTestApp,
  decide,
  FakeClock,
  hasDatabase,
  pkcePair,
  registerAgent,
  rpcResult,
  signIn,
  startCimdFixture,
  TEST_REDIRECT_URI,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';

const rpc = (method: string, params: Record<string, unknown> = {}, id = 1) => ({
  jsonrpc: '2.0',
  id,
  method,
  params,
});
const MCP_HEADERS = {
  Accept: 'application/json, text/event-stream',
  'Content-Type': 'application/json',
  'MCP-Protocol-Version': '2025-11-25',
};

describe.skipIf(!hasDatabase)('agent OAuth (e2e, database)', () => {
  let t: TestApp;
  let fx: CimdFixture;
  const clock = new FakeClock();
  const http = () => request(t.app.getHttpServer());
  const callMcp = (token: string) =>
    http()
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', `Bearer ${token}`)
      .send(rpc('tools/list'));
  const tokenRequest = (body: Record<string, string>) =>
    http().post('/oauth/token').type('form').send(body);

  beforeAll(async () => {
    fx = await startCimdFixture();
    t = await createTestApp(undefined, { clock, cimd: fx.options });
  });
  // Each test starts in a new hour, so dynamic registrations stay under the per-address limit.
  beforeEach(() => clock.advance(60 * 60 * 1000));
  afterAll(async () => {
    await t.app.close();
    await fx.close();
  });

  describe('US1.1 discovery', () => {
    it('answers an unauthenticated MCP call with 401 and the resource metadata location', async () => {
      const res = await http().post('/mcp').set(MCP_HEADERS).send(rpc('tools/list')).expect(401);
      expect(res.headers['www-authenticate']).toBe(
        `Bearer resource_metadata="${t.url}/.well-known/oauth-protected-resource/mcp", scope="rooms:read rooms:write cards:write requests:write approvals:write"`,
      );
    });

    it('serves protected resource and authorization server metadata', async () => {
      for (const path of [
        '/.well-known/oauth-protected-resource',
        '/.well-known/oauth-protected-resource/mcp',
      ]) {
        const res = await http().get(path).expect(200);
        expect(res.body).toEqual({
          resource: `${t.url}/mcp`,
          authorization_servers: [t.url],
          scopes_supported: expect.arrayContaining(['rooms:read']),
          bearer_methods_supported: ['header'],
        });
      }
      const as = await http().get('/.well-known/oauth-authorization-server').expect(200);
      expect(as.body).toMatchObject({
        issuer: t.url,
        authorization_endpoint: `${t.url}/oauth/authorize`,
        token_endpoint: `${t.url}/oauth/token`,
        revocation_endpoint: `${t.url}/oauth/revoke`,
        registration_endpoint: `${t.url}/oauth/register`,
        client_id_metadata_document_supported: true,
        code_challenge_methods_supported: ['S256'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        response_types_supported: ['code'],
        token_endpoint_auth_methods_supported: ['none'],
      });
    });
  });

  describe('US1.2 registration', () => {
    it('accepts HTTPS and loopback redirect URIs and rejects remote http', async () => {
      await registerAgent(t, ['https://agent.example/cb', 'http://localhost:6274/cb']);
      const bad = await http()
        .post('/oauth/register')
        .send({ client_name: 'x', redirect_uris: ['http://agent.example/cb'] })
        .expect(400);
      expect(bad.body).toMatchObject({ error: 'invalid_redirect_uri' });
      const secret = await http()
        .post('/oauth/register')
        .send({
          redirect_uris: ['https://agent.example/cb'],
          token_endpoint_auth_method: 'client_secret_basic',
        })
        .expect(400);
      expect(secret.body).toMatchObject({ error: 'invalid_client_metadata' });
    });

    it('registers a CIMD client only when its document matches', async () => {
      const a = await signIn(t, undefined, '가나');
      const good = `${fx.base}/clients/good.json`;
      fx.routes.set('/clients/good.json', {
        body: JSON.stringify({
          client_id: good,
          client_name: 'CIMD 에이전트',
          redirect_uris: [TEST_REDIRECT_URI],
        }),
      });
      const { challenge } = pkcePair();
      const details = await http()
        .get(`/oauth/authorize/request?${authorizeQuery(t, good, challenge)}`)
        .set('Authorization', `Bearer ${a.token}`)
        .expect(200);
      expect(details.body).toEqual({
        client_name: 'CIMD 에이전트',
        registration: 'cimd',
        redirect_host: '127.0.0.1:33418',
        scopes: expect.arrayContaining([{ scope: 'rooms:read', label: expect.any(String) }]),
      });

      const bad = `${fx.base}/clients/bad.json`;
      fx.routes.set('/clients/bad.json', {
        body: JSON.stringify({
          client_id: good,
          client_name: 'x',
          redirect_uris: [TEST_REDIRECT_URI],
        }),
      });
      const res = await http()
        .get(`/oauth/authorize?${authorizeQuery(t, bad, challenge)}`)
        .expect(400);
      expect(res.headers.location).toBeUndefined();
      expect(await t.app.get(PrismaService).oAuthClient.count({ where: { clientId: bad } })).toBe(
        0,
      );

      const other = await http()
        .get(
          `/oauth/authorize?${authorizeQuery(t, good, challenge, { redirect_uri: 'https://evil.example/cb' })}`,
        )
        .expect(400);
      expect(other.headers.location).toBeUndefined();
    });
  });

  describe('registration limits', () => {
    it('removes unused dynamic registrations after an hour', async () => {
      // Backdate rather than move a clock, so the purge cannot touch other specs' rows.
      const kept = await registerAgent(t);
      const clientId = await registerAgent(t);
      const prisma = t.app.get(PrismaService);
      await prisma.oAuthClient.update({
        where: { clientId },
        data: { createdAt: new Date(Date.now() - 61 * 60 * 1000) },
      });
      const real = await createTestApp();
      try {
        await real.app.get(ClientsService).purgeUnused();
      } finally {
        await real.app.close();
        process.env.PUBLIC_BASE_URL = t.url;
      }
      expect(await prisma.oAuthClient.count({ where: { clientId } })).toBe(0);
      expect(await prisma.oAuthClient.count({ where: { clientId: kept } })).toBe(1);
    });

    it('limits CIMD fetches per host', async () => {
      const { challenge } = pkcePair();
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) {
        const id = `${fx.base}/limit/${i}.json`;
        fx.routes.set(`/limit/${i}.json`, {
          body: JSON.stringify({
            client_id: id,
            client_name: 'x',
            redirect_uris: [TEST_REDIRECT_URI],
          }),
        });
        statuses.push(
          (await http().get(`/oauth/authorize?${authorizeQuery(t, id, challenge)}`)).status,
        );
      }
      expect(statuses.slice(0, 10).every((s) => s === 302)).toBe(true);
      expect(statuses[10]).toBe(429);
    });
  });

  describe('US1.3 consent', () => {
    it('sends a valid request to the web consent page, which needs a session', async () => {
      const clientId = await registerAgent(t);
      const { challenge } = pkcePair();
      const query = authorizeQuery(t, clientId, challenge);
      const res = await http().get(`/oauth/authorize?${query}`).expect(302);
      expect(res.headers.location).toBe(`http://localhost:5173/connect-agent?${query}`);
      await http().get(`/oauth/authorize/request?${query}`).expect(401);
      await http()
        .post('/oauth/authorize/decision')
        .send({ request: query, approve: true })
        .expect(401);
    });

    it('issues a code only on approval; denial returns access_denied without a code', async () => {
      const a = await signIn(t, undefined, '가나');
      const clientId = await registerAgent(t);
      const { challenge } = pkcePair();
      const query = authorizeQuery(t, clientId, challenge);

      const denied = await decide(t, a.token, query, false);
      expect(denied.searchParams.get('error')).toBe('access_denied');
      expect(denied.searchParams.get('code')).toBeNull();
      expect(denied.searchParams.get('state')).toBe('st-1');
      expect(await t.app.get(PrismaService).agentGrant.count({ where: { userId: a.userId } })).toBe(
        0,
      );

      const approved = await decide(t, a.token, query, true);
      expect(`${approved.origin}${approved.pathname}`).toBe(TEST_REDIRECT_URI);
      expect(approved.searchParams.get('code')).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(approved.searchParams.get('state')).toBe('st-1');
      expect(approved.searchParams.get('iss')).toBe(t.url);
    });

    it('redirects protocol errors back to the client', async () => {
      const clientId = await registerAgent(t);
      const { challenge } = pkcePair();
      for (const [extra, error] of [
        [{ code_challenge_method: 'plain' }, 'invalid_request'],
        [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
        [{ scope: 'admin' }, 'invalid_scope'],
        [{ response_type: 'token' }, 'unsupported_response_type'],
      ] as const) {
        const res = await http()
          .get(`/oauth/authorize?${authorizeQuery(t, clientId, challenge, extra)}`)
          .expect(302);
        expect(new URL(res.headers.location ?? '').searchParams.get('error')).toBe(error);
      }
    });
  });

  describe('US1.4 token exchange', () => {
    it('exchanges a code once with the right verifier, redirect URI and resource', async () => {
      const a = await signIn(t, undefined, '가나');
      const clientId = await registerAgent(t);
      const newCode = async () => {
        const pair = pkcePair();
        const back = await decide(t, a.token, authorizeQuery(t, clientId, pair.challenge), true);
        return { ...pair, code: back.searchParams.get('code') ?? '' };
      };
      const exchange = (
        c: { code: string; verifier: string },
        extra: Record<string, string> = {},
      ) =>
        tokenRequest({
          grant_type: 'authorization_code',
          code: c.code,
          code_verifier: c.verifier,
          redirect_uri: TEST_REDIRECT_URI,
          resource: `${t.url}/mcp`,
          client_id: clientId,
          ...extra,
        });

      const wrongVerifier = await newCode();
      expect(
        (await exchange(wrongVerifier, { code_verifier: pkcePair().verifier }).expect(400)).body,
      ).toEqual({ error: 'invalid_grant' });

      const wrongResource = await newCode();
      expect(
        (await exchange(wrongResource, { resource: 'https://other.example/mcp' }).expect(400)).body,
      ).toEqual({ error: 'invalid_target' });

      const wrongRedirect = await newCode();
      await exchange(wrongRedirect, { redirect_uri: 'http://127.0.0.1:33418/other' }).expect(400);

      const good = await newCode();
      const ok = await exchange(good).expect(200);
      expect(ok.headers['cache-control']).toBe('no-store');
      expect(ok.body).toEqual({
        access_token: expect.any(String),
        token_type: 'Bearer',
        expires_in: 900,
        refresh_token: expect.any(String),
        scope: 'rooms:read rooms:write cards:write requests:write approvals:write',
      });
      await callMcp(ok.body.access_token).expect(200);

      // Reusing the code fails and ends the connection it created.
      expect((await exchange(good).expect(400)).body).toEqual({ error: 'invalid_grant' });
      await callMcp(ok.body.access_token).expect(401);
    });

    it('rejects an expired code', async () => {
      const a = await signIn(t, undefined, '가나');
      const clientId = await registerAgent(t);
      const pair = pkcePair();
      const back = await decide(t, a.token, authorizeQuery(t, clientId, pair.challenge), true);
      clock.advance(61_000);
      await tokenRequest({
        grant_type: 'authorization_code',
        code: back.searchParams.get('code') ?? '',
        code_verifier: pair.verifier,
        redirect_uri: TEST_REDIRECT_URI,
        resource: `${t.url}/mcp`,
        client_id: clientId,
      }).expect(400);
    });

    it('stores only hashes of codes and tokens', async () => {
      const a = await signIn(t, undefined, '가나');
      const tokens = await connectAgent(t, a.token);
      const prisma = t.app.get(PrismaService);
      const stored = await prisma.oAuthToken.findMany({ where: { grant: { userId: a.userId } } });
      const hashes = stored.map((s) => s.tokenHash);
      expect(hashes).not.toContain(tokens.access);
      expect(hashes).not.toContain(tokens.refresh);
    });
  });

  describe('US3 disconnect and permission changes', () => {
    it('US3.1 owner disconnect rejects the access and refresh tokens at once', async () => {
      const a = await signIn(t, undefined, '가나');
      const tokens = await connectAgent(t, a.token);
      const list = await http()
        .get('/agent-connections')
        .set('Authorization', `Bearer ${a.token}`)
        .expect(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0]).toMatchObject({
        client_name: '시험 에이전트',
        redirect_hosts: ['127.0.0.1:33418'],
      });

      const b = await signIn(t, undefined, '다라');
      await http()
        .delete(`/agent-connections/${list.body[0].id}`)
        .set('Authorization', `Bearer ${b.token}`)
        .expect(404);
      await callMcp(tokens.access).expect(200);

      await http()
        .delete(`/agent-connections/${list.body[0].id}`)
        .set('Authorization', `Bearer ${a.token}`)
        .expect(204);
      await callMcp(tokens.access).expect(401);
      await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh }).expect(
        400,
      );
    });

    it('US3.1 client revocation ends the connection; unknown tokens still get 200', async () => {
      const a = await signIn(t, undefined, '가나');
      const tokens = await connectAgent(t, a.token);
      await http().post('/oauth/revoke').type('form').send({ token: 'not-a-token' }).expect(200);
      await http()
        .post('/oauth/revoke')
        .type('form')
        .send({ token: tokens.refresh, client_id: tokens.clientId })
        .expect(200);
      await callMcp(tokens.access).expect(401);
      await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh }).expect(
        400,
      );
    });

    it('US3.2 leaving a room removes it from the next call', async () => {
      const { a, rooms } = await twoUsersThreeRooms(t);
      const tokens = await connectAgent(t, a.token);
      const list = async () =>
        rpcResult(
          await http()
            .post('/mcp')
            .set(MCP_HEADERS)
            .set('Authorization', `Bearer ${tokens.access}`)
            .send(rpc('tools/call', { name: 'rooms.list', arguments: {} }))
            .expect(200),
        ).result?.structuredContent.rooms.map((r: { room_id: string }) => r.room_id);
      expect(await list()).toEqual([rooms.shared, rooms.onlyA]);
      await http()
        .post(`/rooms/${rooms.shared}/leave`)
        .set('Authorization', `Bearer ${a.token}`)
        .expect(204);
      expect(await list()).toEqual([rooms.onlyA]);
      const read = await http()
        .post('/mcp')
        .set(MCP_HEADERS)
        .set('Authorization', `Bearer ${tokens.access}`)
        .send(rpc('tools/call', { name: 'room.read', arguments: { room_id: rooms.shared } }))
        .expect(200);
      expect(rpcResult(read).result).toEqual({
        isError: true,
        content: [{ type: 'text', text: 'not_found' }],
      });
    });

    it('US3.3 reusing a rotated refresh token revokes every token of the connection', async () => {
      const a = await signIn(t, undefined, '가나');
      const first = await connectAgent(t, a.token);
      const second = await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: first.refresh,
        resource: `${t.url}/mcp`,
      }).expect(200);
      expect(second.body.refresh_token).not.toBe(first.refresh);
      await callMcp(second.body.access_token).expect(200);

      expect(
        (
          await tokenRequest({ grant_type: 'refresh_token', refresh_token: first.refresh }).expect(
            400,
          )
        ).body,
      ).toEqual({ error: 'invalid_grant' });
      await callMcp(second.body.access_token).expect(401);
      await callMcp(first.access).expect(401);
      await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: second.body.refresh_token,
      }).expect(400);
    });

    it('US3.4 an expired access token gets 401 with the metadata location, then refresh works', async () => {
      const a = await signIn(t, undefined, '가나');
      const tokens = await connectAgent(t, a.token);
      clock.advance(15 * 60 * 1000 + 1000);
      const res = await callMcp(tokens.access).expect(401);
      expect(res.headers['www-authenticate']).toContain('error="invalid_token"');
      expect(res.headers['www-authenticate']).toContain(
        `resource_metadata="${t.url}/.well-known/oauth-protected-resource/mcp"`,
      );
      const refreshed = await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh,
      }).expect(200);
      await callMcp(refreshed.body.access_token).expect(200);
    });

    it('reconnecting the same client replaces the earlier connection only once the code is exchanged', async () => {
      const a = await signIn(t, undefined, '가나');
      const first = await connectAgent(t, a.token);
      // Approving alone leaves the existing connection working.
      await decide(t, a.token, authorizeQuery(t, first.clientId, pkcePair().challenge), true);
      await callMcp(first.access).expect(200);
      const second = await connectAgent(t, a.token, { clientId: first.clientId });
      await callMcp(first.access).expect(401);
      await callMcp(second.access).expect(200);
      const list = await http()
        .get('/agent-connections')
        .set('Authorization', `Bearer ${a.token}`)
        .expect(200);
      expect(list.body).toHaveLength(1);
    });
  });
});
