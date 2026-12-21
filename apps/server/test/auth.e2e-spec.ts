import request from 'supertest';
import { SESSION_COOKIE } from '../src/auth/cookies.js';
import { sha256 } from '../src/auth/crypto.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  connectSocket,
  createTestApp,
  hasDatabase,
  signIn,
  signInConnected,
  type TestApp,
  twoUsersThreeRooms,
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

  it('withdraws only the authenticated account and preserves its room messages anonymously', async () => {
    const { a, b, rooms } = await twoUsersThreeRooms(t);
    const db = t.app.get(PrismaService);
    const message = await db.message.create({
      data: {
        roomId: rooms.shared,
        userId: a.userId,
        authorKind: 'human',
        text: '남길 메시지',
      },
    });
    await http().delete('/auth/me').expect(401);
    await http()
      .delete('/auth/me')
      .set('Authorization', `Bearer ${a.token}`)
      .send({ userId: b.userId })
      .expect(204);
    await http().get('/auth/me').set('Authorization', `Bearer ${a.token}`).expect(401);
    await http().get('/auth/me').set('Authorization', `Bearer ${b.token}`).expect(200);
    expect(await db.message.findUniqueOrThrow({ where: { id: message.id } })).toMatchObject({
      userId: null,
      text: '남길 메시지',
    });
    const hash = Buffer.from(sha256(a.userId), 'base64url').toString('hex');
    expect(await db.accountDeletion.findUnique({ where: { accountHash: hash } })).toBeTruthy();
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

  it('saves the picked felt avatar color and shows it to room members', async () => {
    const { token } = await signInConnected(t);
    const auth = { Authorization: `Bearer ${token}` };
    const me = await http().patch('/auth/me').set(auth).send({ avatarColor: 5 }).expect(200);
    expect(me.body.avatarColor).toBe(5);
    await http().patch('/auth/me').set(auth).send({ avatarColor: 9 }).expect(400);
    await http().patch('/auth/me').set(auth).send({}).expect(400);
    const room = await http().post('/rooms').set(auth).send({ name: '색 확인' }).expect(201);
    const detail = await http().get(`/rooms/${room.body.id}`).set(auth).expect(200);
    expect(detail.body.members[0].avatar_color).toBe(5);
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
