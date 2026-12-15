import request from 'supertest';
import { SESSION_COOKIE } from '../src/auth/cookies.js';
import { sha256 } from '../src/auth/crypto.js';
import { MAX_ATTEMPTS, MAX_CODES_PER_HOUR } from '../src/auth/email-sign-in.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  connectSocket,
  createTestApp,
  hasDatabase,
  signIn,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

describe.skipIf(!hasDatabase)('accounts and sessions (e2e, database)', () => {
  let t: TestApp;
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.app.close();
  });

  it('signs up on first sign-in, then sets a display name (web cookie flow)', async () => {
    const email = uniqueEmail('web');
    await http().post('/auth/email/start').send({ email }).expect(204);
    const code = t.outbox.latestCode(email);
    expect(code).toMatch(/^\d{6}$/);

    const verify = await http()
      .post('/auth/email/verify')
      .send({ email: email.toUpperCase(), code })
      .expect(200);
    expect(verify.body.created).toBe(true);
    expect(verify.body.token).toBeUndefined();
    expect(verify.body.user).toMatchObject({ displayName: null, email });

    const setCookie = verify.headers['set-cookie'] as unknown as string[];
    expect(setCookie[0]).toMatch(new RegExp(`^${SESSION_COOKIE}=`));
    expect(setCookie[0]).toContain('HttpOnly');
    expect(setCookie[0]).toContain('SameSite=Lax');
    const cookie = String(setCookie[0]).split(';')[0] ?? '';

    const me = await http()
      .patch('/auth/me')
      .set('Cookie', cookie)
      .send({ displayName: '  민지 ' })
      .expect(200);
    expect(me.body).toMatchObject({ id: verify.body.user.id, displayName: '민지' });

    // Signing in again with the same address reaches the same account.
    const again = await signIn(t, email);
    expect(again.userId).toBe(verify.body.user.id);
  });

  it('returns a bearer token for the native shell', async () => {
    const { token, userId } = await signIn(t);
    const me = await http().get('/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
    expect(me.body.id).toBe(userId);
  });

  it('accepts a code only once', async () => {
    const email = uniqueEmail();
    await http().post('/auth/email/start').send({ email }).expect(204);
    const code = t.outbox.latestCode(email);
    await http().post('/auth/email/verify').send({ email, code }).expect(200);
    await http().post('/auth/email/verify').send({ email, code }).expect(401);
  });

  it('locks a code after too many wrong attempts', async () => {
    const email = uniqueEmail();
    await http().post('/auth/email/start').send({ email }).expect(204);
    const code = t.outbox.latestCode(email) ?? '';
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await http().post('/auth/email/verify').send({ email, code: wrong }).expect(401);
    }
    await http().post('/auth/email/verify').send({ email, code }).expect(401);
  });

  it('limits how many codes one address can request', async () => {
    const email = uniqueEmail();
    for (let i = 0; i < 5; i++) await http().post('/auth/email/start').send({ email }).expect(204);
    await http().post('/auth/email/start').send({ email }).expect(429);
  });

  it('limits simultaneous requests for the same normalized address', async () => {
    const email = uniqueEmail();
    await Promise.all(
      Array.from({ length: MAX_CODES_PER_HOUR - 1 }, () =>
        http().post('/auth/email/start').send({ email }).expect(204),
      ),
    );
    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        http()
          .post('/auth/email/start')
          .send({ email: i % 2 ? email.toUpperCase() : email }),
      ),
    );
    expect(responses.filter((r) => r.status === 204)).toHaveLength(1);
    expect(responses.filter((r) => r.status === 429)).toHaveLength(7);
    expect(await t.app.get(PrismaService).emailChallenge.count({ where: { email } })).toBe(
      MAX_CODES_PER_HOUR,
    );
  });

  it('disconnects an open socket when its session expires', async () => {
    const { token } = await signIn(t);
    await t.app.get(PrismaService).session.update({
      where: { tokenHash: sha256(token) },
      data: { expiresAt: new Date(Date.now() + 750) },
    });
    const socket = await connectSocket(t.url, token);
    try {
      const reason = await new Promise<string>((resolve) => socket.once('disconnect', resolve));
      expect(reason).toBe('io server disconnect');
      await expect(connectSocket(t.url, token)).rejects.toThrow('unauthorized');
    } finally {
      socket.close();
    }
  });

  it('rejects malformed input with 400', async () => {
    await http().post('/auth/email/start').send({ email: 'not-an-email' }).expect(400);
    await http()
      .post('/auth/email/verify')
      .send({ email: uniqueEmail(), code: '12ab' })
      .expect(400);
  });

  it('signs out: the token stops working and the socket is dropped', async () => {
    const { token } = await signIn(t);
    const socket = await connectSocket(t.url, token);
    const disconnected = new Promise<void>((resolve) => socket.once('disconnect', () => resolve()));

    const signOut = await http()
      .post('/auth/sign-out')
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
    expect(String(signOut.headers['set-cookie'])).toContain('Max-Age=0');

    await disconnected;
    await http().get('/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
    await expect(connectSocket(t.url, token)).rejects.toThrow('unauthorized');
  });

  it('authenticates sockets with the session cookie or auth.token', async () => {
    const { token } = await signIn(t);
    const socket = await connectSocket(t.url, token);
    const reply = await new Promise<{ at: string }>((resolve) => socket.emit('ping', resolve));
    expect(typeof reply.at).toBe('string');
    socket.close();
    await expect(connectSocket(t.url, 'not-a-real-token')).rejects.toThrow('unauthorized');
  });

  it('rejects cookie-authenticated writes from a foreign origin', async () => {
    const { token } = await signIn(t);
    await http()
      .patch('/auth/me')
      .set('Cookie', `${SESSION_COOKIE}=${token}`)
      .set('Origin', 'https://evil.example')
      .send({ displayName: 'x' })
      .expect(403);
  });

  it('hands a browser sign-in over to the native shell (PKCE)', async () => {
    const { token, userId } = await signIn(t);
    const verifier = 'v'.repeat(43);
    const handoff = await http()
      .post('/auth/native/handoff')
      .set('Authorization', `Bearer ${token}`)
      .send({ codeChallenge: sha256(verifier) })
      .expect(200);
    const { code } = handoff.body;

    await http()
      .post('/auth/native/exchange')
      .send({ code, codeVerifier: 'w'.repeat(43) })
      .expect(401);
    const exchange = await http()
      .post('/auth/native/exchange')
      .send({ code, codeVerifier: verifier })
      .expect(200);
    expect(exchange.body.user.id).toBe(userId);
    await http().get('/auth/me').set('Authorization', `Bearer ${exchange.body.token}`).expect(200);
    // Single use.
    await http().post('/auth/native/exchange').send({ code, codeVerifier: verifier }).expect(401);
  });
});
