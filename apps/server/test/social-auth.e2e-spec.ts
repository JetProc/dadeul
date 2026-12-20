import { generateKeyPairSync, sign } from 'node:crypto';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { SESSION_COOKIE } from '../src/auth/cookies.js';
import { sha256 } from '../src/auth/crypto.js';
import { MAX_ATTEMPTS, MAX_CODES_PER_HOUR } from '../src/auth/email-migration.service.js';
import { SmtpMailer } from '../src/auth/mailer.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { startRejectingSmtp } from './fake-smtp.js';
import {
  createTestApp,
  hasDatabase,
  pkcePair,
  signIn,
  signInConnected,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

const origin = 'http://localhost:5173';
const clientId = 'google-test-client';
const jwtKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signingKey = {
  ...jwtKeys.publicKey.export({ format: 'jwk' }),
  kid: 'test',
  alg: 'RS256',
  use: 'sig',
};
const b64 = (object: unknown) => Buffer.from(JSON.stringify(object)).toString('base64url');
const googleToken = (
  nonce: string,
  claims: Record<string, unknown> = {},
  validSignature = true,
) => {
  const data = [
    b64({ alg: 'RS256', kid: 'test' }),
    b64({
      iss: 'https://accounts.google.com',
      aud: clientId,
      exp: Math.floor(Date.now() / 1000) + 600,
      sub: 'google-test-user',
      nonce,
      ...claims,
    }),
  ].join('.');
  return (
    data +
    '.' +
    sign('RSA-SHA256', Buffer.from(validSignature ? data : 'invalid'), jwtKeys.privateKey).toString(
      'base64url',
    )
  );
};
const cookiesFrom = (res: { headers: Record<string, unknown> }) =>
  ((res.headers['set-cookie'] ?? []) as string[]).map((value) => value.split(';')[0]).join('; ');

function redirectLocation(res: { headers: { location?: string | undefined } }): URL {
  const value = res.headers.location;
  if (!value) throw new Error('Expected an HTTP redirect');
  return new URL(value);
}

describe.skipIf(!hasDatabase)('public social auth and email account migration', () => {
  let t: TestApp;
  let kakaoSubject: string;
  let nonce: string;
  let googleClaims: Record<string, unknown>;
  let googleSignatureValid: boolean;
  let profileEmail: string | undefined;

  const http = () => request(t.app.getHttpServer());
  const prisma = () => t.app.get(PrismaService);
  const webPost = (path: string) => http().post(path).set('Origin', origin);
  const setWindow = (start = Date.now() - 1000, end = Date.now() + 60_000) => {
    vi.stubEnv('EMAIL_MIGRATION_START_AT', new Date(start).toISOString());
    vi.stubEnv('PUBLIC_LAUNCH_AT', new Date(end).toISOString());
  };
  const start = async (
    provider: 'kakao' | 'google' = 'kakao',
    purpose = 'start',
    cookie = '',
    body = {},
  ) => {
    const result = await webPost(`/auth/${provider}/${purpose}`)
      .set('Cookie', cookie)
      .send(body)
      .expect(200);
    const url = new URL(result.body.url);
    const state = url.searchParams.get('state');
    nonce = url.searchParams.get('nonce') ?? '';
    expect(new URL(url.searchParams.get('redirect_uri') ?? '').pathname).toBe(
      `/api/auth/${provider}/callback`,
    );
    return { state, cookie: [cookie, cookiesFrom(result)].filter(Boolean).join('; ') };
  };
  const callback = (
    flow: { state: string | null; cookie: string },
    provider = 'kakao',
    query = {},
  ) =>
    http()
      .get(`/auth/${provider}/callback`)
      .set('Cookie', flow.cookie)
      .query({
        state: flow.state,
        code: 'fixture-code',
        ...query,
      });
  const migrationStart = (email: string) => webPost('/auth/migration/email/start').send({ email });
  const migrationVerify = (email: string, cookie: string, code = t.outbox.latestCode(email)) =>
    webPost('/auth/migration/email/verify').set('Cookie', cookie).send({ email, code });
  const proveEmail = async (email: string) => {
    const sent = await migrationStart(email).expect(204);
    return (
      cookiesFrom(await migrationVerify(email, cookiesFrom(sent)).expect(204))
        .split('; ')
        .find((cookie) => cookie.startsWith('dadeul_migration_proof=')) ?? ''
    );
  };
  const me = (cookie: string) => http().get('/auth/me').set('Cookie', cookie);

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.app.close();
  });

  beforeEach(() => {
    vi.stubEnv('KAKAO_CLIENT_ID', 'kakao-test-client');
    vi.stubEnv('KAKAO_CLIENT_SECRET', 'fixture-kakao');
    vi.stubEnv('GOOGLE_CLIENT_ID', clientId);
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'fixture-google');
    vi.stubEnv('WEB_ORIGINS', origin);
    vi.stubEnv('EMAIL_MIGRATION_START_AT', '');
    vi.stubEnv('PUBLIC_LAUNCH_AT', '');
    kakaoSubject = `${Date.now()}00001`;
    nonce = '';
    googleClaims = { sub: uniqueEmail('google-sub').split('@')[0] };
    googleSignatureValid = true;
    profileEmail = undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      switch (String(url)) {
        case 'https://kauth.kakao.com/oauth/token':
          return Response.json({ access_token: 'provider-fixture' });
        case 'https://kapi.kakao.com/v2/user/me':
          return new Response(
            `{"id":${kakaoSubject},"kakao_account":${JSON.stringify({ email: profileEmail })}}`,
          );
        case 'https://oauth2.googleapis.com/token':
          return Response.json({
            id_token: googleToken(nonce, googleClaims, googleSignatureValid),
          });
        case 'https://www.googleapis.com/oauth2/v3/certs':
          return Response.json({ keys: [signingKey] });
        default:
          return new Response(null, { status: 502 });
      }
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('disables email login and migration by default', async () => {
    const email = uniqueEmail();
    await http().post('/auth/email/start').send({ email }).expect(400);
    await http().post('/auth/email/verify').send({ email, code: '123456' }).expect(404);
    const legacy = await signIn(t);
    await http()
      .post('/auth/email/start')
      .set('Authorization', `Bearer ${legacy.token}`)
      .send({ email })
      .expect(400);
    await migrationStart(email).expect(404);
    await migrationVerify(email, '', '123456').expect(404);
    const options = await http().get('/auth/public-options').expect(200);
    expect(options.body).toEqual({ providers: ['kakao', 'google'], migration: false });
  });

  it('keeps reply references out of the login return URL and stored nextPath', async () => {
    const flow = await start('kakao', 'start', '', { next: '/r/secret-reply-ref?draft=leak' });
    const stored = await prisma().socialAuthFlow.findFirst({
      where: { stateHash: sha256(flow.state ?? '') },
    });
    expect(stored?.nextPath).toBe('/r');
    expect(JSON.stringify(stored)).not.toContain('secret-reply-ref');
    const result = await callback(flow).expect(303);
    const location = redirectLocation(result);
    expect(location.searchParams.get('next')).toBe('/r');
    expect(location.href).not.toContain('secret-reply-ref');
    expect(location.href).not.toContain('secret-reply-ref'.replace(/-/g, '%2D'));
    expect(location.href).not.toContain(encodeURIComponent('secret-reply-ref'));
    expect(decodeURIComponent(location.href)).not.toContain('secret-reply-ref');
  });

  it('uses provider and lossless subject only, retaining the same user on repeated sign-in', async () => {
    const existing = await signIn(t);
    profileEmail = existing.email;
    const kakao = await callback(await start()).expect(303);
    expect(kakao.headers['cache-control']).toBe('no-store');
    expect(kakao.headers['referrer-policy']).toBe('no-referrer');
    const user = (await me(cookiesFrom(kakao)).expect(200)).body;
    expect(user).toMatchObject({ email: null, displayName: null });
    expect(user.id).not.toBe(existing.userId);
    expect(
      await prisma().authIdentity.findUnique({
        where: { provider_subject: { provider: 'kakao', subject: kakaoSubject } },
      }),
    ).toMatchObject({ userId: user.id });
    const again = await callback(await start()).expect(303);
    expect((await me(cookiesFrom(again)).expect(200)).body.id).toBe(user.id);
    googleClaims = { sub: kakaoSubject, email: existing.email };
    const google = await callback(await start('google'), 'google').expect(303);
    expect((await me(cookiesFrom(google)).expect(200)).body.id).not.toBe(user.id);
  });

  it('checks the provider, browser, expiry and one-use state before any provider exchange', async () => {
    await http()
      .post('/auth/kakao/start')
      .set('Origin', 'https://foreign.example')
      .send({})
      .expect(403);
    const flow = await start();
    await callback({ ...flow, cookie: '' }).expect(401);
    await callback({ ...flow, cookie: flow.cookie.replace(/=[^;]+/, '=wrong') }).expect(401);
    await callback(flow, 'google').expect(401);
    const cancelled = await callback(flow, 'kakao', { error: 'access_denied' }).expect(303);
    expect(redirectLocation(cancelled).searchParams.get('social')).toBe('failed');
    await callback(flow).expect(401);
    const expired = await start();
    await prisma().socialAuthFlow.update({
      where: { stateHash: sha256(expired.state ?? '') },
      data: { expiresAt: new Date(0) },
    });
    await callback(expired).expect(401);
    expect(fetch).not.toHaveBeenCalled();
    expect(
      await prisma().authIdentity.count({ where: { provider: 'kakao', subject: kakaoSubject } }),
    ).toBe(0);
  });

  it('handles provider exchange failure without an identity or a session', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    vi.mocked(fetch).mockRejectedValueOnce(new Error('provider response contained private data'));
    const flow = await start();
    const result = await callback(flow).expect(303);
    expect(redirectLocation(result).searchParams.get('social')).toBe('failed');
    expect(cookiesFrom(result)).not.toContain(SESSION_COOKIE);
    expect(
      await prisma().authIdentity.count({ where: { provider: 'kakao', subject: kakaoSubject } }),
    ).toBe(0);
    await callback(flow).expect(401);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        event: 'social_auth.callback_failed',
        provider: 'kakao',
      }),
    );
  });

  it.each(['signature', 'iss', 'aud', 'exp', 'nonce'])(
    'rejects a Google token with invalid %s',
    async (field) => {
      googleSignatureValid = field !== 'signature';
      if (field !== 'signature') googleClaims[field] = field === 'exp' ? 1 : 'wrong';
      const result = await callback(await start('google'), 'google').expect(303);
      expect(redirectLocation(result).searchParams.get('social')).toBe('failed');
      expect(
        await prisma().authIdentity.count({
          where: { provider: 'google', subject: String(googleClaims.sub) },
        }),
      ).toBe(0);
      expect(cookiesFrom(result)).not.toContain(SESSION_COOKIE);
    },
  );

  it.each(['kakao', 'google'] as const)(
    'returns %s native sign-in using one S256 handoff',
    async (provider) => {
      const { challenge, verifier } = pkcePair();
      const result = await callback(
        await start(provider, 'start', '', { handoff: challenge }),
        provider,
      ).expect(303);
      const uri = redirectLocation(result);
      expect(uri.protocol).toBe('dadeul:');
      expect(uri.hostname).toBe('auth');
      expect(cookiesFrom(result)).not.toContain(SESSION_COOKIE);
      const code = uri.searchParams.get('code');
      const exchange = (codeVerifier: string) =>
        http().post('/auth/native/exchange').send({ code, codeVerifier });
      await exchange(pkcePair().verifier).expect(401);
      const session = await exchange(verifier).expect(200);
      await http().get('/auth/me').set('Authorization', `Bearer ${session.body.token}`).expect(200);
      await exchange(verifier).expect(401);
    },
  );

  it('serializes concurrent claims without transferring an owned identity', async () => {
    const a = await signIn(t);
    const b = await signIn(t);
    const cookieA = `${SESSION_COOKIE}=${a.token}`;
    const cookieB = `${SESSION_COOKIE}=${b.token}`;
    const differentSession = await start('kakao', 'link', cookieA);
    const mismatched = await callback({
      ...differentSession,
      cookie: differentSession.cookie.replace(cookieA, cookieB),
    }).expect(303);
    expect(redirectLocation(mismatched).searchParams.get('social')).toBe('failed');
    expect(fetch).not.toHaveBeenCalled();

    const flows = await Promise.all([
      start('kakao', 'link', cookieA),
      start('kakao', 'link', cookieB),
    ]);
    const results = await Promise.all(flows.map((flow) => callback(flow).expect(303)));
    const statuses = results.map((res) => redirectLocation(res).searchParams.get('social'));
    expect(statuses.sort()).toEqual(['failed', 'linked']);
    const rows = await prisma().authIdentity.findMany({
      where: { provider: 'kakao', subject: kakaoSubject },
    });
    expect(rows).toHaveLength(1);
    const loser = rows[0]?.userId === a.userId ? cookieB : cookieA;
    const denied = await callback(await start('kakao', 'link', loser)).expect(303);
    expect(redirectLocation(denied).searchParams.get('social')).toBe('failed');
  });

  it('returns the same issuance response for unknown addresses and never makes a new email account', async () => {
    setWindow();
    const known = await signIn(t);
    const unknown = uniqueEmail();
    const sent = await migrationStart(known.email).expect(204);
    const ignored = await migrationStart(unknown).expect(204);
    expect(sent.body).toEqual(ignored.body);
    expect(t.outbox.latestCode(known.email)).toMatch(/^\d{6}$/);
    expect(t.outbox.latestCode(unknown)).toBeUndefined();
    await migrationVerify(unknown, cookiesFrom(ignored), '123456').expect(401);
    expect(
      await prisma().authIdentity.count({ where: { provider: 'email', subject: unknown } }),
    ).toBe(0);
  });

  it('links the old user and preserves their room without issuing a session from email proof', async () => {
    setWindow();
    const legacy = await signInConnected(t, uniqueEmail(), '기존 이름');
    const room = await http()
      .post('/rooms')
      .set('Authorization', `Bearer ${legacy.token}`)
      .send({ name: '이전할 방' })
      .expect(201);
    const sent = await migrationStart(legacy.email).expect(204);
    await migrationVerify(legacy.email, '').expect(401);
    const proof = await migrationVerify(legacy.email, cookiesFrom(sent)).expect(204);
    await migrationVerify(legacy.email, cookiesFrom(sent)).expect(401);
    expect(cookiesFrom(proof)).not.toContain(SESSION_COOKIE);
    await me(cookiesFrom(proof)).expect(401);
    const nativeHandoff = pkcePair().challenge;
    const migrated = await callback(
      await start('kakao', 'migrate', cookiesFrom(proof), { handoff: nativeHandoff }),
    ).expect(303);
    const back = redirectLocation(migrated);
    expect(back.searchParams.get('social')).toBe('linked');
    expect(back.searchParams.get('handoff')).toBe(nativeHandoff);
    expect(cookiesFrom(migrated)).not.toContain(SESSION_COOKIE);
    await webPost('/auth/kakao/migrate').set('Cookie', cookiesFrom(proof)).send({}).expect(401);
    const login = await callback(await start()).expect(303);
    expect((await me(cookiesFrom(login)).expect(200)).body.id).toBe(legacy.userId);
    await http().get(`/rooms/${room.body.id}`).set('Cookie', cookiesFrom(login)).expect(200);
  });

  it('blocks expiry, old challenges, wrong attempts, and over-limit issuance', async () => {
    setWindow();
    const email = (await signIn(t)).email;
    const sent = await migrationStart(email).expect(204);
    const original = t.outbox.latestCode(email) ?? '';
    const where = { email, browserHash: { not: null } };
    await prisma().emailChallenge.updateMany({ where, data: { browserHash: null } });
    await migrationVerify(email, cookiesFrom(sent), original).expect(401);
    const recent = await migrationStart(email).expect(204);
    const actual = t.outbox.latestCode(email) ?? '';
    const wrong = actual === '000000' ? '111111' : '000000';
    for (let i = 0; i < MAX_ATTEMPTS; i++)
      await migrationVerify(email, cookiesFrom(recent), wrong).expect(401);
    await migrationVerify(email, cookiesFrom(recent), actual).expect(401);

    const attempts = await Promise.all(
      Array.from({ length: MAX_CODES_PER_HOUR }, () => migrationStart(email)),
    );
    expect(attempts.filter((res) => res.status === 204)).toHaveLength(MAX_CODES_PER_HOUR - 2);
    expect(attempts.filter((res) => res.status === 429)).toHaveLength(2);
    const expired = (await signIn(t)).email;
    const issued = await migrationStart(expired).expect(204);
    await prisma().emailChallenge.updateMany({
      where: { email: expired },
      data: { expiresAt: new Date(0) },
    });
    await migrationVerify(expired, cookiesFrom(issued)).expect(401);
  });

  it('blocks issuance and both exchanges at public launch or on the thirtieth day', async () => {
    setWindow();
    const email = (await signIn(t)).email;
    const flow = await start('kakao', 'migrate', await proveEmail(email));
    const second = await migrationStart(email).expect(204);
    setWindow(Date.now() - 2000, Date.now() - 1000);
    await migrationStart(email).expect(404);
    await migrationVerify(email, cookiesFrom(second)).expect(404);
    const res = await callback(flow).expect(303);
    expect(redirectLocation(res).searchParams.get('social')).toBe('failed');
    expect(fetch).not.toHaveBeenCalled();
    setWindow(Date.now() - 30 * 86_400_000, Date.now() + 60_000);
    await migrationStart(email).expect(404);
  });

  it('keeps the issuance response uniform and the logs sanitized when SMTP rejects delivery', async () => {
    setWindow();
    const smtp = await startRejectingSmtp();
    const app = await createTestApp(new SmtpMailer(smtp.url, 'dadeul <no-reply@localhost>'));
    const logging = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    try {
      const { email } = await signIn(app);
      await request(app.app.getHttpServer())
        .post('/auth/migration/email/start')
        .set('Origin', origin)
        .send({ email })
        .expect(204);
      await vi.waitFor(() => expect(logging).toHaveBeenCalledTimes(1));
      expect(logging).toHaveBeenCalledWith(
        JSON.stringify({
          event: 'mail.send_failed',
          code: 'EENVELOPE',
          responseCode: 550,
          command: 'RCPT TO',
        }),
      );
    } finally {
      logging.mockRestore();
      await app.app.close();
      await smtp.close();
    }
  });
});
