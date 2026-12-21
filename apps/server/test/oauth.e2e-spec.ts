import { generateKeyPairSync, sign } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { ClientsService } from '../src/oauth/clients.service.js';
import { ConnectionConflict, TokensService } from '../src/oauth/tokens.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  authorizeQuery,
  bindRoomsForUser,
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
      for (const suffix of ['', '/mcp']) {
        const res = await http().get(`/.well-known/oauth-protected-resource${suffix}`).expect(200);
        expect(res.body).toEqual({
          resource: `${t.url}${suffix}`,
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
        token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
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
      const a = await signIn(t, undefined, '가나', { connected: false });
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
      expect(details.body).toMatchObject({
        provider: 'claude',
        provider_name: 'Claude',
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

    it('FR-003a keeps a once-connected registration after disconnect, until 90 days unused', async () => {
      const a = await signIn(t, undefined, '가나', { connected: false });
      const tokens = await connectAgent(t, a.token);
      const prisma = t.app.get(PrismaService);
      const client = await prisma.oAuthClient.findUniqueOrThrow({
        where: { clientId: tokens.clientId },
      });
      expect(client.lastUsedAt).not.toBeNull();
      await prisma.agentGrant.deleteMany({ where: { clientId: client.id } });
      await prisma.oAuthClient.update({
        where: { id: client.id },
        data: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) },
      });
      const purge = async () => {
        const real = await createTestApp();
        try {
          await real.app.get(ClientsService).purgeUnused();
        } finally {
          await real.app.close();
          process.env.PUBLIC_BASE_URL = t.url;
        }
      };
      await purge();
      expect(await prisma.oAuthClient.count({ where: { id: client.id } })).toBe(1);

      // The app reuses its old client_id: the consent page opens without registering again.
      const { challenge } = pkcePair();
      await http()
        .get(`/oauth/authorize/request?${authorizeQuery(t, tokens.clientId, challenge)}`)
        .set('Authorization', `Bearer ${a.token}`)
        .expect(200);

      await prisma.oAuthClient.update({
        where: { id: client.id },
        data: { lastUsedAt: new Date(Date.now() - 91 * 24 * 60 * 60 * 1000) },
      });
      await purge();
      expect(await prisma.oAuthClient.count({ where: { id: client.id } })).toBe(0);
    });

    it('FR-003a refreshing tokens marks the client as used', async () => {
      const a = await signIn(t, undefined, '가나', { connected: false });
      const tokens = await connectAgent(t, a.token);
      const prisma = t.app.get(PrismaService);
      const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
      await prisma.oAuthClient.update({
        where: { clientId: tokens.clientId },
        data: { lastUsedAt: old },
      });
      await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh,
        resource: `${t.url}/mcp`,
        client_id: tokens.clientId,
      }).expect(200);
      const after = await prisma.oAuthClient.findUniqueOrThrow({
        where: { clientId: tokens.clientId },
      });
      expect(after.lastUsedAt?.getTime()).toBeGreaterThan(old.getTime());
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

  describe('FR-003b unknown clients', () => {
    const captureWarnings = async (run: () => Promise<void>) => {
      const lines: string[] = [];
      const spy = vi.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
        lines.push(String(message));
      });
      try {
        await run();
      } finally {
        spy.mockRestore();
      }
      return lines.join('\n');
    };
    const ADVICE =
      '다들 연결이 오래돼 다시 추가가 필요해요. AI 앱에서 다들 연결을 지우고 다시 추가해 주세요.';

    it('a forgotten DCR client_id gets the one-sentence advice, no redirect, and a short log', async () => {
      const { challenge } = pkcePair();
      const gone = 'dcr_forgottenclientid1234';
      let res!: request.Response;
      const log = await captureWarnings(async () => {
        res = await http()
          .get(`/oauth/authorize?${authorizeQuery(t, gone, challenge)}`)
          .expect(400);
      });
      expect(res.text).toBe(ADVICE);
      expect(res.headers.location).toBeUndefined();
      expect(log).toContain('invalid_client kind=dcr id=dcr_forg');
      expect(log).not.toContain(gone);
      expect(log).not.toContain(challenge);
    });

    it('a failing CIMD document logs its host and reason but not the path', async () => {
      const { challenge } = pkcePair();
      const id = `${fx.base}/secret-path/missing.json`;
      fx.routes.set('/secret-path/missing.json', { body: 'not json' });
      let res!: request.Response;
      const log = await captureWarnings(async () => {
        res = await http()
          .get(`/oauth/authorize?${authorizeQuery(t, id, challenge)}`)
          .expect(400);
      });
      expect(res.text).toBe('AI 앱의 연결 설정을 확인할 수 없어요. 앱 관리자에게 문의해 주세요.');
      expect(log).toMatch(/invalid_client kind=cimd host=\S+ reason=\w+/);
      expect(log).not.toContain('secret-path');
    });

    it('a missing or unrecognized client_id is logged by kind only', async () => {
      const { challenge } = pkcePair();
      const log = await captureWarnings(async () => {
        await http()
          .get(`/oauth/authorize?${authorizeQuery(t, 'weird-id-xyz', challenge)}`)
          .expect(400);
        await http().get('/oauth/authorize?response_type=code').expect(400);
      });
      expect(log).toContain('invalid_client kind=unrecognized');
      expect(log).toContain('invalid_client kind=missing');
      expect(log).not.toContain('weird-id-xyz');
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
      const a = await signIn(t, undefined, '가나', { connected: false });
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

    it('defaults an omitted target only for the configured ChatGPT DCR callback', async () => {
      const callback = 'https://chatgpt.com/connector/oauth/_directoryTest';
      const clientId = await registerAgent(t, [callback], 'ChatGPT');
      const { challenge, verifier } = pkcePair();
      const user = await signIn(t, undefined, undefined, { connected: false });
      const query = new URLSearchParams(
        authorizeQuery(t, clientId, challenge, { redirect_uri: callback }),
      );
      query.delete('resource');
      const check = async (params: URLSearchParams, expected: string) => {
        const redirect = await decide(t, user.token, params.toString(), true);
        expect(redirect.searchParams.get('error')).toBe(expected);
        expect(redirect.searchParams.has('code')).toBe(false);
      };
      try {
        vi.stubEnv('CHATGPT_DIRECTORY_CALLBACK', '');
        await check(query, 'invalid_target');
        vi.stubEnv('CHATGPT_DIRECTORY_CALLBACK', callback);
        const redirect = await http().get(`/oauth/authorize?${query}`).expect(302);
        expect(new URL(redirect.headers.location ?? '').pathname).toBe('/connect-agent');
        for (const resource of ['', 'https://other.example/mcp']) {
          const wrong = new URLSearchParams(query);
          wrong.set('resource', resource);
          await check(wrong, 'invalid_target');
        }
        const repeated = new URLSearchParams(query);
        repeated.append('resource', t.url + '/mcp');
        repeated.append('resource', t.url + '/mcp');
        await check(repeated, 'invalid_target');
        const missingPkce = new URLSearchParams(query);
        missingPkce.delete('code_challenge');
        await check(missingPkce, 'invalid_request');
        const mismatch = new URLSearchParams(query);
        mismatch.set('redirect_uri', callback + 'x');
        await http().get(`/oauth/authorize?${mismatch}`).expect(400);
        const impostor = new URLSearchParams(query);
        impostor.set('client_id', await registerAgent(t, [TEST_REDIRECT_URI], 'ChatGPT'));
        impostor.set('redirect_uri', TEST_REDIRECT_URI);
        await check(impostor, 'invalid_target');
        const approved = await decide(t, user.token, query.toString(), true);
        expect(approved.searchParams.get('code')).toBeTruthy();
        const exchange = (overrides: Record<string, string | undefined>) =>
          http()
            .post('/oauth/token')
            .type('form')
            .send({
              grant_type: 'authorization_code',
              client_id: clientId,
              redirect_uri: callback,
              code: approved.searchParams.get('code'),
              code_verifier: verifier,
              ...overrides,
            });
        for (const invalid of [
          { client_id: undefined },
          { client_id: 'other' },
          { redirect_uri: TEST_REDIRECT_URI },
          { code_verifier: 'bad' },
          { resource: '' },
          { resource: 'https://other.example/mcp' },
        ])
          await exchange(invalid).expect(400);
        vi.stubEnv('CHATGPT_DIRECTORY_CALLBACK', '');
        await exchange({}).expect(400);
        vi.stubEnv('CHATGPT_DIRECTORY_CALLBACK', callback);
        await exchange({}).expect(200);
        await exchange({}).expect(400);
      } finally {
        vi.unstubAllEnvs();
      }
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
    it('authenticates a signed CIMD client before code exchange or refresh rotation', async () => {
      const clientId = `${fx.base}/signed.json`;
      const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
      const keys = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'fixture' }] };
      fx.routes.set('/signed.json', {
        body: JSON.stringify({
          client_id: clientId,
          client_name: 'ChatGPT',
          redirect_uris: [TEST_REDIRECT_URI],
          token_endpoint_auth_method: 'private_key_jwt',
          jwks_uri: `${fx.base}/keys.json`,
          grant_types: [
            'authorization_code',
            'refresh_token',
            'urn:ietf:params:oauth:grant-type:jwt-bearer',
          ],
        }),
      });
      const user = await signIn(t, undefined, '서명', { connected: false });
      const pair = pkcePair();
      const back = await decide(t, user.token, authorizeQuery(t, clientId, pair.challenge), true);
      const exchange = {
        grant_type: 'authorization_code',
        code: back.searchParams.get('code') ?? '',
        code_verifier: pair.verifier,
        client_id: clientId,
        redirect_uri: TEST_REDIRECT_URI,
        resource: `${t.url}/mcp`,
      };
      const assertion = (jti: string, extra: Record<string, unknown> = {}) => {
        const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
        const payload =
          encode({ alg: 'RS256', kid: 'fixture' }) +
          '.' +
          encode({
            iss: clientId,
            sub: clientId,
            aud: `${t.url}/oauth/token`,
            exp: Math.floor(clock.now().getTime() / 1000) + 120,
            jti,
            ...extra,
          });
        return {
          client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
          client_assertion:
            payload +
            '.' +
            sign('RSA-SHA256', Buffer.from(payload), privateKey).toString('base64url'),
        };
      };
      const invalid = (body: Record<string, string>) =>
        tokenRequest(body).expect(400, { error: 'invalid_client' });
      await invalid(exchange);
      const valid = assertion('exchange');
      await invalid({ ...exchange, ...valid });
      fx.routes.set('/keys.json', { body: JSON.stringify(keys) });
      await invalid({ ...exchange, ...assertion('expired', { exp: 1 }) });
      await invalid({ ...exchange, ...assertion('wrong', { aud: 'https://other.example' }) });
      await invalid({ ...exchange, ...valid, client_assertion: `${valid.client_assertion}AA` });
      const ok = await tokenRequest({ ...exchange, ...valid }).expect(200);
      const refresh = { grant_type: 'refresh_token', refresh_token: ok.body.refresh_token };
      await invalid(refresh);
      await invalid({ ...refresh, ...valid });
      await tokenRequest({ ...refresh, ...assertion('rotate') }).expect(200);
    });

    it('exchanges a code once with the right verifier, redirect URI and resource', async () => {
      const a = await signIn(t, undefined, '가나', { connected: false });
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
      const a = await signIn(t, undefined, '가나', { connected: false });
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
      const a = await signIn(t, undefined, '가나', { connected: false });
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
      const a = await signIn(t, undefined, '가나', { connected: false });
      const tokens = await connectAgent(t, a.token);
      const list = await http()
        .get('/agent-connections')
        .set('Authorization', `Bearer ${a.token}`)
        .expect(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0]).toMatchObject({ provider: 'claude', provider_name: 'Claude' });

      const b = await signIn(t, undefined, '다라', { connected: false });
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
      const a = await signIn(t, undefined, '가나', { connected: false });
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
      await bindRoomsForUser(t, a.userId, [rooms.shared, rooms.onlyA]);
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
      const a = await signIn(t, undefined, '가나', { connected: false });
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
      const a = await signIn(t, undefined, '가나', { connected: false });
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

    it('reconnecting the same client replaces the earlier connection as soon as it is approved (022 FR-001)', async () => {
      const a = await signIn(t, undefined, '가나', { connected: false });
      const first = await connectAgent(t, a.token);
      await decide(t, a.token, authorizeQuery(t, first.clientId, pkcePair().challenge), true);
      await callMcp(first.access).expect(401);
      const second = await connectAgent(t, a.token, { clientId: first.clientId });
      await callMcp(second.access).expect(200);
      const list = await http()
        .get('/agent-connections')
        .set('Authorization', `Bearer ${a.token}`)
        .expect(200);
      expect(list.body).toHaveLength(1);
    });
  });

  describe('spec 022 AI connection policy', () => {
    const prisma = () => t.app.get(PrismaService);
    const grantsOf = (userId: string) => prisma().agentGrant.findMany({ where: { userId } });
    /** Approve on the consent page; returns the response (200 with a code, or a refusal). */
    const approve = (sessionToken: string, clientId: string, replaceId?: string) =>
      http()
        .post('/oauth/authorize/decision')
        .set('Authorization', `Bearer ${sessionToken}`)
        .send({
          request: authorizeQuery(t, clientId, pkcePair().challenge),
          approve: true,
          replace_id: replaceId,
        });
    const consent = (sessionToken: string, clientId: string) =>
      http()
        .get(`/oauth/authorize/request?${authorizeQuery(t, clientId, pkcePair().challenge)}`)
        .set('Authorization', `Bearer ${sessionToken}`);

    it('US1.1 approving with Claude creates one claude connection (US2.2: no external id)', async () => {
      const a = await signIn(t, undefined, '가나', { connected: false });
      await connectAgent(t, a.token);
      const grants = await grantsOf(a.userId);
      expect(grants).toHaveLength(1);
      expect(grants[0]).toMatchObject({
        provider: 'claude',
        transport: 'mcp_oauth',
        externalAccountId: null,
        lastUsedAt: null,
      });
    });

    it('US1.2 reconnecting with Claude rejects the old access and refresh tokens at once', async () => {
      const a = await signIn(t, undefined, '가나', { connected: false });
      const first = await connectAgent(t, a.token);
      const second = await connectAgent(t, a.token);
      await callMcp(first.access).expect(401);
      await tokenRequest({ grant_type: 'refresh_token', refresh_token: first.refresh }).expect(400);
      await callMcp(second.access).expect(200);
      expect(await grantsOf(a.userId)).toHaveLength(1);
    });

    it('US1.3 a ChatGPT approval is refused while Claude is connected; Claude keeps working', async () => {
      const a = await signIn(t, undefined, '가나', { connected: false });
      const claude = await connectAgent(t, a.token);
      const chatgpt = await registerAgent(t, [TEST_REDIRECT_URI], 'ChatGPT 시험');
      const details = await consent(a.token, chatgpt).expect(200);
      expect(details.body).toMatchObject({
        blocked: null,
        replace_notice: '지금 연결된 Claude를 끊고 ChatGPT로 바꿀까요?',
      });
      await approve(a.token, chatgpt).expect(409);
      await approve(a.token, chatgpt, 'obsolete').expect(409);
      await callMcp(claude.access).expect(200);
      await approve(a.token, chatgpt, details.body.replace_id).expect(200);
      await callMcp(claude.access).expect(401);
      await tokenRequest({ grant_type: 'refresh_token', refresh_token: claude.refresh }).expect(
        400,
      );
      expect((await grantsOf(a.userId)).map((g) => g.provider)).toEqual(['chatgpt']);
    });

    it('US1.5 Claude on the web, Duet and Claude Code are all claude and replace each other', async () => {
      const a = await signIn(t, undefined, '가나', { connected: false });
      const web = await registerAgent(
        t,
        [TEST_REDIRECT_URI, 'https://claude.ai/api/mcp/auth_callback'],
        '웹 커넥터',
      );
      const duet = await registerAgent(t, [TEST_REDIRECT_URI], 'Duet');
      const code = await registerAgent(t, [TEST_REDIRECT_URI], 'Claude Code (dadeul)');
      const tokens = [];
      for (const clientId of [web, duet, code]) {
        tokens.push(await connectAgent(t, a.token, { clientId }));
        const grants = await grantsOf(a.userId);
        expect(grants).toHaveLength(1);
        expect(grants[0]?.provider).toBe('claude');
      }
      await callMcp(tokens[0]?.access ?? '').expect(401);
      await callMcp(tokens[1]?.access ?? '').expect(401);
      await callMcp(tokens[2]?.access ?? '').expect(200);
    });

    it('US1.4 two simultaneous approvals leave one connection; the loser cannot get tokens', async () => {
      const a = await signIn(t, undefined, '가나', { connected: false });
      const clientId = await registerAgent(t);
      const pairs = [pkcePair(), pkcePair()];
      const answers = await Promise.all(
        pairs.map((p) =>
          http()
            .post('/oauth/authorize/decision')
            .set('Authorization', `Bearer ${a.token}`)
            .send({ request: authorizeQuery(t, clientId, p.challenge), approve: true }),
        ),
      );
      expect(await grantsOf(a.userId)).toHaveLength(1);
      const exchanged = await Promise.all(
        answers.map((res, i) => {
          const code =
            res.status === 200 ? new URL(res.body.redirect_to).searchParams.get('code') : null;
          if (!code) return Promise.resolve(null);
          return tokenRequest({
            grant_type: 'authorization_code',
            code,
            code_verifier: pairs[i]?.verifier ?? '',
            redirect_uri: TEST_REDIRECT_URI,
            resource: `${t.url}/mcp`,
            client_id: clientId,
          });
        }),
      );
      const ok = exchanged.filter((r) => r?.status === 200);
      expect(ok).toHaveLength(1);
      expect(await grantsOf(a.userId)).toHaveLength(1);
    });

    it('edge case: a client whose provider cannot be told is refused and issues no code', async () => {
      const a = await signIn(t, undefined, '가나', { connected: false });
      const unknown = await registerAgent(t, [TEST_REDIRECT_URI], '알 수 없는 비서');
      expect((await consent(a.token, unknown).expect(400)).body).toMatchObject({
        error: 'unknown_provider',
      });
      expect((await approve(a.token, unknown).expect(400)).body).toMatchObject({
        error: 'unknown_provider',
      });
      expect(await grantsOf(a.userId)).toHaveLength(0);
    });

    it('US2.1 a verified external account is connected to one dadeul account only', async () => {
      const tokens = t.app.get(TokensService);
      const clientRowId = (
        await prisma().oAuthClient.findUniqueOrThrow({
          where: { clientId: await registerAgent(t, [TEST_REDIRECT_URI], 'ChatGPT 시험') },
        })
      ).id;
      const input = (userId: string) => ({
        userId,
        clientRowId,
        provider: 'chatgpt',
        scopes: ['rooms:read' as const],
        codeChallenge: pkcePair().challenge,
        redirectUri: TEST_REDIRECT_URI,
        resource: `${t.url}/mcp`,
      });
      const a = await signIn(t, undefined, '가나', { connected: false });
      const b = await signIn(t, undefined, '다라', { connected: false });
      // Unique per run so other runs' rows do not interfere.
      const ext = `ext-1-${Date.now()}-${Math.random()}`;
      await tokens.approve({ ...input(a.userId), externalAccountId: ext });
      const refused = tokens.approve({ ...input(b.userId), externalAccountId: ext });
      await expect(refused).rejects.toBeInstanceOf(ConnectionConflict);
      await expect(refused).rejects.toMatchObject({
        reason: 'external_account_connected',
        message:
          '이 외부 계정은 이미 다른 다들 계정에 연결되어 있습니다. 그 계정에서 먼저 해제하세요',
      });
      expect(await grantsOf(b.userId)).toHaveLength(0);
      expect((await grantsOf(a.userId))[0]?.externalAccountId).toBe(ext);
      // US2.3: the dadeul email and the external account are never compared.
      expect(a.email).not.toContain(ext);
      // A reconnects with the same external account: replaced, still one.
      await tokens.approve({ ...input(a.userId), externalAccountId: ext });
      expect(await grantsOf(a.userId)).toHaveLength(1);
    });

    it('US4.1, US4.2 the consent title names the account and Claude; reconnecting shows the notice', async () => {
      const email = `abcd-${Date.now()}@example.test`;
      const a = await signIn(t, email, '가나', { connected: false });
      const clientId = await registerAgent(t);
      const first = await consent(a.token, clientId).expect(200);
      expect(first.body).toMatchObject({
        title: '가나 계정에 Claude를 연결합니다',
        provider_name: 'Claude',
        account: { display_name: '가나', masked_email: `ab***@example.test` },
        replace_notice: null,
        blocked: null,
      });
      await connectAgent(t, a.token, { clientId });
      const again = await consent(a.token, clientId).expect(200);
      expect(again.body.replace_notice).toBe('기존 Claude 연결은 해제되고 새 연결로 바뀝니다');
      const text = JSON.stringify(again.body);
      // FR-011 and 013 FR-004a: no client or product names, no full email.
      expect(text).not.toMatch(/시험 에이전트|client_name|Claude Code|Claude 웹/);
      expect(text).not.toContain(email);
    });

    it('US4.3 the list shows provider, connection and last use, and disconnecting removes it', async () => {
      const a = await signIn(t, undefined, '가나', { connected: false });
      const tokens = await connectAgent(t, a.token);
      const list = async () =>
        (
          await http()
            .get('/agent-connections')
            .set('Authorization', `Bearer ${a.token}`)
            .expect(200)
        ).body;
      const [unused] = await list();
      expect(Object.keys(unused).sort()).toEqual(
        [
          'active',
          'created_at',
          'id',
          'last_used_at',
          'provider',
          'provider_name',
          'provider_verified',
          'scopes',
          'status',
          'transport',
        ].sort(),
      );
      expect(unused).toMatchObject({
        provider: 'claude',
        provider_name: 'Claude',
        transport: 'mcp_oauth',
        provider_verified: true,
        last_used_at: null,
        active: true,
        status: 'active',
      });
      await callMcp(tokens.access).expect(200);
      const [used] = await list();
      expect(used.last_used_at).toEqual(expect.any(String));
      expect(JSON.stringify(used)).not.toMatch(/시험 에이전트|127\.0\.0\.1/);
      await http()
        .delete(`/agent-connections/${used.id}`)
        .set('Authorization', `Bearer ${a.token}`)
        .expect(204);
      await callMcp(tokens.access).expect(401);
      expect(await list()).toEqual([]);
    });

    it('edge case: deleting the account deletes its connection and external account id', async () => {
      const a = await signIn(t, undefined, '가나', { connected: false });
      await connectAgent(t, a.token);
      await prisma().agentGrant.update({
        where: { userId: a.userId },
        data: { externalAccountId: `ext-del-${Date.now()}` },
      });
      await prisma().user.delete({ where: { id: a.userId } });
      expect(await grantsOf(a.userId)).toHaveLength(0);
    });

    it('FR-010 logs carry the provider but no external id, email or token', async () => {
      const lines: string[] = [];
      const spies = (['log', 'warn', 'error'] as const).map((level) =>
        vi.spyOn(Logger.prototype, level).mockImplementation((message: unknown) => {
          lines.push(String(message));
        }),
      );
      try {
        const email = `logcheck-${Date.now()}@example.test`;
        const a = await signIn(t, email, '가나', { connected: false });
        const ext = `ext-log-${Date.now()}`;
        const clientRowId = (
          await prisma().oAuthClient.findUniqueOrThrow({
            where: { clientId: await registerAgent(t) },
          })
        ).id;
        await t.app.get(TokensService).approve({
          userId: a.userId,
          clientRowId,
          provider: 'claude',
          externalAccountId: ext,
          scopes: ['rooms:read'],
          codeChallenge: pkcePair().challenge,
          redirectUri: TEST_REDIRECT_URI,
          resource: `${t.url}/mcp`,
        });
        const tokens = await connectAgent(t, a.token);
        await callMcp(tokens.access).expect(200);
        const all = lines.join('\n');
        expect(all).toContain('"provider":"claude"');
        for (const secret of [ext, email, tokens.access, tokens.refresh])
          expect(all).not.toContain(secret);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    });

    describe('US5 migrating existing connections', () => {
      const dir = join(import.meta.dirname, '../prisma/migrations');
      const migrations = readdirSync(dir)
        .filter((name) => /^\d+_/.test(name))
        .sort();
      const target = '20261220000300_ai_connection_policy';
      /** Split a migration into statements, keeping `DO $$ ... $$` blocks whole. */
      function statements(sql: string): string[] {
        const out: string[] = [];
        let current = '';
        let inBlock = false;
        for (const line of sql.split('\n')) {
          if (/^\s*--/.test(line) && !inBlock) continue;
          current += `${line}\n`;
          if ((line.match(/\$\$/g) ?? []).length % 2 === 1) inBlock = !inBlock;
          if (!inBlock && line.trimEnd().endsWith(';')) {
            out.push(current.trim());
            current = '';
          }
        }
        if (current.trim()) out.push(current.trim());
        return out;
      }
      const schema = `m022_${process.pid}_${Date.now()}`;
      async function run(names: string[]) {
        for (const name of names)
          for (const statement of statements(
            readFileSync(join(dir, name, 'migration.sql'), 'utf8'),
          ))
            await prisma().$transaction(async (tx) => {
              await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
              await tx.$executeRawUnsafe(statement);
            });
      }
      const q = async <T>(sql: string): Promise<T[]> =>
        prisma().$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
          return tx.$queryRawUnsafe<T[]>(sql);
        });

      beforeAll(async () => {
        await prisma().$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
        await run(migrations.filter((name) => name < target));
        await q(`
          WITH u AS (INSERT INTO users (id, display_name) VALUES ('u1', '가'), ('u2', '나'), ('u3', '다') RETURNING 1),
          c AS (INSERT INTO oauth_clients (id, kind, client_id, name, redirect_uris) VALUES
            ('c1', 'dcr', 'dcr_1', 'Claude', ARRAY['https://claude.ai/cb']),
            ('c2', 'dcr', 'dcr_2', 'Something else', ARRAY['https://other.example/cb']) RETURNING 1)
          SELECT (SELECT count(*) FROM u) + (SELECT count(*) FROM c) AS n`);
        await q(`
          WITH g AS (INSERT INTO agent_grants (id, user_id, client_id, scopes, created_at) VALUES
            ('g1', 'u1', 'c1', ARRAY['rooms:read'], '2026-12-01'),
            ('g2', 'u1', 'c2', ARRAY['rooms:read'], '2026-12-02'),
            ('g3', 'u1', 'c1', ARRAY['rooms:read'], '2026-11-30'),
            ('g4', 'u2', 'c2', ARRAY['rooms:read'], '2026-12-01')
            RETURNING 1)
          SELECT count(*) AS n FROM g`);
        await q(`
          WITH k AS (INSERT INTO oauth_tokens (id, token_hash, grant_id, kind, family_id, resource, expires_at) VALUES
            ('k1', 'h1', 'g1', 'access', 'f', 'r', '2027-01-01'),
            ('k2', 'h2', 'g2', 'access', 'f', 'r', '2027-01-01')
            RETURNING 1)
          SELECT count(*) AS n FROM k`);
        await run([target]);
      });
      afterAll(async () => {
        await prisma().$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      });

      type Row = {
        id: string;
        user_id: string;
        provider: string;
        external_account_id: string | null;
      };
      const rows = () =>
        q<Row>('SELECT id, user_id, provider, external_account_id FROM agent_grants ORDER BY id');

      it('US5.1 every connection gets a provider; ones that cannot be told become claude', async () => {
        for (const row of await rows()) expect(row.provider).toBe('claude');
      });

      it('US5.2 keeps only the newest connection per account and drops the rest with their tokens', async () => {
        expect((await rows()).map((r) => r.id)).toEqual(['g2', 'g4']);
        expect((await q<{ id: string }>('SELECT id FROM oauth_tokens')).map((r) => r.id)).toEqual([
          'k2',
        ]);
        await expect(
          q(
            `INSERT INTO agent_grants (id, user_id, client_id, provider, scopes) VALUES ('g5', 'u1', 'c1', 'claude', ARRAY['x']) RETURNING id`,
          ),
        ).rejects.toThrow();
      });

      it('US5.3 no external account ids afterwards, and applying it again changes nothing', async () => {
        const before = await rows();
        expect(before.every((r) => r.external_account_id === null)).toBe(true);
        await run([target]);
        expect(await rows()).toEqual(before);
      });
    });
  });
});
