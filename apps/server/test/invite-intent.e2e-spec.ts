import request from 'supertest';
import { randomSecret, sha256 } from '../src/auth/crypto.js';
import { redactSensitiveUrl } from '../src/common/privacy-logging.js';
import { InviteIntentService } from '../src/invite/invite-intent.service.js';
import { AI_CONNECTION_REQUIRED_MESSAGE } from '../src/personal-ai-gate/personal-ai-gate.errors.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createTestApp,
  FakeClock,
  hasDatabase,
  seedActiveConnection,
  signIn,
  signInConnected,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

describe.skipIf(!hasDatabase)('invite intent preservation (spec 046 US3)', () => {
  let t: TestApp;
  let clock: FakeClock;
  let prisma: PrismaService;
  const http = () => request(t.app.getHttpServer());

  beforeEach(async () => {
    clock = new FakeClock();
    t = await createTestApp(undefined, { clock });
    prisma = t.app.get(PrismaService);
  });
  afterEach(async () => {
    await t.app.close();
  });

  async function makeRoom(ownerId: string, name = '초대 방') {
    return prisma.room.create({
      data: {
        name,
        inviteCode: `inv-${randomSecret(8)}`,
        ownerId,
        members: { create: { userId: ownerId } },
      },
    });
  }

  async function postIntent(code: string, token?: string) {
    const req = http().post('/invite/intents').send({ code });
    if (token) req.set('Authorization', `Bearer ${token}`);
    const res = await req.expect(202);
    expect(res.body).toEqual({ status: 'received' });
    const setCookie = res.headers['set-cookie'];
    const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    if (!raw) throw new Error('missing invite cookie');
    const [pair, ...attrs] = raw.split(';').map((part: string) => part.trim());
    const [name, value] = (pair ?? '').split('=');
    return {
      raw,
      attrs: attrs.sort(),
      name: name ?? '',
      value: decodeURIComponent(value ?? ''),
      cookie: `${name}=${value}`,
    };
  }

  async function resolve(cookie: string | undefined, code: string | undefined, token?: string) {
    const req = http()
      .post('/invite/intents/resolve')
      .send(code === undefined ? {} : { code });
    if (cookie) req.set('Cookie', cookie);
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req;
  }

  it('US3.1 returns the same 202 body and cookie attributes for every code without room lookup or membership changes', async () => {
    const owner = await signInConnected(t, uniqueEmail('invite-owner'), '주인');
    const room = await makeRoom(owner.userId, '비밀 초대 방');
    const codes = [room.inviteCode, 'NOPE-NOPE-NOPE', 'not a real code!', '9999', 'x'];
    const responses: Awaited<ReturnType<typeof postIntent>>[] = [];
    for (const code of codes) responses.push(await postIntent(code));
    for (const r of responses) {
      expect(r.name).toBe('dadeul_invite_intent');
      expect(r.attrs).toEqual(['HttpOnly', 'Max-Age=1800', 'Path=/', 'SameSite=Lax']);
      expect(r.raw).not.toContain(room.name);
    }
    expect(new Set(responses.map((r) => r.value)).size).toBe(codes.length);
    const intents = await prisma.inviteIntent.findMany({
      where: { tokenHash: { in: responses.map((r) => sha256(r.value)) } },
      orderBy: { createdAt: 'asc' },
    });
    expect(intents).toHaveLength(codes.length);
    for (const [index, code] of codes.entries()) {
      const intent = intents.find(
        (row) =>
          row.tokenHash === sha256(responses[index]?.value ?? '') &&
          row.inviteCodeHash === sha256(code),
      );
      expect(intent, code).toBeTruthy();
      if (!intent) throw new Error('missing intent');
      expect(intent.expiresAt.getTime() - intent.createdAt.getTime()).toBe(30 * 60 * 1000);
    }
    expect(JSON.stringify(responses.map((r) => r.attrs))).not.toContain(room.name);
    expect(await prisma.roomMember.count({ where: { roomId: room.id } })).toBe(1);
    expect(redactSensitiveUrl(`/invite/${room.inviteCode}`)).toBe('/invite/[redacted]');
    expect(redactSensitiveUrl('/api/invite/intents?code=secret')).toBe('/api/invite/[redacted]');
  });

  it('US3.2/US3.5 resolves only after authentication and an active connection, binds the user, and joins on explicit confirmation', async () => {
    const owner = await signInConnected(t, uniqueEmail('owner'), '주인');
    const room = await makeRoom(owner.userId, '돌아온 방');
    const user = await signIn(t, uniqueEmail('invitee'), '초대받음');
    const intent = await postIntent(room.inviteCode);

    // Unauthenticated: fixed error, no room name, no state change.
    const unauth = await resolve(intent.cookie, room.inviteCode);
    expect(unauth.status).toBe(404);
    expect(unauth.body).toEqual({ error: 'invite_intent_unavailable' });
    const row = await prisma.inviteIntent.findUniqueOrThrow({
      where: { tokenHash: sha256(intent.value) },
    });
    expect(row.userId).toBeNull();

    // Authenticated but not connected: same fixed error before any room lookup.
    const unconnected = await resolve(intent.cookie, room.inviteCode, user.token);
    expect(unconnected.status).toBe(404);
    expect(unconnected.body).toEqual({ error: 'invite_intent_unavailable' });
    expect(JSON.stringify(unconnected.body)).not.toContain(room.name);
    const still = await prisma.inviteIntent.findUniqueOrThrow({
      where: { tokenHash: sha256(intent.value) },
    });
    expect(still.userId).toBeNull();
    expect(still.consumedAt).toBeNull();
    expect(await prisma.roomMember.count({ where: { roomId: room.id, userId: user.userId } })).toBe(
      0,
    );

    await seedActiveConnection(t, user.userId);
    const ready = await resolve(intent.cookie, room.inviteCode, user.token);
    expect(ready.status).toBe(200);
    expect(ready.body).toEqual({
      status: 'ready',
      room_name: room.name,
      expires_at: still.expiresAt.toISOString(),
    });
    expect(Object.keys(ready.body).sort()).toEqual(['expires_at', 'room_name', 'status']);
    const bound = await prisma.inviteIntent.findUniqueOrThrow({
      where: { tokenHash: sha256(intent.value) },
    });
    expect(bound.userId).toBe(user.userId);
    // Resolution never joins automatically.
    expect(await prisma.roomMember.count({ where: { roomId: room.id, userId: user.userId } })).toBe(
      0,
    );

    const joined = await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${user.token}`)
      .set('Cookie', intent.cookie)
      .send({ invite_code: room.inviteCode })
      .expect(200);
    expect(joined.body.id).toBe(room.id);
    expect(await prisma.roomMember.count({ where: { roomId: room.id, userId: user.userId } })).toBe(
      1,
    );
    const consumed = await prisma.inviteIntent.findUniqueOrThrow({
      where: { tokenHash: sha256(intent.value) },
    });
    expect(consumed.consumedAt).not.toBeNull();
    // Replay is uniformly unavailable and does not change membership.
    const replay = await resolve(intent.cookie, room.inviteCode, user.token);
    expect(replay.status).toBe(404);
    expect(replay.body).toEqual({ error: 'invite_intent_unavailable' });
    const replayJoin = await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${user.token}`)
      .set('Cookie', intent.cookie)
      .send({ invite_code: room.inviteCode })
      .expect(200);
    expect(replayJoin.body.id).toBe(room.id);
    expect(String(replayJoin.headers['set-cookie'])).toMatch(
      /dadeul_invite_intent=;.*Max-Age=0.*HttpOnly.*SameSite=Lax/,
    );
  });

  it('US3.3 resolves a minimal preview and consumes once on a no-op join for an existing member', async () => {
    const owner = await signInConnected(t, uniqueEmail('existing-owner'), '주인');
    const room = await makeRoom(owner.userId, '이미 있는 방');
    const member = await signInConnected(t, uniqueEmail('existing-member'), '구성원');
    await prisma.roomMember.create({ data: { roomId: room.id, userId: member.userId } });
    const intent = await postIntent(room.inviteCode, member.token);
    const ready = await resolve(intent.cookie, room.inviteCode, member.token);
    expect(ready.status).toBe(200);
    expect(ready.body).toEqual({
      status: 'ready',
      room_name: room.name,
      expires_at: expect.any(String),
    });
    await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${member.token}`)
      .set('Cookie', intent.cookie)
      .send({ invite_code: room.inviteCode })
      .expect(200);
    const consumed = await prisma.inviteIntent.findUniqueOrThrow({
      where: { tokenHash: sha256(intent.value) },
    });
    expect(consumed.consumedAt).not.toBeNull();
    expect(consumed.userId).toBe(member.userId);
    const again = await resolve(intent.cookie, room.inviteCode, member.token);
    expect(again.status).toBe(404);
    expect(again.body).toEqual({ error: 'invite_intent_unavailable' });
  });

  it('US3.4 fails expired, tampered, wrong-user, missing-code and inactive requests with the fixed error', async () => {
    const owner = await signInConnected(t, uniqueEmail('errors-owner'), '주인');
    const room = await makeRoom(owner.userId, '오류 방');
    const a = await signIn(t, uniqueEmail('errors-a'), '가나');
    const b = await signInConnected(t, uniqueEmail('errors-b'), '다라');
    await seedActiveConnection(t, a.userId);

    // Expired while unauthenticated: resolve and join both fail without consuming/membership.
    const expired = await postIntent(room.inviteCode);
    clock.advance(30 * 60 * 1000 + 1);
    const expiredResolve = await resolve(expired.cookie, room.inviteCode, a.token);
    expect(expiredResolve.status).toBe(404);
    expect(expiredResolve.body).toEqual({ error: 'invite_intent_unavailable' });
    expect(String(expiredResolve.headers['set-cookie'])).toMatch(
      /dadeul_invite_intent=;.*Max-Age=0.*HttpOnly.*SameSite=Lax/,
    );
    const expiredJoin = await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${a.token}`)
      .set('Cookie', expired.cookie)
      .send({ invite_code: room.inviteCode })
      .expect(200);
    expect(expiredJoin.body.id).toBe(room.id);
    expect(String(expiredJoin.headers['set-cookie'])).toMatch(
      /dadeul_invite_intent=;.*Max-Age=0.*HttpOnly.*SameSite=Lax/,
    );
    expect(await prisma.roomMember.count({ where: { roomId: room.id, userId: a.userId } })).toBe(1);
    const expiredRow = await prisma.inviteIntent.findUniqueOrThrow({
      where: { tokenHash: sha256(expired.value) },
    });
    expect(expiredRow.consumedAt).toBeNull();

    // Tampered cookie.
    const tampered = await resolve('dadeul_invite_intent=tampered-value', room.inviteCode, a.token);
    expect(tampered.status).toBe(404);
    expect(tampered.body).toEqual({ error: 'invite_intent_unavailable' });

    // Wrong user: bind an intent to A, then B cannot resolve or join with it.
    const bound = await postIntent(room.inviteCode);
    expect((await resolve(bound.cookie, room.inviteCode, a.token)).status).toBe(200);
    const wrongUser = await resolve(bound.cookie, room.inviteCode, b.token);
    expect(wrongUser.status).toBe(404);
    expect(wrongUser.body).toEqual({ error: 'invite_intent_unavailable' });
    const wrongJoin = await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${b.token}`)
      .set('Cookie', bound.cookie)
      .send({ invite_code: room.inviteCode });
    expect(wrongJoin.status).toBe(404);
    expect(wrongJoin.body).toEqual({ error: 'invite_intent_unavailable' });
    expect(await prisma.roomMember.count({ where: { roomId: room.id, userId: b.userId } })).toBe(0);
    expect(
      (await prisma.inviteIntent.findUniqueOrThrow({ where: { tokenHash: sha256(bound.value) } }))
        .consumedAt,
    ).toBeNull();

    // Missing code: resolve fails; an existing member can still join directly without an intent.
    const missing = await postIntent('DOES-NOT-EXIST');
    const missingResolve = await resolve(missing.cookie, 'DOES-NOT-EXIST', a.token);
    expect(missingResolve.status).toBe(404);
    expect(missingResolve.body).toEqual({ error: 'invite_intent_unavailable' });
    const direct = await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${a.token}`)
      .send({ invite_code: room.inviteCode });
    expect(direct.status).toBe(200);

    // Inactive connection: resolve is the fixed error; join without a connection is the gate 403.
    const inactive = await signIn(t, uniqueEmail('errors-inactive'), '미연결');
    const pending = await postIntent(room.inviteCode);
    const inactiveResolve = await resolve(pending.cookie, room.inviteCode, inactive.token);
    expect(inactiveResolve.status).toBe(404);
    expect(inactiveResolve.body).toEqual({ error: 'invite_intent_unavailable' });
    const inactiveJoin = await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${inactive.token}`)
      .set('Cookie', pending.cookie)
      .send({ invite_code: room.inviteCode });
    expect(inactiveJoin.status).toBe(403);
    expect(inactiveJoin.body).toEqual({
      error: 'ai_connection_required',
      message: AI_CONNECTION_REQUIRED_MESSAGE,
      reconnect_url: '/settings/agents/connect',
    });
    expect(
      await prisma.roomMember.count({ where: { roomId: room.id, userId: inactive.userId } }),
    ).toBe(0);
  });

  it('US3.6 ignores and clears a consumed invite cookie on a later direct join', async () => {
    const owner = await signInConnected(t, uniqueEmail('stale-owner'), '주인');
    const roomA = await makeRoom(owner.userId, '첫 방');
    const roomB = await makeRoom(owner.userId, '다음 방');
    const user = await signInConnected(t, uniqueEmail('stale-user'), '다시');
    const intent = await postIntent(roomA.inviteCode, user.token);
    const joinedA = await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${user.token}`)
      .set('Cookie', intent.cookie)
      .send({ invite_code: roomA.inviteCode })
      .expect(200);
    expect(joinedA.body.id).toBe(roomA.id);
    expect(String(joinedA.headers['set-cookie'])).toMatch(
      /dadeul_invite_intent=;.*Max-Age=0.*HttpOnly.*SameSite=Lax/,
    );
    expect(
      (await prisma.inviteIntent.findUniqueOrThrow({ where: { tokenHash: sha256(intent.value) } }))
        .consumedAt,
    ).not.toBeNull();

    // Even if a browser replays the stale consumed cookie, a direct join with a new code works.
    const joinedB = await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${user.token}`)
      .set('Cookie', intent.cookie)
      .send({ invite_code: roomB.inviteCode })
      .expect(200);
    expect(joinedB.body.id).toBe(roomB.id);
    expect(String(joinedB.headers['set-cookie'])).toMatch(
      /dadeul_invite_intent=;.*Max-Age=0.*HttpOnly.*SameSite=Lax/,
    );
    expect(
      await prisma.roomMember.count({ where: { roomId: roomB.id, userId: user.userId } }),
    ).toBe(1);
  });

  it('US3.6 treats a purged intent row as a stale cookie for direct join', async () => {
    const owner = await signInConnected(t, uniqueEmail('purged-owner'), '주인');
    const room = await makeRoom(owner.userId, '정리된 방');
    const user = await signInConnected(t, uniqueEmail('purged-user'), '정리');
    const intent = await postIntent(room.inviteCode, user.token);
    await prisma.inviteIntent.delete({ where: { tokenHash: sha256(intent.value) } });
    const joined = await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${user.token}`)
      .set('Cookie', intent.cookie)
      .send({ invite_code: room.inviteCode })
      .expect(200);
    expect(joined.body.id).toBe(room.id);
    expect(String(joined.headers['set-cookie'])).toMatch(
      /dadeul_invite_intent=;.*Max-Age=0.*HttpOnly.*SameSite=Lax/,
    );
    expect(await prisma.roomMember.count({ where: { roomId: room.id, userId: user.userId } })).toBe(
      1,
    );
  });

  it('US3.6 fails a concurrent double consume and clears the cookie without joining twice', async () => {
    const owner = await signInConnected(t, uniqueEmail('double-owner'), '주인');
    const room = await makeRoom(owner.userId, '동시 방');
    const user = await signInConnected(t, uniqueEmail('double-user'), '동시');
    const intent = await postIntent(room.inviteCode);
    const invites = t.app.get(InviteIntentService);
    const original = invites.assertIntentForJoin.bind(invites);
    let waiters = 0;
    let releaseAll!: () => void;
    let bothReady!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseAll = resolve;
    });
    const both = new Promise<void>((resolve) => {
      bothReady = resolve;
    });
    const spy = vi.spyOn(invites, 'assertIntentForJoin').mockImplementation(async (...args) => {
      const result = await original(...args);
      waiters += 1;
      if (waiters === 2) bothReady();
      await barrier;
      return result;
    });
    const join = () =>
      http()
        .post('/rooms/join')
        .set('Authorization', `Bearer ${user.token}`)
        .set('Cookie', intent.cookie)
        .send({ invite_code: room.inviteCode });
    const first = join().then((res) => res);
    const second = join().then((res) => res);
    await both;
    releaseAll();
    const responses = await Promise.all([first, second]);
    spy.mockRestore();
    expect(responses.map((res) => res.status).sort()).toEqual([200, 404]);
    const failed = responses.find((res) => res.status === 404);
    expect(failed?.body).toEqual({ error: 'invite_intent_unavailable' });
    expect(String(failed?.headers['set-cookie'])).toMatch(
      /dadeul_invite_intent=;.*Max-Age=0.*HttpOnly.*SameSite=Lax/,
    );
    expect(await prisma.roomMember.count({ where: { roomId: room.id, userId: user.userId } })).toBe(
      1,
    );
    const row = await prisma.inviteIntent.findUniqueOrThrow({
      where: { tokenHash: sha256(intent.value) },
    });
    expect(row.consumedAt).not.toBeNull();
  });

  it('US3.6 fails and clears the cookie when an active intent row disappears before consumption', async () => {
    const owner = await signInConnected(t, uniqueEmail('vanish-owner'), '주인');
    const room = await makeRoom(owner.userId, '사라진 방');
    const user = await signInConnected(t, uniqueEmail('vanish-user'), '사라짐');
    const intent = await postIntent(room.inviteCode);
    const invites = t.app.get(InviteIntentService);
    const original = invites.assertIntentForJoin.bind(invites);
    const spy = vi.spyOn(invites, 'assertIntentForJoin').mockImplementation(async (...args) => {
      const result = await original(...args);
      await prisma.inviteIntent.deleteMany({ where: { tokenHash: sha256(intent.value) } });
      return result;
    });
    const res = await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${user.token}`)
      .set('Cookie', intent.cookie)
      .send({ invite_code: room.inviteCode });
    spy.mockRestore();
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'invite_intent_unavailable' });
    expect(String(res.headers['set-cookie'])).toMatch(
      /dadeul_invite_intent=;.*Max-Age=0.*HttpOnly.*SameSite=Lax/,
    );
    expect(await prisma.roomMember.count({ where: { roomId: room.id, userId: user.userId } })).toBe(
      0,
    );
  });

  it('US3.5 keeps the intent through a temporary disconnect and resumes within the 30-minute TTL', async () => {
    const owner = await signInConnected(t, uniqueEmail('resume-owner'), '주인');
    const room = await makeRoom(owner.userId, '다시 연결 방');
    const user = await signIn(t, uniqueEmail('resume-user'), '다시');
    await seedActiveConnection(t, user.userId);
    const intent = await postIntent(room.inviteCode);
    expect((await resolve(intent.cookie, room.inviteCode, user.token)).status).toBe(200);

    // Connection is lost before the explicit join.
    await prisma.agentGrant.deleteMany({ where: { userId: user.userId } });
    const lost = await resolve(intent.cookie, room.inviteCode, user.token);
    expect(lost.status).toBe(404);
    expect(lost.body).toEqual({ error: 'invite_intent_unavailable' });
    const blocked = await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${user.token}`)
      .set('Cookie', intent.cookie)
      .send({ invite_code: room.inviteCode });
    expect(blocked.status).toBe(403);
    expect(blocked.body).toEqual({
      error: 'ai_connection_required',
      message: AI_CONNECTION_REQUIRED_MESSAGE,
      reconnect_url: '/settings/agents/connect',
    });
    expect(await prisma.roomMember.count({ where: { roomId: room.id, userId: user.userId } })).toBe(
      0,
    );
    const pending = await prisma.inviteIntent.findUniqueOrThrow({
      where: { tokenHash: sha256(intent.value) },
    });
    expect(pending.consumedAt).toBeNull();
    expect(pending.userId).toBe(user.userId);

    // Reconnect within TTL: the same intent can be resolved and explicitly joined.
    clock.advance(10 * 60 * 1000);
    await seedActiveConnection(t, user.userId);
    const ready = await resolve(intent.cookie, room.inviteCode, user.token);
    expect(ready.status).toBe(200);
    expect(ready.body.room_name).toBe(room.name);
    await http()
      .post('/rooms/join')
      .set('Authorization', `Bearer ${user.token}`)
      .set('Cookie', intent.cookie)
      .send({ invite_code: room.inviteCode })
      .expect(200);
    expect(await prisma.roomMember.count({ where: { roomId: room.id, userId: user.userId } })).toBe(
      1,
    );
  });
});
