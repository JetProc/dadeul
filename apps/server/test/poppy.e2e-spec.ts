import { constants, generateKeyPairSync, type KeyObject, randomUUID, sign } from 'node:crypto';
import request from 'supertest';
import { sha256 } from '../src/auth/crypto.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  type CimdFixture,
  connectAgent,
  createTestApp,
  decide,
  FakeClock,
  hasDatabase,
  pkcePair,
  rpcResult,
  signIn,
  startCimdFixture,
  TEST_REDIRECT_URI,
  type TestApp,
} from './helpers.js';

const ISSUER = 'https://company.example';
const MCP = `${ISSUER}/mcp`;
const ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';
const headers = {
  Host: 'company.example',
  Accept: 'application/json, text/event-stream',
  'Content-Type': 'application/json',
  'MCP-Protocol-Version': '2025-11-25',
};
const listTools = { jsonrpc: '2.0', id: 1, method: 'tools/list' };

function jwt(
  alg: 'ES256' | 'PS384',
  key: KeyObject,
  header: Record<string, unknown>,
  claims: Record<string, unknown>,
) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload = `${encode({ alg, ...header })}.${encode(claims)}`;
  const signature =
    alg === 'ES256'
      ? sign('sha256', Buffer.from(payload), { key, dsaEncoding: 'ieee-p1363' })
      : sign('sha384', Buffer.from(payload), {
          key,
          padding: constants.RSA_PKCS1_PSS_PADDING,
          saltLength: 48,
        });
  return `${payload}.${signature.toString('base64url')}`;
}

