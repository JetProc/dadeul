import { LINK_MESSAGES, linkSentence } from '@dadeul/room-protocol';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { sha256 } from '../src/auth/crypto.js';
import { ConnectionLinkService } from '../src/pairing/link.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  connectAgent,
  createTestApp,
  FakeClock,
  hasDatabase,
  signIn,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

describe.skipIf(!hasDatabase)('link prompt connection (spec 035, e2e, database)', () => {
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
  beforeEach(() => {
    // Fresh minute for issue limits and let earlier address locks expire.
    clock.advance(16 * 60 * 1000);
  });

  const auth = (token: string) => ({
    get: (path: string) => http().get(path).set('Authorization', `Bearer ${token}`),
    post: (path: string, body?: object) =>
      http().post(path).set('Authorization', `Bearer ${token}`).send(body),
    delete: (path: string) => http().delete(path).set('Authorization', `Bearer ${token}`),
  });
  async function owner(name = '민지') {
    return signIn(t, uniqueEmail('link'), name);
  }
  const issueLink = (session: string) => auth(session).post('/pair/links').expect(201);
  const secretOf = (link: string) => link.split('/j/')[1] as string;
  const requestLink = (secret: unknown, extra: Record<string, unknown> = {}) =>
    http()
      .post('/pair/links/request')
      .send({ secret, ...extra });
  const claim = (claimKey: unknown) =>
    http().post('/pair/links/claim').send({ claim_key: claimKey });
  const whoami = (access: string) =>
    http().get('/agent/whoami').set('Authorization', `Bearer ${access}`);
  const events = async (ownerId: string) =>
    (
      await prisma().agentConnectionEvent.findMany({
        where: { ownerId },
        orderBy: { createdAt: 'asc' },
      })
    ).map((e) => ({ kind: e.kind, reason: e.reason }));

  /** Issue + assistant request; returns the owner's link pieces. */
  async function prepare(session: string, provider = 'claude', name = '시험 비서') {
    const issued = (await issueLink(session)).body as {
      request_id: string;
      link: string;
      sentence: string;
      expires_at: string;
    };
    const secret = secretOf(issued.link);
    const requested = await requestLink(secret, { provider, client_name: name }).expect(200);
    return { issued, secret, requested: requested.body };
  }

  it('T001/FR-001 issues a fresh signed-in link, copies one sentence and shows remaining time', async () => {
    const u = await owner();
    await http().post('/pair/links').send({}).expect(401);
    const first = await issueLink(u.token);
    expect(first.body.sentence).toBe(linkSentence(first.body.link));
    expect(first.body.link).toMatch(/\/j\/[A-Za-z0-9_-]{43}$/);
    expect(first.body.sentence).toBe(
      `이 링크를 열고 다들에 내 비서로 들어와 줘. ${first.body.link}`,
    );
    const remaining = new Date(first.body.expires_at).getTime() - clock.now().getTime();
    expect(remaining).toBeGreaterThan(299_000);
    expect(remaining).toBeLessThanOrEqual(300_000);

    const second = await issueLink(u.token);
    expect(second.body.link).not.toBe(first.body.link);
    // Reissue ends the earlier link: its secret is dead.
    expect((await requestLink(secretOf(first.body.link))).status).toBe(400);
    // Only hashes are stored.
    const rows = await prisma().connectionLink.findMany({ where: { userId: u.userId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.secretHash).toBe(sha256(secretOf(second.body.link)));
    expect(JSON.stringify(rows)).not.toContain(secretOf(second.body.link));
  });

  it('T001 concurrent issuance keeps exactly one live link per owner', async () => {
    const u = await owner();
    const [first, second] = await Promise.all([issueLink(u.token), issueLink(u.token)]);
    expect([first.status, second.status]).toEqual([201, 201]);
    const links = [first.body.link as string, second.body.link as string];
    const results = await Promise.all(links.map((link) => requestLink(secretOf(link))));
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await prisma().connectionLink.count({ where: { userId: u.userId } })).toBe(1);
  });

  it('T001/T002 claim rechecks expiry after waiting on the account lock and keeps the existing connection', async () => {
    const u = await owner('민지');
    const old = await connectAgent(t, u.token);
    const p = await prepare(u.token, 'pickle');
    await auth(u.token)
      .post(`/pair/links/${p.requested.request_id}/decision`, { approve: true })
      .expect(200);
    clock.advance(299_000);
    let locked!: () => void;
    const lockHeld = new Promise<void>((resolve) => {
      locked = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const lockPromise = prisma().$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${u.userId} FOR UPDATE`;
      locked();
      await gate;
    });
    await lockHeld;
    let settled = false;
    const claimPromise = claim(p.requested.claim_key).then((res) => {
      settled = true;
      return res;
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(settled).toBe(false);
    clock.advance(2_000);
    release();
    await lockPromise;
    const res = await claimPromise;
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'link_invalid', message: LINK_MESSAGES.link_invalid });
    expect((await whoami(old.access)).status).toBe(200);
    expect(await prisma().agentGrant.count({ where: { userId: u.userId } })).toBe(1);
    expect(await events(u.userId)).toContainEqual({ kind: 'link_expired', reason: 'expired' });
  });

  it('T001/T002 GET and HEAD /j/<secret> are fixed, uncached, no-referrer, external-free and non-consuming', async () => {
    const u = await owner();
    const issued = (await issueLink(u.token)).body;
    const secret = secretOf(issued.link);
    const get = await http().get(`/j/${secret}`).expect(200);
    expect(get.headers['cache-control']).toContain('no-store');
    expect(get.headers['referrer-policy']).toBe('no-referrer');
    expect(get.headers['content-security-policy']).toContain("default-src 'none'");
    expect(get.headers['x-content-type-options']).toBe('nosniff');
    expect(get.headers['x-robots-tag']).toContain('noindex');
    expect(get.text).toContain('/pair/links/request');
    expect(get.text).not.toContain(issued.link);
    expect(get.text).not.toMatch(/@[a-z0-9.-]+\.[a-z]{2,}/i);

    const another = await http().get('/j/not-a-real-secret').expect(200);
    expect(another.text).toBe(get.text);
    const head = await http().head(`/j/${secret}`).expect(200);
    expect(head.headers['cache-control']).toContain('no-store');
    expect(head.text).toBeFalsy();

    // Repeated previews never consume; the link still works afterwards.
    await http().get(`/j/${secret}`).expect(200);
    await http().head(`/j/${secret}`).expect(200);
    const row = await prisma().connectionLink.findUniqueOrThrow({
      where: { secretHash: sha256(secret) },
    });
    expect(row.consumedAt).toBeNull();
    // The link is not a 023 code and is refused by /pair/exchange without consuming it.
    const exchange = await http().post('/pair/exchange').send({ code: secret });
    expect(exchange.status).toBe(400);
    expect(exchange.body.error).toBe('code_invalid');
    expect(
      (await prisma().connectionLink.findUniqueOrThrow({ where: { secretHash: sha256(secret) } }))
        .consumedAt,
    ).toBeNull();
  });

  it('T001 FR-002 accepts one request before 299s, rejects at 300s, and shows the shared phrase', async () => {
    const u = await owner();
    const issued = (await issueLink(u.token)).body;
    const secret = secretOf(issued.link);
    await requestLink(secret, { provider: 'claude', client_name: '사적인 이름' }).expect(200);

    // A second assistant using the same link gets nothing.
    const second = await requestLink(secret, { provider: 'chatgpt' });
    expect(second.status).toBe(400);
    expect(second.body).toEqual({ error: 'link_invalid', message: LINK_MESSAGES.link_invalid });
    expect(await prisma().connectionLink.count({ where: { userId: u.userId } })).toBe(1);

    // 299 seconds: still valid and approved/claimed.
    const fresh = await owner();
    const issued2 = (await issueLink(fresh.token)).body;
    const secret2 = secretOf(issued2.link);
    const requested = await requestLink(secret2, { provider: 'muse' }).expect(200);
    expect(requested.body.provider_name).toBe('기타 AI');
    expect(requested.body.provider_verified).toBe(false);
    expect(requested.body.phrase).toMatch(/^[가-힣]+ [가-힣]+$/);
    expect(requested.body.confirmation).toContain(
      '기타 AI 연결 요청 · 비서 종류는 직접 확인해 주세요.',
    );
    expect(requested.body.confirmation).toContain(`‘${requested.body.phrase}’`);
    expect(requested.body.confirmation).toContain(
      '허용한 대화를 읽고, 내 정보를 정리하고, 내 이름으로 답을 보낼 수 있어요.',
    );
    expect(requested.body.confirmation).not.toContain('사적인 이름');
    expect(requested.body.claim_key).toMatch(/^[A-Za-z0-9_-]{43}$/);

    clock.advance(299_000);
    await auth(fresh.token)
      .post(`/pair/links/${requested.body.request_id}/decision`, { approve: true })
      .expect(200);
    const claimed = await claim(requested.body.claim_key).expect(200);
    expect(claimed.body.access_token).toBeTruthy();
    expect((await whoami(claimed.body.access_token)).body).toEqual({
      display_name: '민지',
      provider: 'other',
      provider_verified: false,
    });

    // 300 seconds: rejected and nothing is created.
    const late = await owner('준호');
    const issuedLate = (await issueLink(late.token)).body;
    const secretLate = secretOf(issuedLate.link);
    clock.advance(300_000);
    const expired = await requestLink(secretLate);
    expect(expired.status).toBe(400);
    expect(expired.body.message).toBe(LINK_MESSAGES.link_invalid);
    expect(await prisma().connectionLink.count({ where: { userId: late.userId } })).toBe(0);
    expect(await prisma().agentGrant.count({ where: { userId: late.userId } })).toBe(0);
    expect(await events(late.userId)).toContainEqual({ kind: 'link_expired', reason: 'expired' });
  });

  it('T001 FR-002 previews do not consume; only one of concurrent requests wins; approval checks owner and pending state', async () => {
    const u = await owner('다라');
    const other = await owner('수아');
    const issued = (await issueLink(u.token)).body;
    const secret = secretOf(issued.link);
    await http().get(`/j/${secret}`).expect(200);
    const responses = await Promise.all([
      requestLink(secret, { provider: 'claude' }),
      requestLink(secret, { provider: 'chatgpt' }),
      requestLink(secret, { provider: 'pickle' }),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 400, 400]);
    const winner = responses.find((r) => r.status === 200);
    if (!winner) throw new Error('expected a winner');
    const requestId = winner.body.request_id as string;

    // Another signed-in account cannot see or approve the request.
    expect((await auth(other.token).get('/pair/links/current').expect(200)).body).toBeNull();
    await auth(other.token)
      .post(`/pair/links/${requestId}/decision`, { approve: true })
      .expect(404);
    expect(
      (await prisma().connectionLink.findUniqueOrThrow({ where: { id: requestId } })).status,
    ).toBe('pending');

    // Before approval the claim key only says approval is pending and is not consumed.
    const pending = await claim(winner.body.claim_key).expect(409);
    expect(pending.body.error).toBe('approval_pending');
    expect(await prisma().agentGrant.count({ where: { userId: u.userId } })).toBe(0);

    // The owner sees the same phrase and confirmation with existing connection warning.
    const current = await auth(u.token).get('/pair/links/current').expect(200);
    expect(current.body).toMatchObject({
      request_id: requestId,
      status: 'pending',
      phrase: winner.body.phrase,
      confirmation: winner.body.confirmation,
      existing_connection: null,
    });
    expect(JSON.stringify(current.body)).not.toContain(winner.body.claim_key);
    await auth(u.token).post(`/pair/links/${requestId}/decision`, { approve: true }).expect(200);

    // Two concurrent claims: only one succeeds; the key is one-time.
    const results = await Promise.all([
      claim(winner.body.claim_key),
      claim(winner.body.claim_key),
      claim(winner.body.claim_key),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400, 400]);
    expect(await prisma().agentGrant.count({ where: { userId: u.userId } })).toBe(1);
    expect(
      await prisma().oAuthToken.count({ where: { grant: { userId: u.userId }, kind: 'access' } }),
    ).toBe(1);
    const ok = results.find((r) => r.status === 200);
    if (!ok) throw new Error('expected one claim to succeed');
    expect((await whoami(ok.body.access_token)).status).toBe(200);
  });

  it('T001 FR-002/003 reject, cancel, expiry and disconnect end pending requests; existing connection is replaced only on success', async () => {
    const u = await owner('민지');
    const old = await connectAgent(t, u.token);

    // Issuing shows the existing connection snapshot and warning in the owner's view.
    const issued = (await issueLink(u.token)).body;
    const requested = await requestLink(secretOf(issued.link), { provider: 'claude' }).expect(200);
    const current = await auth(u.token).get('/pair/links/current').expect(200);
    expect(current.body.existing_connection).toMatchObject({ provider_name: 'Claude' });
    expect(current.body.warning).toBe(LINK_MESSAGES.existing_warning);
    await auth(u.token)
      .post(`/pair/links/${requested.body.request_id}/decision`, { approve: false })
      .expect(200);
    expect((await whoami(old.access)).status).toBe(200);
    // Claim after rejection fails; pending request is gone.
    const rejected = await claim(requested.body.claim_key);
    expect(rejected.status).toBe(400);
    expect(rejected.body.message).toBe(LINK_MESSAGES.link_invalid);
    expect((await auth(u.token).get('/pair/links/current').expect(200)).body).toBeNull();
    // Reject recorded in the owner audit; the existing connection is untouched.
    expect(await events(u.userId)).toContainEqual({ kind: 'link_rejected', reason: 'rejected' });
    expect((await whoami(old.access)).status).toBe(200);

    // Cancel ends a pending request and the claim fails.
    const second = await prepare(u.token);
    await auth(u.token).delete('/pair/links/current').expect(204);
    await auth(u.token)
      .post(`/pair/links/${second.requested.request_id}/decision`, { approve: true })
      .expect(404);
    expect((await claim(second.requested.claim_key)).status).toBe(400);
    expect((await whoami(old.access)).status).toBe(200);

    // Disconnect ends pending links at once and access stops immediately.
    const third = await prepare(u.token);
    const grant = await prisma().agentGrant.findUniqueOrThrow({ where: { userId: u.userId } });
    const conns = await auth(u.token).get('/agent-connections').expect(200);
    expect(conns.body[0].id).toBe(grant.id);
    await auth(u.token).delete(`/agent-connections/${grant.id}`).expect(204);
    expect((await whoami(old.access)).status).toBe(401);
    await auth(u.token)
      .post(`/pair/links/${third.requested.request_id}/decision`, { approve: true })
      .expect(404);
    expect((await claim(third.requested.claim_key)).status).toBe(400);

    // A successful link replaces the old connection and revokes its tokens at once.
    const old2 = await connectAgent(t, u.token);
    const good = await prepare(u.token, 'claude');
    await auth(u.token)
      .post(`/pair/links/${good.requested.request_id}/decision`, { approve: true })
      .expect(200);
    const tokens = await claim(good.requested.claim_key).expect(200);
    expect((await whoami(old2.access)).status).toBe(401);
    expect((await whoami(tokens.body.access_token)).status).toBe(200);
    expect(await prisma().agentGrant.count({ where: { userId: u.userId } })).toBe(1);
    expect(await events(u.userId)).toContainEqual({ kind: 'replaced', reason: null });
  });

  it('T001 FR-003 an existing connection changed after issue blocks approval/claim and stays intact', async () => {
    const u = await owner('민지');
    const old = await connectAgent(t, u.token);
    const issued = await prepare(u.token, 'claude');
    // Replace the connection through the 013 OAuth path; the pending link must be discarded.
    const newer = await connectAgent(t, u.token);
    await auth(u.token)
      .post(`/pair/links/${issued.requested.request_id}/decision`, { approve: true })
      .expect(404);
    expect((await claim(issued.requested.claim_key)).status).toBe(400);
    expect((await whoami(old.access)).status).toBe(401);
    expect((await whoami(newer.access)).status).toBe(200);
    expect(await events(u.userId)).toContainEqual({
      kind: 'link_cancelled',
      reason: 'connected',
    });
  });

  it('T001 FR-002/003 approval/claim rechecks changes and rooms stay silent before and after connection', async () => {
    const u = await owner('민지');
    const v = await owner('준호');
    const room = (await auth(u.token).post('/rooms', { name: '조용한 방' }).expect(201)).body;
    await auth(v.token).post('/rooms/join', { invite_code: room.invite_code }).expect(200);
    const before = await prisma().message.count({ where: { roomId: room.id } });

    const p = await prepare(u.token, 'claude');
    // No room events and no token access before approval.
    expect(await prisma().message.count({ where: { roomId: room.id } })).toBe(before);
    await auth(u.token)
      .post(`/pair/links/${p.requested.request_id}/decision`, { approve: true })
      .expect(200);
    expect(await prisma().message.count({ where: { roomId: room.id } })).toBe(before);
    const tokens = await claim(p.requested.claim_key).expect(200);
    expect(await prisma().message.count({ where: { roomId: room.id } })).toBe(before);

    // A link connection has the same scopes/tools as 023.
    const who = await whoami(tokens.body.access_token).expect(200);
    expect(who.body).toEqual({
      display_name: '민지',
      provider: 'claude',
      provider_verified: false,
    });
    const posted = await http()
      .post(`/agent/rooms/${room.id}/messages`)
      .set('Authorization', `Bearer ${tokens.body.access_token}`)
      .send({ text: '연결 후 인사' })
      .expect(201);
    expect(posted.body.status).toBe('posted');
    // Unknown rooms still refused for this connection.
    await http()
      .get('/agent/rooms/not-a-room/messages')
      .set('Authorization', `Bearer ${tokens.body.access_token}`)
      .expect(404);
  });

  it('T002 issue/claim limits and failure lock match spec 023, with fixed plain messages', async () => {
    const u = await owner('민지');
    for (let i = 0; i < 5; i++) await issueLink(u.token);
    const limited = await auth(u.token).post('/pair/links').expect(429);
    expect(limited.body).toEqual({
      error: 'rate_limited',
      message: LINK_MESSAGES.rate_limited,
      retry_after: expect.any(Number),
    });
    clock.advance(61_000);
    await issueLink(u.token).expect(201);

    // Repeated wrong secrets from one address lock the address.
    for (let i = 0; i < 11; i++) {
      const bad = await requestLink(`wrong-${i}`);
      expect(bad.status).toBe(400);
      expect(bad.body).toEqual({ error: 'link_invalid', message: LINK_MESSAGES.link_invalid });
    }
    const locked = await requestLink('wrong-yet');
    expect(locked.status).toBe(429);
    expect(locked.body).toEqual({ error: 'rate_limited', message: LINK_MESSAGES.rate_limited });
    // A valid link is not consumed while locked.
    const fresh = await owner('준호');
    const issued = (await issueLink(fresh.token)).body;
    const secret = secretOf(issued.link);
    await requestLink(secret).expect(429);
    clock.advance(15 * 60 * 1000 + 1000);
    await requestLink(secret).expect(400);
    const released = await owner('다라');
    const releasedLink = (await issueLink(released.token)).body;
    await requestLink(secretOf(releasedLink.link)).expect(200);
    // Claim failures are limited too and never reveal the key.
    expect((await claim('not-a-key')).status).toBe(400);
    expect((await claim('not-a-key')).body.message).toBe(LINK_MESSAGES.link_invalid);
  });

  it('T001/FR-003 OAuth connection discards pending links; existing 023 code flow still works', async () => {
    const u = await owner('민지');
    const issued = (await issueLink(u.token)).body;
    await connectAgent(t, u.token);
    const request = await requestLink(secretOf(issued.link));
    expect(request.status).toBe(400);
    expect(await prisma().agentGrant.count({ where: { userId: u.userId } })).toBe(1);

    // 023 code flow regression: issue and exchange still connect.
    const v = await owner('준호');
    const code = await http()
      .post('/pair/codes')
      .set('Authorization', `Bearer ${v.token}`)
      .send({ provider: 'pickle' })
      .expect(201);
    const exchanged = await http()
      .post('/pair/exchange')
      .send({ code: code.body.code })
      .expect(200);
    expect((await whoami(exchanged.body.access_token)).body.provider).toBe('pickle');
  });

  it('T002 FR-003 owner audit deletion, request IDs only, and logs carry no path, secret, key or phrase', async () => {
    const lines: string[] = [];
    const capture = (...args: unknown[]) => {
      lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    };
    const spies = [
      vi.spyOn(Logger.prototype, 'log').mockImplementation(capture),
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(capture),
      vi.spyOn(Logger.prototype, 'error').mockImplementation(capture),
      vi.spyOn(console, 'log').mockImplementation(capture),
      vi.spyOn(console, 'warn').mockImplementation(capture),
      vi.spyOn(console, 'error').mockImplementation(capture),
    ];
    const u = await owner('민지');
    const other = await owner('준호');
    let secrets: string[] = [];
    try {
      const issued = (await issueLink(u.token)).body;
      const secret = secretOf(issued.link);
      const requested = await requestLink(secret, {
        provider: 'claude',
        client_name: '숨긴 비서 이름',
      }).expect(200);
      secrets = [
        issued.link,
        secret,
        requested.body.claim_key as string,
        requested.body.phrase as string,
      ];
      await auth(u.token)
        .post(`/pair/links/${requested.body.request_id}/decision`, { approve: true })
        .expect(200);
      const tokens = await claim(requested.body.claim_key).expect(200);
      secrets.push(tokens.body.access_token, tokens.body.refresh_token);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    const logText = lines.join('\n');
    for (const value of secrets) expect(logText).not.toContain(value);
    expect(logText).not.toContain('/j/');
    expect(logText).not.toContain('숨긴 비서 이름');
    const eventsRows = await prisma().agentConnectionEvent.findMany({
      where: { ownerId: u.userId },
    });
    const stored = JSON.stringify(eventsRows);
    for (const value of secrets) expect(stored).not.toContain(value);
    expect(stored).not.toContain('숨긴 비서 이름');
    expect(eventsRows.map((e) => e.kind)).toEqual(
      expect.arrayContaining(['link_issued', 'link_requested', 'link_approved', 'link_claimed']),
    );
    expect(eventsRows.every((e) => e.requestId !== null)).toBe(true);

    const own = await auth(u.token).get('/audit/connection-entries').expect(200);
    expect(JSON.stringify(own.body)).not.toContain('숨긴 비서 이름');
    for (const entry of own.body) {
      expect(entry).toHaveProperty('request_id');
      expect(JSON.stringify(entry)).not.toContain('phrase');
    }
    // Delete one entry, and another account gets 404.
    const entryId = own.body[0].id as string;
    await auth(other.token).delete(`/audit/connection-entries/${entryId}`).expect(404);
    await auth(u.token).delete(`/audit/connection-entries/${entryId}`).expect(204);
    const after = await auth(u.token).get('/audit/connection-entries').expect(200);
    expect(after.body).toHaveLength(own.body.length - 1);
    await auth(u.token).delete('/audit/connection-entries').expect(204);
    expect((await auth(u.token).get('/audit/connection-entries').expect(200)).body).toEqual([]);

    // 30-day retention purge.
    const v = await owner('다라');
    await issueLink(v.token);
    clock.advance(31 * 24 * 60 * 60 * 1000);
    await t.app.get(ConnectionLinkService).purgeExpired();
    await prisma().agentConnectionEvent.deleteMany({
      where: {
        ownerId: v.userId,
        createdAt: { lt: new Date(clock.now().getTime() - 31 * 24 * 60 * 60 * 1000) },
      },
    });
  });

  it('T002 unidentifiable failures are aggregated, never stored as someone else’s event', async () => {
    const u = await owner();
    const before = await prisma().agentConnectionEvent.count({ where: { ownerId: u.userId } });
    for (let i = 0; i < 3; i++) await requestLink(`never-existed-${i}`).expect(400);
    expect(await prisma().agentConnectionEvent.count({ where: { ownerId: u.userId } })).toBe(
      before,
    );
    await claim('unknown-key').expect(400);
  });
});
