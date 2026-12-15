import { Logger } from '@nestjs/common';
import request from 'supertest';
import { SESSION_COOKIE } from '../src/auth/cookies.js';
import { sha256 } from '../src/auth/crypto.js';
import {
  CODE_TTL_MINUTES,
  MAX_ATTEMPTS,
  MAX_CODES_PER_HOUR,
} from '../src/auth/email-sign-in.service.js';
import { SmtpMailer } from '../src/auth/mailer.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { type FakeSmtp, startRejectingSmtp } from './fake-smtp.js';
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

  it('accepts a code for ten minutes and not after it expires', async () => {
    const prisma = t.app.get(PrismaService);
    const email = uniqueEmail('ttl');
    const latest = () =>
      prisma.emailChallenge.findFirstOrThrow({ where: { email }, orderBy: { createdAt: 'desc' } });

    await http().post('/auth/email/start').send({ email }).expect(204);
    const first = await latest();
    expect(first.expiresAt.getTime() - first.createdAt.getTime()).toBe(
      CODE_TTL_MINUTES * 60 * 1000,
    );
    // Still valid just before the deadline.
    await prisma.emailChallenge.update({
      where: { id: first.id },
      data: { expiresAt: new Date(Date.now() + 2000) },
    });
    await http()
      .post('/auth/email/verify')
      .send({ email, code: t.outbox.latestCode(email) })
      .expect(200);

    // Rejected once the deadline has passed, even with the right code.
    await http().post('/auth/email/start').send({ email }).expect(204);
    const second = await latest();
    await prisma.emailChallenge.update({
      where: { id: second.id },
      data: { expiresAt: new Date(Date.now() - 1) },
    });
    await http()
      .post('/auth/email/verify')
      .send({ email, code: t.outbox.latestCode(email) })
      .expect(401);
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

describe.skipIf(!hasDatabase)('sign-in email failures (e2e, database)', () => {
  let t: TestApp;
  let smtp: FakeSmtp;

  beforeAll(async () => {
    smtp = await startRejectingSmtp();
    t = await createTestApp(new SmtpMailer(smtp.url, 'dadeul <no-reply@localhost>'));
  });

  afterAll(async () => {
    await t.app.close();
    await smtp.close();
  });

  it('keeps the 500 response and logs no address, code or raw error', async () => {
    const lines: string[] = [];
    const record = (...args: unknown[]) => {
      lines.push(
        args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : String(a))).join(' '),
      );
    };
    const spies = (['log', 'error', 'warn', 'fatal'] as const).flatMap((level) => [
      vi.spyOn(Logger.prototype, level).mockImplementation(record),
      vi.spyOn(Logger, level).mockImplementation(record),
    ]);
    const email = uniqueEmail('smtp-fail');
    try {
      const res = await request(t.app.getHttpServer())
        .post('/auth/email/start')
        .send({ email })
        .expect(500);
      expect(res.body).toEqual({ statusCode: 500, message: 'Internal server error' });
    } finally {
      for (const spy of spies) spy.mockRestore();
    }

    const logs = lines.join('\n');
    expect(lines.map((line) => JSON.parse(line.slice(line.indexOf('{'))))).toEqual([
      { event: 'mail.send_failed', code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO' },
    ]);
    expect(logs).not.toContain(email);
    expect(logs).not.toContain('user unknown');
    expect(logs).not.toMatch(/\d{6}/);
  });
});

describe.skipIf(!hasDatabase)('dev sign-in logs (e2e, database)', () => {
  let t: TestApp;
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.app.close();
  });

  it('logs no address, code or token across successful and failed dev sign-ins', async () => {
    const lines: string[] = [];
    const record = (...args: unknown[]) => {
      lines.push(
        args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : String(a))).join(' '),
      );
    };
    const levels = ['log', 'error', 'warn', 'debug', 'verbose', 'fatal'] as const;
    const spies = [
      ...levels.flatMap((level) => [
        vi.spyOn(Logger.prototype, level).mockImplementation(record),
        vi.spyOn(Logger, level).mockImplementation(record),
      ]),
      ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
        vi.spyOn(console, level).mockImplementation(record),
      ),
    ];
    const email = uniqueEmail('dev-logs');
    const secrets: string[] = [email];
    try {
      // Success: request a code, read it from the dev outbox, sign in with a cookie and a token.
      await http().post('/auth/email/start').send({ email }).expect(204);
      const outbox = await http().get('/auth/dev/outbox').query({ email }).expect(200);
      const code: string = outbox.body.code;
      secrets.push(code);
      const wrong = code === '000000' ? '111111' : '000000';
      secrets.push(wrong);
      await http().post('/auth/email/verify').send({ email, code: wrong }).expect(401);
      const web = await http().post('/auth/email/verify').send({ email, code }).expect(200);
      const cookie =
        String((web.headers['set-cookie'] as unknown as string[])[0]).split(';')[0] ?? '';
      secrets.push(cookie.slice(cookie.indexOf('=') + 1));
      await http().get('/auth/me').set('Cookie', cookie).expect(200);

      await http().post('/auth/email/start').send({ email }).expect(204);
      const second = (await http().get('/auth/dev/outbox').query({ email }).expect(200)).body.code;
      secrets.push(second);
      const native = await http()
        .post('/auth/email/verify')
        .send({ email, code: second, delivery: 'token' })
        .expect(200);
      const token: string = native.body.token;
      secrets.push(token);
      await http().get('/auth/me').set('Authorization', `Bearer ${token}`).expect(200);

      // Failures: reused code, unknown outbox address, malformed input, revoked token.
      await http().post('/auth/email/verify').send({ email, code: second }).expect(401);
      await http()
        .get('/auth/dev/outbox')
        .query({ email: uniqueEmail('nobody') })
        .expect(404);
      await http().post('/auth/email/verify').send({ email, code: 'abc' }).expect(400);
      await http().post('/auth/sign-out').set('Authorization', `Bearer ${token}`).expect(204);
      await http().get('/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }

    const logs = lines.join('\n');
    expect(secrets.filter((value) => logs.includes(value))).toEqual([]);
    // Anything that is logged must be one structured JSON line.
    for (const line of lines) expect(() => JSON.parse(line.slice(line.indexOf('{')))).not.toThrow();
  });
});