describe.skipIf(!hasDatabase)('Poppy 1.0 Company', () => {
  const clock = new FakeClock();
  const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const delegated = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const delegatedJwk = delegated.publicKey.export({ format: 'jwk' });
  const { crv, kty, x, y } = delegatedJwk;
  const thumbprint = sha256(JSON.stringify({ crv, kty, x, y }));
  const seconds = () => Math.floor(clock.now().getTime() / 1000);
  let t: TestApp;
  let fx: CimdFixture;
  let agentId: string;
  let otherId: string;
  const http = () => request(t.app.getHttpServer());
  const token = (form: Record<string, string>) =>
    http().post('/oauth/token').type('form').send(form);
  const callMcp = (
    session: string,
    access?: string,
    version = '1.0',
    body: Record<string, unknown> = listTools,
    path = '/mcp?ordinary=value',
  ) => {
    const call = http().post(path).set(headers).set('Poppy-Session', session);
    if (version) call.set('Poppy-Version', version);
    if (access) call.set('Authorization', `Bearer ${access}`);
    return call.send(body);
  };
  function assertion(
    overrides: Record<string, unknown> = {},
    alg: 'ES256' | 'PS384' = 'ES256',
    clientId = agentId,
  ) {
    return {
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: jwt(
        alg,
        (alg === 'ES256' ? ec : rsa).privateKey,
        { kid: alg },
        {
          iss: clientId,
          sub: clientId,
          aud: ISSUER,
          iat: seconds(),
          exp: seconds() + 300,
          jti: randomUUID(),
          ...overrides,
        },
      ),
    };
  }
  function delegation(
    claims: Record<string, unknown> = {},
    header: Record<string, unknown> = {},
    alg: 'ES256' | 'PS384' = 'PS384',
    clientId = agentId,
  ) {
    return jwt(
      alg,
      (alg === 'ES256' ? ec : rsa).privateKey,
      {
        typ: 'poppy-delegation+jwt',
        kid: alg,
        ...header,
      },
      {
        iss: clientId,
        iat: seconds() - 10,
        exp: seconds() + 600,
        jti: randomUUID(),
        cnf: { jwk: delegatedJwk },
        ...claims,
      },
    );
  }
  function proof(
    access?: string,
    claims: Record<string, unknown> = {},
    header: Record<string, unknown> = {},
    clientId = agentId,
  ) {
    return jwt(
      'ES256',
      delegated.privateKey,
      {
        typ: 'poppy-session+jwt',
        kid: thumbprint,
        poppy_dlg: delegation({}, {}, 'PS384', clientId),
        ...header,
      },
      {
        iss: clientId,
        aud: ISSUER,
        sid: 'opaque-session-id',
        sub: 'pairwise-user-id',
        htm: 'POST',
        htu: MCP,
        iat: seconds(),
        jti: randomUUID(),
        ath: access ? sha256(access) : undefined,
        ...claims,
      },
    );
  }
  function authorization(clientId: string, challenge: string, resource?: string) {
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: TEST_REDIRECT_URI.replace('33418', '33419'),
      response_type: 'code',
      scope: 'rooms:read cards:write',
      state: 'test-state',
      prompt: 'consent',
      code_challenge_method: 'S256',
      code_challenge: challenge,
    });
    if (resource) params.set('resource', resource);
    return params;
  }
  async function approve(
    userToken: string,
    clientId = agentId,
    resource?: string,
    replaceId?: string,
  ): Promise<Record<string, string>> {
    const pair = pkcePair();
    const params = authorization(clientId, pair.challenge, resource);
    const approved =
      replaceId === undefined
        ? await decide(t, userToken, params.toString(), true)
        : new URL(
            (
              await http()
                .post('/oauth/authorize/decision')
                .set('Authorization', `Bearer ${userToken}`)
                .send({ request: params.toString(), approve: true, replace_id: replaceId })
                .expect(200)
            ).body.redirect_to,
          );
    expect(approved.searchParams.get('iss')).toBe(ISSUER);
    expect(approved.searchParams.get('state')).toBe('test-state');
    expect(approved.port).toBe('33419');
    const code = approved.searchParams.get('code');
    if (!code) throw new Error('Expected an authorization code');
    return {
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      code_verifier: pair.verifier,
      redirect_uri: params.get('redirect_uri') ?? '',
    };
  }

  beforeAll(async () => {
    fx = await startCimdFixture();
    t = await createTestApp(undefined, { clock, cimd: fx.options });
    process.env.PUBLIC_BASE_URL = ISSUER;
    agentId = `${fx.base}/poppy.json`;
    otherId = `${fx.base}/other.json`;
    for (const id of [agentId, otherId]) {
      fx.routes.set(new URL(id).pathname, {
        body: JSON.stringify({
          client_id: id,
          client_name: 'ChatGPT',
          redirect_uris: [TEST_REDIRECT_URI],
          token_endpoint_auth_method: 'private_key_jwt',
          jwks_uri: `${fx.base}/keys.json`,
        }),
      });
    }
    fx.routes.set('/keys.json', {
      body: JSON.stringify({
        keys: [
          { ...ec.publicKey.export({ format: 'jwk' }), alg: 'ES256', kid: 'ES256' },
          { ...rsa.publicKey.export({ format: 'jwk' }), alg: 'PS384', kid: 'PS384' },
        ],
      }),
    });
  });
  afterAll(async () => {
    await t.app.close();
    await fx.close();
  });

  it('links discovery to the Company issuer and the MCP resource at their respective URLs', async () => {
    const get = (path: string) => http().get(path).set('Host', 'company.example').expect(200);
    const discovery = await get('/.well-known/poppy.json');
    expect(discovery.body).toEqual({
      protocol_version: '1.0',
      organization: { name: '다들', domain: 'company.example' },
      auth: {
        issuer: ISSUER,
        scopes: expect.objectContaining({ 'rooms:read': expect.any(String) }),
      },
      apis: [{ type: 'mcp', url: MCP, description: expect.any(String) }],
    });
    const company = await get('/.well-known/oauth-protected-resource');
    const server = await get('/.well-known/oauth-authorization-server');
    const mcp = await get('/.well-known/oauth-protected-resource/mcp');
    expect(company.body.resource).toBe(ISSUER);
    expect(company.body.authorization_servers).toEqual([server.body.issuer]);
    expect(server.body.protected_resources).toEqual([ISSUER, MCP]);
    expect(server.body.token_endpoint_auth_signing_alg_values_supported).toEqual([
      'RS256',
      'ES256',
      'PS384',
    ]);
    expect(mcp.body.resource).toBe(discovery.body.apis[0].url);
    expect(mcp.body.authorization_servers).toEqual([server.body.issuer]);
    await http().get('/.well-known/poppy.json').set('Host', 'other.example').expect(404);
  });

  it('returns issuer on denial, rejects missing scopes and enforces redirect URI matching', async () => {
    const user = await signIn(t);
    const params = authorization(agentId, pkcePair().challenge);
    const denied = await decide(t, user.token, params.toString(), false);
    expect(denied.searchParams.get('error')).toBe('access_denied');
    expect(denied.searchParams.get('iss')).toBe(ISSUER);

    params.delete('scope');
    const badScope = await decide(t, user.token, params.toString(), true);
    expect(badScope.searchParams.get('error')).toBe('invalid_scope');
    params.set('scope', 'rooms:read');
    params.set('redirect_uri', 'http://127.0.0.1:33419/other');
    await http().get(`/oauth/authorize?${params}`).expect(400);
  });

  it('keeps the old connection through failed exchange, binds scopes and resources, and revokes', async () => {
    const user = await signIn(t);
    const old = await connectAgent({ ...t, url: ISSUER }, user.token, {
      clientId: await legacyClient(),
    });
    const form = await approve(user.token);
    const valid = assertion();
    const exchange = { ...form, resource: MCP };
    await token(exchange).expect(400, { error: 'invalid_client' });
    // iat is pinned with exp: a second passing in between would make the lifetime a valid 300s.
    const issuedAt = seconds();
    for (const override of [
      { aud: `${ISSUER}/oauth/token` },
      { aud: [ISSUER] },
      { iat: undefined },
      { iat: issuedAt, exp: issuedAt + 301 },
      { exp: seconds() - 1 },
      { sub: otherId },
    ]) {
      await token({ ...exchange, ...assertion(override) }).expect(400, { error: 'invalid_client' });
    }
    await token({ ...exchange, ...assertion(), resource: 'https://other.example/mcp' }).expect(
      400,
      { error: 'invalid_target' },
    );
    await token({ ...exchange, ...assertion(), code_verifier: 'A'.repeat(43) }).expect(400, {
      error: 'invalid_grant',
    });
    await http()
      .post('/mcp')
      .set(headers)
      .set('Authorization', `Bearer ${old.access}`)
      .send(listTools)
      .expect(200);

    const issued = (await token({ ...exchange, ...valid }).expect(200)).body;
    expect(issued.scope).toBe('rooms:read cards:write');
    const tools = rpcResult(
      await callMcp(proof(issued.access_token), issued.access_token, '1.1').expect(200),
    );
    expect(tools.result).toMatchObject({
      tools: expect.arrayContaining([
        expect.objectContaining({ name: 'room.read' }),
        expect.objectContaining({ name: 'card.update' }),
      ]),
    });
    await http()
      .post('/mcp')
      .set(headers)
      .set('Authorization', `Bearer ${old.access}`)
      .send(listTools)
      .expect(401);
    const grant = await t.app
      .get(PrismaService)
      .agentGrant.findUnique({ where: { userId: user.userId } });
    expect(grant?.externalAccountId).toBeNull();

    const refresh = { grant_type: 'refresh_token', refresh_token: issued.refresh_token };
    await token({ ...refresh, ...valid }).expect(400, { error: 'invalid_client' });
    await token({ ...refresh, ...assertion(), resource: MCP, scope: 'rooms:write' }).expect(400, {
      error: 'invalid_scope',
    });
    const narrowed = (
      await token({
        ...refresh,
        ...assertion({}, 'PS384'),
        resource: MCP,
        scope: 'rooms:read',
      }).expect(200)
    ).body;
    expect(narrowed.scope).toBe('rooms:read');
    const card = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'card.update' } };
    await callMcp(proof(narrowed.access_token), narrowed.access_token, '1.0', card).expect(403, {
      error: 'insufficient_scope',
    });
    await callMcp(
      proof(narrowed.access_token, { htu: `${MCP}/` }),
      narrowed.access_token,
      '1.0',
      listTools,
      '/mcp/',
    ).expect(400, { error: 'invalid_session' });
    await http()
      .get('/agent/whoami')
      .set('Authorization', `Bearer ${narrowed.access_token}`)
      .expect(401);
    await http()
      .post('/mcp')
      .set(headers)
      .set('Authorization', `Bearer ${narrowed.access_token}`)
      .send(listTools)
      .expect(400, { error: 'invalid_session' });

    const firstRevoke = { token: issued.refresh_token, token_type_hint: 'refresh_token' };
    await http()
      .post('/oauth/revoke')
      .type('form')
      .send({ ...firstRevoke, ...assertion() })
      .expect(200);
    await callMcp(proof(narrowed.access_token), narrowed.access_token).expect(200);
    await http()
      .post('/oauth/revoke')
      .type('form')
      .send({
        token: narrowed.refresh_token,
        ...assertion({ aud: `${ISSUER}/oauth/token` }),
      })
      .expect(400, { error: 'invalid_client' });
    await callMcp(proof(narrowed.access_token), narrowed.access_token).expect(200);
    await http()
      .post('/oauth/revoke')
      .type('form')
      .send({
        token: narrowed.refresh_token,
        token_type_hint: 'refresh_token',
        ...assertion({}, 'PS384'),
      })
      .expect(200);
    await callMcp(proof(narrowed.access_token), narrowed.access_token).expect(401);
  });

  it('exchanges for the default resource, then refreshes for MCP only when the grant permits it', async () => {
    const user = await signIn(t);
    const issued = (await token({ ...(await approve(user.token)), ...assertion() }).expect(200))
      .body;
    await callMcp(proof(issued.access_token), issued.access_token).expect(401, {
      error: 'invalid_token',
    });
    const refresh = { grant_type: 'refresh_token', refresh_token: issued.refresh_token };
    const mcp = (await token({ ...refresh, ...assertion(), resource: MCP }).expect(200)).body;
    await callMcp(proof(mcp.access_token), mcp.access_token).expect(200);

    const restricted = await approve(user.token, agentId, MCP);
    await token({ ...restricted, ...assertion() }).expect(400, { error: 'invalid_target' });
    await token({ ...restricted, ...assertion(), resource: MCP }).expect(200);
  });

  it('rechecks the confirmed incumbent before a Poppy provider switch', async () => {
    const user = await signIn(t);
    const claude = await legacyClient('Claude');
    const connectClaude = () =>
      connectAgent({ ...t, url: ISSUER }, user.token, { clientId: claude });
    const params = authorization(agentId, pkcePair().challenge);
    const incumbent = async () => {
      const details = await http()
        .get(`/oauth/authorize/request?${params}`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);
      expect(details.body.replace_id).toEqual(expect.any(String));
      return details.body.replace_id as string;
    };
    await connectClaude();
    await http()
      .post('/oauth/authorize/decision')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ request: params.toString(), approve: true })
      .expect(409);
    const stale = await approve(user.token, agentId, undefined, await incumbent());
    const current = await connectClaude();
    await token({ ...stale, ...assertion(), resource: MCP }).expect(400, {
      error: 'invalid_grant',
    });
    await http()
      .post('/mcp')
      .set(headers)
      .set('Authorization', `Bearer ${current.access}`)
      .send(listTools)
      .expect(200);
    const confirmed = await approve(user.token, agentId, undefined, await incumbent());
    await token({ ...confirmed, ...assertion(), resource: MCP }).expect(200);
    await http()
      .post('/mcp')
      .set(headers)
      .set('Authorization', `Bearer ${current.access}`)
      .send(listTools)
      .expect(401);
  });

  it('verifies both delegation algorithms and rejects malformed, stale, mismatched, or unbound requests', async () => {
    const user = await signIn(t);
    const granted = (
      await token({
        ...(await approve(user.token, otherId)),
        ...assertion({}, 'ES256', otherId),
        resource: MCP,
      }).expect(200)
    ).body;
    await callMcp(proof()).expect(401, { error: 'unauthorized' });
    await callMcp(proof(undefined, {}, { poppy_dlg: delegation({}, {}, 'ES256') })).expect(401, {
      error: 'unauthorized',
    });
    await callMcp(proof(undefined, { htu: 'https://COMPANY.example:443/mcp' })).expect(401, {
      error: 'unauthorized',
    });
    await callMcp(proof(granted.access_token, {}, {}, otherId), granted.access_token).expect(200);

    for (const invalid of [
      proof(granted.access_token),
      proof(undefined, {}, {}, otherId),
      proof(granted.access_token, { ath: 'wrong' }, {}, otherId),
    ]) {
      await callMcp(invalid, granted.access_token).expect(400, { error: 'invalid_session' });
    }
    for (const invalid of [
      proof(undefined, { htm: 'GET' }),
      proof(undefined, { htu: `${ISSUER}/agent/whoami` }),
      proof(undefined, { htu: `${MCP}?different=true` }),
      proof(undefined, { aud: [ISSUER] }),
      proof(undefined, { iat: seconds() - 61 }),
      proof(undefined, { iat: seconds() + 60 }),
      proof(undefined, { ath: 'unexpected' }),
      proof(undefined, {}, { typ: 'JWT' }),
      proof(undefined, {}, { kid: 'wrong-thumbprint' }),
      proof(undefined, {}, { poppy_dlg: undefined }),
      proof(undefined, {}, { poppy_dlg: delegation({ iss: otherId }) }),
      proof(undefined, {}, { poppy_dlg: delegation({ exp: seconds() - 1 }) }),
      proof(undefined, {}, { poppy_dlg: delegation({ exp: seconds() + 25 * 3600 }) }),
      proof(
        undefined,
        {},
        {
          poppy_dlg: delegation({
            cnf: {
              jwk: delegated.privateKey.export({ format: 'jwk' }),
            },
          }),
        },
      ),
      proof(undefined, {}, { poppy_dlg: delegation({}, { kid: 'missing' }) }),
      proof(undefined, {}, { poppy_dlg: delegation({}, { typ: 'JWT' }) }),
      `${proof()}AA`,
    ]) {
      await callMcp(invalid).expect(400, { error: 'invalid_session' });
    }
    await callMcp(proof(), undefined, '').expect(400, { error: 'version_unsupported' });
    await callMcp(proof(), undefined, '2.0').expect(400, { error: 'version_unsupported' });
  });

  async function legacyClient(name = 'ChatGPT'): Promise<string> {
    const res = await http()
      .post('/oauth/register')
      .send({
        client_name: name,
        redirect_uris: [TEST_REDIRECT_URI],
        token_endpoint_auth_method: 'none',
      })
      .expect(201);
    return res.body.client_id;
  }
});
