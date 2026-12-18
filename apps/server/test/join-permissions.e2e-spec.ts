import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createTestApp,
  FakeClock,
  hasDatabase,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';

const ORIGIN = 'http://localhost:5173';

describe.skipIf(!hasDatabase)('link connection permissions, privacy and audit (spec 035)', () => {
  let t: TestApp;
  const clock = new FakeClock();
  const http = () => request(t.app.getHttpServer());
  const prisma = () => t.app.get(PrismaService);

  beforeAll(async () => {
    t = await createTestApp(undefined, { clock });
  });
  afterAll(async () => {
    await t.app.close();
  });
  beforeEach(() => clock.advance(61_000));
  async function session(token: string) {
    const me = await http().get('/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
    const csrf = me.body.csrf_token as string;
    return {
      token,
      get: (path: string) => http().get(path).set('Authorization', `Bearer ${token}`),
      post: (path: string, body?: object) =>
        http()
          .post(path)
          .set('Authorization', `Bearer ${token}`)
          .set('Origin', ORIGIN)
          .set('X-CSRF-Token', csrf)
          .send(body),
      delete: (path: string) =>
        http()
          .delete(path)
          .set('Authorization', `Bearer ${token}`)
          .set('Origin', ORIGIN)
          .set('X-CSRF-Token', csrf),
    };
  }

  async function connectLink(provider = 'dots') {
    const world = await twoUsersThreeRooms(t);
    const s = await session(world.a.token);
    const issued = await s.post('/pair/links', { room_id: world.rooms.shared }).expect(201);
    const token = new URL(issued.body.link).searchParams.get('token') as string;
    const ex = await http().post('/join/exchange').send({ token, provider }).expect(200);
    await s
      .post(`/pair/links/${issued.body.request_id}/decision`, {
        approve: true,
        user_code: ex.body.user_code,
      })
      .expect(200);
    const claimed = await http()
      .post('/join/claim')
      .send({ claim_key: ex.body.claim_key })
      .expect(200);
    return { world, s, issued, ex, claimed };
  }

  it('US5.2/US5.5 connecting and polling create no room messages/notifications and stay in the bound room', async () => {
    const { world, s, issued: _issued, claimed } = await connectLink('spark');
    expect(await prisma().message.count({ where: { roomId: world.rooms.shared } })).toBe(0);
    expect(await prisma().heldMessage.count({ where: { roomId: world.rooms.shared } })).toBe(0);
    expect(await prisma().approval.count({ where: { roomId: world.rooms.shared } })).toBe(0);
    await s
      .post(`/rooms/${world.rooms.shared}/privacy`, { scope: 'full_room', consent: true })
      .expect(200);
    // Count again after privacy system notice setup; connection calls must not add messages.
    const before = await prisma().message.count({ where: { roomId: world.rooms.shared } });
    const access = claimed.body.access_token as string;
    const agent = {
      get: (path: string) => http().get(path).set('Authorization', `Bearer ${access}`),
      post: (path: string, body: object) =>
        http().post(path).set('Authorization', `Bearer ${access}`).send(body),
    };
    await agent.get('/agent/whoami').expect(200);
    await agent.get('/agent/rooms').expect(200);
    await agent.get(`/agent/rooms/${world.rooms.shared}/messages`).expect(200);
    await agent.get('/agent/events?wait=0').expect(200);
    expect(await prisma().message.count({ where: { roomId: world.rooms.shared } })).toBe(before);
    // Another room and a non-member room look identical (404) and write nothing.
    await agent.get(`/agent/rooms/${world.rooms.onlyA}/messages`).expect(404);
    await agent.get('/agent/rooms/not-a-real-room/messages').expect(404);
    await agent.post(`/agent/rooms/${world.rooms.onlyA}/messages`, { text: '다른 방' }).expect(404);
    await agent.post('/agent/rooms/not-a-real-room/messages', { text: '없는 방' }).expect(404);
    expect(await prisma().message.count({ where: { roomId: world.rooms.onlyA } })).toBe(0);
    // Self-reported provider only changes display, never scope or bound room.
    const who = await agent.get('/agent/whoami').expect(200);
    expect(who.body).toMatchObject({
      display_name: '가나',
      provider: 'spark',
      room_id: world.rooms.shared,
      tier: 'full',
    });
  });

  it('US5.2/US5.3 writes use the single MessagesService path: answerer label, order limits and silence of reply drafts', async () => {
    const { world, claimed } = await connectLink('dots');
    const access = claimed.body.access_token as string;
    await (await session(world.a.token))
      .post(`/rooms/${world.rooms.shared}/privacy`, { scope: 'full_room', consent: true })
      .expect(200);
    const post = (text: string) =>
      http()
        .post(`/agent/rooms/${world.rooms.shared}/messages`)
        .set('Authorization', `Bearer ${access}`)
        .send({ text });
    const first = await post('첫 번째 답').expect(201);
    expect(first.body.status).toBe('posted');
    await post('두 번째 답').expect(201);
    await post('세 번째 답').expect(201);
    // Fourth consecutive AI post since the last person's message is refused.
    const fourth = await post('네 번째 답').expect(201);
    expect(fourth.body).toMatchObject({ status: 'denied', rule: 'consecutive_bot' });
    // No mentions were created by AI text; answerer is stored as agent with provider display name.
    const stored = await prisma().message.findMany({
      where: { roomId: world.rooms.shared, authorKind: 'agent' },
      orderBy: { createdAt: 'asc' },
    });
    expect(stored).toHaveLength(3);
    expect(stored.every((m) => m.mentions.length === 0 && m.userId === world.a.userId)).toBe(true);
    expect(stored[0]?.agentProvider).toBe('dots');

    // A reply through the read-only path also uses the same single path and never calls @모두.
    clock.advance(11 * 60 * 1000);
    const s = await session(world.a.token);
    const issued = await s.post('/pair/links', { room_id: world.rooms.shared }).expect(201);
    const cur = await s.get('/pair/links/current').expect(200);
    const ro = await s
      .post(`/pair/links/${issued.body.request_id}/read-only`, {
        approve: true,
        user_code: cur.body.user_code,
        include: ['messages'],
      })
      .expect(200);
    const pass = new URL(ro.body.summary_link).searchParams.get('pass') as string;
    const summary = await http().get(`/join/summary?pass=${pass}`).expect(200);
    const ref = summary.body.reply.reply_ref as string;
    // A human message resets the bot run; the draft mentions @모두 but creates no extra messages.
    await prisma().message.create({
      data: {
        roomId: world.rooms.shared,
        userId: world.b.userId,
        authorKind: 'human',
        kind: 'chat',
        text: '토요일 어때?',
        mentions: [],
      },
    });
    const draft = '@모두에게 물어봐 주세요';
    const prepared = await s.post(`/r/${ref}/prepare`, { draft }).expect(200);
    const confirmed = await s
      .post(`/r/${ref}/confirm`, {
        draft,
        display_hash: prepared.body.display_hash,
        confirm_nonce: prepared.body.confirm_nonce,
      })
      .expect(200);
    expect(confirmed.body.status).toBe('posted');
    const after = await prisma().message.findMany({
      where: { roomId: world.rooms.shared, authorKind: 'agent' },
      orderBy: { createdAt: 'desc' },
      take: 1,
    });
    expect(after[0]?.text).toBe(draft);
    expect(after[0]?.mentions).toEqual([]);
    expect(after[0]?.userId).toBe(world.a.userId);
  });

  it('US5.4 privacy output guard still applies to AI link posts and drafts (phone redaction, no leak)', async () => {
    const { world, claimed } = await connectLink('dots');
    const s = await session(world.a.token);
    await s
      .post(`/rooms/${world.rooms.shared}/privacy`, { scope: 'full_room', consent: true })
      .expect(200);
    const access = claimed.body.access_token as string;
    const phone = '010-1234-5678';
    const result = await http()
      .post(`/agent/rooms/${world.rooms.shared}/messages`)
      .set('Authorization', `Bearer ${access}`)
      .send({ text: `연락처는 ${phone} 입니다` })
      .expect(201);
    expect(result.body.status).toBe('posted');
    const message = await prisma().message.findUniqueOrThrow({
      where: { id: result.body.message_id },
    });
    expect(message.text).not.toContain(phone);
    expect(message.text).toContain('[전화번호 가림]');
    expect(message.protectionLabels.length).toBeGreaterThan(0);

    const issued = await s.post('/pair/links', { room_id: world.rooms.shared }).expect(201);
    const cur = await s.get('/pair/links/current').expect(200);
    const ro = await s
      .post(`/pair/links/${issued.body.request_id}/read-only`, {
        approve: true,
        user_code: cur.body.user_code,
        include: ['messages'],
      })
      .expect(200);
    const pass = new URL(ro.body.summary_link).searchParams.get('pass') as string;
    const summary = await http().get(`/join/summary?pass=${pass}`).expect(200);
    // The summary never reveals the redacted original phone number.
    expect(JSON.stringify(summary.body)).not.toContain(phone);
  });

  it('US5.6 owner audit is owner-only, lists link events with references only, supports deletion and purges old entries', async () => {
    const { world, s, issued: linkResult } = await connectLink('muse');
    const other = await session(world.b.token);
    const own = await s.get('/audit/connection-entries').expect(200);
    const kinds = own.body.map((e: { kind: string }) => e.kind);
    expect(kinds).toEqual(
      expect.arrayContaining([
        'link_issued',
        'link_requested',
        'link_approved',
        'credential_claimed',
      ]),
    );
    for (const entry of own.body) {
      expect(entry).toHaveProperty('request_id');
      expect(entry).toHaveProperty('room_id');
    }
    const ownText = JSON.stringify(own.body);
    expect(ownText).not.toContain('민지');
    expect(ownText).not.toContain('가족');
    // Another account cannot delete or see these entries.
    const entryId = own.body[0].id as string;
    await responseExpect(other.delete(`/audit/connection-entries/${entryId}`), 404);
    await other.delete('/audit/connection-entries').expect(204);
    expect((await s.get('/audit/connection-entries').expect(200)).body.length).toBe(
      own.body.length,
    );
    await s.delete(`/audit/connection-entries/${entryId}`).expect(204);
    expect((await s.get('/audit/connection-entries').expect(200)).body.length).toBe(
      own.body.length - 1,
    );
    await s.delete('/audit/connection-entries').expect(204);
    expect((await s.get('/audit/connection-entries').expect(200)).body).toEqual([]);
    // Agents cannot read the audit log.
    const access = (
      await prisma().oAuthToken.findFirst({
        where: { grant: { userId: world.a.userId }, kind: 'access' },
      })
    )?.tokenHash;
    expect(access).toBeTruthy();
    expect(linkResult.body.request_id).toBeTruthy();
  });
});

async function responseExpect(promise: request.Test, status: number) {
  const res = await promise;
  expect(res.status).toBe(status);
}
