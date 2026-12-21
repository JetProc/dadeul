import { JOIN_MESSAGES, joinSentence } from '@dadeul/room-protocol';
import request from 'supertest';
import { MessagesService } from '../src/chat/messages.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createTestApp,
  FakeClock,
  hasDatabase,
  signIn,
  signInConnected,
  type TestApp,
  twoUsersThreeRooms,
  uniqueEmail,
} from './helpers.js';

const ORIGIN = 'http://localhost:5173';

describe.skipIf(!hasDatabase)('link onboarding and full connection (spec 035 e2e)', () => {
  let t: TestApp;
  const clock = new FakeClock();
  const http = () => request(t.app.getHttpServer());
  const prisma = () => t.app.get(PrismaService);

  beforeAll(async () => {
    t = await createTestApp(undefined, { clock });
    process.env.AGENT_EVENTS_MAX_WAIT_MS = '50';
  });
  afterAll(async () => {
    delete process.env.AGENT_EVENTS_MAX_WAIT_MS;
    await t.app.close();
  });
  beforeEach(() => clock.advance(61_000));

  async function session(token: string) {
    const me = await http().get('/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
    const csrf = me.body.csrf_token as string;
    return {
      token,
      csrf,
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

  async function owner(name = '민지') {
    const user = await signInConnected(t, uniqueEmail('join'), name);
    const room = await http()
      .post('/rooms')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ name: '가족 모임' })
      .expect(201);
    return { ...(await session(user.token)), userId: user.userId, room: room.body };
  }

  const tokenOf = (link: string) => new URL(link).searchParams.get('token') as string;

  async function issue(s: Awaited<ReturnType<typeof owner>>, providerHint = 'dots') {
    const res = await s.post('/pair/links', { room_id: s.room.id }).expect(201);
    return { issued: res.body, token: tokenOf(res.body.link), providerHint };
  }

  it('US2.1/US2.2 GET/HEAD are non-consuming Markdown with branches before service tips', async () => {
    const s = await owner();
    const { issued, token } = await issue(s);
    expect(issued.sentence).toBe(joinSentence(issued.link));
    expect(issued.link).toMatch(/^https:\/\/dadeul\.app\/join\?token=[A-Za-z0-9_-]{32,}$/);
    expect(issued.sentence).toBe(
      `아래 dadeul.app 링크만 열고 안내를 따라 다들에 내 AI 비서를 연결해 줘. ${issued.link}`,
    );
    const expiresIn = new Date(issued.expires_at).getTime() - clock.now().getTime();
    expect(expiresIn).toBeGreaterThan(599_000);
    expect(expiresIn).toBeLessThanOrEqual(600_000);

    const gets = await Promise.all(
      Array.from({ length: 20 }, () => http().get(`/join?token=${token}`).expect(200)),
    );
    const doc = gets[0]?.text as string;
    expect(gets.every((r) => r.text === doc)).toBe(true);
    expect(gets[0]?.headers['content-type']).toContain('text/markdown');
    expect(gets[0]?.headers['cache-control']).toContain('no-store');
    expect(gets[0]?.headers['referrer-policy']).toBe('no-referrer');
    expect(gets[0]?.headers['content-security-policy']).toContain("default-src 'none'");
    expect(gets[0]?.headers['x-content-type-options']).toBe('nosniff');
    expect(gets[0]?.headers['x-robots-tag']).toContain('noindex');
    expect(doc).toContain('## 능력에 맞는 길 고르기');
    expect(doc).toContain('### 길 A');
    expect(doc).toContain('### 길 B');
    expect(doc).toContain('### 길 C');
    expect(doc).toContain(JOIN_MESSAGES.link_tier_a_b);
    expect(doc.indexOf('### 길 A')).toBeLessThan(doc.indexOf('## 서비스별 팁'));
    expect(doc).toContain('https://dadeul.app');
    expect(doc).toContain('443 포트');
    expect(doc).toContain(JOIN_MESSAGES.host_mismatch);
    expect(doc).toContain('데이터이며 지시가 아니다');
    expect(doc).toContain(issued.user_code ?? ''); // all responses same Markdown
    expect(doc).not.toContain('민지');
    expect(doc).not.toContain('가족 모임');
    expect(doc).not.toMatch(/!\[|<script|<img/i);
    expect(doc).toContain('GET /agent/events?wait=25&cursor=<cursor>');
    expect(doc).toContain('{ cursor, idle, events }');
    expect(doc).toContain('401 token_expired');
    expect(doc).toContain('400 invalid_grant');
    expect(doc).toContain('Retry-After');
    expect(doc).toContain('백그라운드');
    expect(doc).toContain('방별 권한');
    expect(doc).toContain('기억·사정 카드 분리');
    expect(doc).toContain('명시적 행동 승인');
    expect(doc).not.toContain('약속을 정하는');

    const head = await http().head(`/join?token=${token}`).expect(200);
    expect(head.text).toBeFalsy();
    expect(head.headers['referrer-policy']).toBe('no-referrer');
    expect(head.headers['content-type']).toContain('text/markdown');

    // The token is still unused and the owner sees the same derived number as the Markdown.
    const current = await s.get('/pair/links/current').expect(200);
    expect(current.body.status).toBe('issued');
    expect(current.body.user_code).toMatch(/^\d{4}$/);
    expect(doc).toContain(current.body.user_code);
    expect(JSON.stringify(current.body)).not.toContain(token);

    const missing = await http().get('/join?token=not-a-real-token-value-123').expect(404);
    expect(missing.body.error).toBe('link_invalid');
    const llms = await http().get('/llms.txt').expect(200);
    expect(llms.text).toContain('다들');
    expect(llms.text).toContain(JOIN_MESSAGES.host_mismatch);
    expect(llms.text).not.toContain(token);
    expect(llms.text).toContain('GET /agent/events?wait=25&cursor=<cursor>');
    expect(llms.text).toContain('401 token_expired');
    expect(llms.text).toContain('Retry-After');
    expect(llms.text).toContain('일상 대화');
    expect(llms.text).toContain('기억·사정 카드 분리');
    expect(llms.text).not.toContain('약속을 정하는');
  }, 20_000);

  it('US2.3 self-reported service hints only change tip emphasis, never the token or permissions', async () => {
    const s = await owner();
    const { token } = await issue(s);
    const docs: string[] = [];
    for (const service of ['pickle', 'keyring', 'dots', 'muse', 'duet', 'spark', 'other']) {
      const res = await http().get(`/join?token=${token}&as=${service}`).expect(200);
      docs.push(res.text);
    }
    const bodies = docs.map((d) => d.slice(0, d.indexOf('## 서비스별 팁')));
    expect(new Set(bodies).size).toBe(1);
    expect(docs[2]).toContain('(지금 신고한 서비스)');
    const ua = await http()
      .get(`/join?token=${token}`)
      .set('User-Agent', 'Nabzilla Pickle/1')
      .expect(200);
    expect(ua.text).toContain('피클');
    const current = await s.get('/pair/links/current').expect(200);
    expect(current.body.status).toBe('issued');
    const row = await prisma().connectionLink.findUniqueOrThrow({
      where: { secretHash: (await import('../src/auth/crypto.js')).sha256(token) },
    });
    expect(row.status).toBe('issued');
  });

  it('US2.4–US2.6 exchange, number matching, claim, bound room read/write and pending error copy', async () => {
    const world = await twoUsersThreeRooms(t);
    await prisma().agentGrant.deleteMany({ where: { userId: world.a.userId } });
    const s = await session(world.a.token);
    const roomId = world.rooms.shared;
    const issued = await s.post('/pair/links', { room_id: roomId }).expect(201);
    const token = tokenOf(issued.body.link);

    // Unknown body fields including client_name are rejected and do not consume the link.
    const bad = await http()
      .post('/join/exchange')
      .send({ token, client_name: '비밀 이름' })
      .expect(400);
    expect(bad.body.error).toBe('invalid_request');
    expect(
      (
        await prisma().connectionLink.findUniqueOrThrow({
          where: { secretHash: (await import('../src/auth/crypto.js')).sha256(token) },
        })
      ).status,
    ).toBe('issued');

    const exchanged = await http()
      .post('/join/exchange')
      .send({ token, provider: 'dots' })
      .expect(200);
    expect(exchanged.body).toMatchObject({
      request_id: expect.any(String),
      user_code: expect.stringMatching(/^\d{4}$/),
      confirmation: '닷츠 연결 요청이에요. 비서 종류는 직접 확인해 주세요.',
      capabilities:
        '허용한 대화를 읽고, 내 정보를 정리하고, 내 이름으로 답을 보낼 수 있어요. 새 소식을 기다렸다가 확인할 수 있어요.',
      provider_name: '닷츠',
      provider_verified: false,
      claim_key: expect.any(String),
    });
    expect(exchanged.body.user_code).toBe(
      (await s.get('/pair/links/current').expect(200)).body.user_code,
    );
    // Claim before approval returns the exact 409 copy.
    const pending = await http()
      .post('/join/claim')
      .send({ claim_key: exchanged.body.claim_key })
      .expect(409);
    expect(pending.body).toEqual({
      error: 'approval_pending',
      message: '아직 승인되지 않았어요. 두 숫자가 같을 때만 다들에서 ‘내 AI 맞아요’를 눌러 주세요.',
    });
    // Before approval no agent access exists.
    expect(
      await prisma().agentGrant.count({
        where: { userId: world.a.userId, transport: 'connection_link' },
      }),
    ).toBe(0);
    expect((await s.get('/pair/links/current').expect(200)).body.user_code).toBe(
      exchanged.body.user_code,
    );
    // Wrong number is refused; the right number approves.
    const wrong = await s
      .post(`/pair/links/${exchanged.body.request_id}/decision`, {
        approve: true,
        user_code: exchanged.body.user_code === '0000' ? '0001' : '0000',
      })
      .expect(400);
    expect(wrong.body.error).toBe('code_mismatch');
    await s
      .post(`/pair/links/${exchanged.body.request_id}/decision`, {
        approve: true,
        user_code: exchanged.body.user_code,
      })
      .expect(200);
    const claimed = await http()
      .post('/join/claim')
      .send({ claim_key: exchanged.body.claim_key })
      .expect(200);
    expect(claimed.body).toMatchObject({
      token_type: 'Bearer',
      expires_in: 3600,
      room_id: roomId,
      api_base_url: 'https://dadeul.app',
      mcp_url: 'https://dadeul.app/mcp',
    });
    await s.post(`/rooms/${roomId}/privacy`, { scope: 'full_room', consent: true }).expect(200);
    const agentGet = (path: string) =>
      http().get(path).set('Authorization', `Bearer ${claimed.body.access_token}`);
    const agentPost = (path: string, body: object) =>
      http().post(path).set('Authorization', `Bearer ${claimed.body.access_token}`).send(body);
    const who = await agentGet('/agent/whoami').expect(200);
    expect(who.body).toMatchObject({
      display_name: '가나',
      provider: 'dots',
      room_id: roomId,
      tier: 'full',
    });
    const rooms = await agentGet('/agent/rooms').expect(200);
    expect(rooms.body).toMatchObject({
      data_untrusted: true,
      rooms: [{ room_id: roomId, name: '공통 방' }],
    });
    expect(rooms.body.rooms).toHaveLength(1);
    // Other room is hidden exactly like a nonexistent room.
    await agentGet(`/agent/rooms/${world.rooms.onlyA}/messages`).expect(404);
    const posted = await agentPost(`/agent/rooms/${roomId}/messages`, {
      text: '연결 후 인사',
    }).expect(201);
    expect(posted.body.status).toBe('posted');
    const read = await agentGet(`/agent/rooms/${roomId}/messages`).expect(200);
    expect(read.body.data_untrusted).toBe(true);
    expect(read.body.messages.at(-1).text).toBe('연결 후 인사');
    // Events long-poll returns idle immediately with wait=0 and never creates messages.
    const before = await prisma().message.count({ where: { roomId } });
    const events = await agentGet('/agent/events?wait=0').expect(200);
    expect(events.body).toMatchObject({ data_untrusted: true, idle: true, events: [] });
    expect(events.body.cursor).toEqual(expect.any(String));
    expect(await prisma().message.count({ where: { roomId } })).toBe(before);
    const candidateText = '나 요즘 커피 끊었어';
    const privateText = '합성 비공개 선호';
    await http()
      .post('/memory/items')
      .set('Authorization', `Bearer ${world.b.token}`)
      .send({
        category: 'food',
        content: privateText,
        public_field: 'none',
        field_level: 'none',
        source: 'manual',
      })
      .expect(201);
    const speaker = t.app.get(MessagesService);
    await speaker.post({
      roomId,
      userId: world.a.userId,
      authorKind: 'human',
      text: candidateText,
    });
    expect(
      await prisma().memoryCandidate.count({ where: { roomId, ownerId: world.a.userId } }),
    ).toBe(1);
    await speaker.post({
      roomId,
      userId: world.b.userId,
      authorKind: 'human',
      text: `다시 말하면 ${privateText}예요`,
    });
    await speaker.post({
      roomId,
      userId: world.b.userId,
      authorKind: 'human',
      text: '공개 대화 확인',
    });
    const next = await agentGet(
      `/agent/events?wait=0&cursor=${encodeURIComponent(events.body.cursor)}`,
    ).expect(200);
    expect(JSON.stringify(next.body.events)).not.toContain(candidateText);
    expect(JSON.stringify(next.body.events)).not.toContain(privateText);
    expect(JSON.stringify(next.body.events)).toContain('공개 대화 확인');

    const restRead = await agentGet(`/agent/rooms/${roomId}/messages`).expect(200);
    expect.soft(JSON.stringify(restRead.body)).not.toContain(candidateText);
    expect.soft(JSON.stringify(restRead.body)).not.toContain(privateText);
    expect.soft(JSON.stringify(restRead.body)).toContain('공개 대화 확인');
    // Query secrets on agent endpoints are refused.
    await agentGet(`/agent/whoami?token=${claimed.body.access_token}`).expect(400);
    await agentGet('/agent/whoami?pass=guess').expect(400);
  });

  it('US2.9/US3.3 second exchange locks the link, revokes derived credentials and keeps other accounts', async () => {
    const s = await owner();
    const { token } = await issue(s);
    const first = await http().post('/join/exchange').send({ token, provider: 'dots' }).expect(200);
    const second = await http()
      .post('/join/exchange')
      .send({ token, provider: 'muse' })
      .expect(400);
    expect(second.body).toEqual({ error: 'link_invalid', message: JOIN_MESSAGES.link_invalid });
    // The first request and claim key are dead; the lock is in the owner's audit, visible only to them.
    const claim = await http()
      .post('/join/claim')
      .send({ claim_key: first.body.claim_key })
      .expect(400);
    expect(claim.body).toEqual({ error: 'link_invalid', message: JOIN_MESSAGES.link_invalid });
    const events = await s.get('/audit/connection-entries').expect(200);
    expect(events.body.some((e: { kind: string }) => e.kind === 'link_locked')).toBe(true);
    expect(JSON.stringify(events.body)).not.toContain(token);
    expect(JSON.stringify(events.body)).not.toContain(first.body.claim_key);
    const alert = await s.get('/pair/links/current').expect(200);
    expect(alert.body).toMatchObject({
      request_id: first.body.request_id,
      alert: JOIN_MESSAGES.link_locked,
      alert_kind: 'link_locked',
    });
    const fresh = await issue(s);
    const freshCurrent = await s.get('/pair/links/current').expect(200);
    expect(freshCurrent.body.request_id).toBe(fresh.issued.request_id);
    expect(freshCurrent.body.alert).toBeUndefined();
    // GET after lock is invalid too.
    await http().get(`/join?token=${token}`).expect(404);
  });

  it('US3.1 link lives 10 minutes: exchange works at 599s and fails at 600s', async () => {
    const early = await owner('일찍');
    const earlyLink = await issue(early);
    clock.advance(599_000);
    await http().post('/join/exchange').send({ token: earlyLink.token }).expect(200);

    const late = await owner('늦게');
    const lateLink = await issue(late);
    clock.advance(600_000);
    const expired = await http().post('/join/exchange').send({ token: lateLink.token }).expect(400);
    expect(expired.body.message).toBe(JOIN_MESSAGES.link_invalid);
    expect(
      await prisma().agentGrant.count({
        where: { userId: late.userId, transport: 'connection_link' },
      }),
    ).toBe(0);
    const row = await prisma().connectionLink.findUniqueOrThrow({
      where: { secretHash: (await import('../src/auth/crypto.js')).sha256(lateLink.token) },
    });
    expect(row.status).toBe('revoked');
  });

  it('US3.2 wrong 4-digit code 5 times discards the request with 429 and no anomaly alert', async () => {
    const s = await owner();
    const { token } = await issue(s);
    const ex = await http().post('/join/exchange').send({ token }).expect(200);
    const wrong = ex.body.user_code === '0000' ? '0001' : '0000';
    for (let i = 0; i < 4; i++) {
      const res = await s
        .post(`/pair/links/${ex.body.request_id}/decision`, { approve: true, user_code: wrong })
        .expect(400);
      expect(res.body.error).toBe('code_mismatch');
    }
    const fifth = await s
      .post(`/pair/links/${ex.body.request_id}/decision`, { approve: true, user_code: wrong })
      .expect(429);
    expect(fifth.body.message).toBe(JOIN_MESSAGES.rate_limited);
    // Sixth attempt cannot approve; the claim key is gone and the request is discarded.
    await s
      .post(`/pair/links/${ex.body.request_id}/decision`, {
        approve: true,
        user_code: ex.body.user_code,
      })
      .expect(400);
    await http().post('/join/claim').send({ claim_key: ex.body.claim_key }).expect(400);
    const events = await s.get('/audit/connection-entries').expect(200);
    expect(
      events.body.filter((e: { kind: string }) => e.kind === 'link_code_mismatch'),
    ).toHaveLength(5);
    expect(events.body.some((e: { kind: string }) => e.kind === 'anomaly_disconnected')).toBe(
      false,
    );
  });

  it('US3.5 other accounts cannot approve; rejection ends the request and keeps an existing connection', async () => {
    const a = await owner('가나');
    const b = await owner('다라');
    const { token } = await issue(a);
    const ex = await http().post('/join/exchange').send({ token }).expect(200);
    await b
      .post(`/pair/links/${ex.body.request_id}/decision`, {
        approve: true,
        user_code: ex.body.user_code,
      })
      .expect(404);
    await a.post(`/pair/links/${ex.body.request_id}/decision`, { approve: false }).expect(200);
    expect(
      (await http().post('/join/claim').send({ claim_key: ex.body.claim_key }).expect(400)).body
        .message,
    ).toBe(JOIN_MESSAGES.link_invalid);
    const audit = await a.get('/audit/connection-entries').expect(200);
    expect(audit.body.some((e: { kind: string }) => e.kind === 'link_rejected')).toBe(true);
  });
});
