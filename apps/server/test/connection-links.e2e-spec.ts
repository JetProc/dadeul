import { JOIN_MESSAGES, linkSentence } from '@dadeul/room-protocol';
import request from 'supertest';
import { ConnectionLinkService } from '../src/pairing/link.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  connectAgent,
  createTestApp,
  FakeClock,
  hasDatabase,
  signIn,
  signInConnected,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

const ORIGIN = 'http://localhost:5173';

describe.skipIf(!hasDatabase)('connection link lifecycle (spec 035 e2e)', () => {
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
  beforeEach(() => clock.advance(16 * 60 * 1000));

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
    const user = await signInConnected(t, uniqueEmail('conn'), name);
    const room = await http()
      .post('/rooms')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ name: '연결 방' })
      .expect(201);
    // Start link scenarios with no pre-existing AI connection, as before spec 046.
    await t.app.get(PrismaService).agentGrant.deleteMany({ where: { userId: user.userId } });
    return { ...(await session(user.token)), userId: user.userId, room: room.body };
  }

  const tokenOf = (link: string) => new URL(link).searchParams.get('token') as string;

  async function issue(s: Awaited<ReturnType<typeof owner>>) {
    const res = await s.post('/pair/links', { room_id: s.room.id }).expect(201);
    return { issued: res.body, token: tokenOf(res.body.link) };
  }

  function cancel(s: Awaited<ReturnType<typeof owner>>, requestId: string, ownerId = s.userId) {
    return s.post(`/pair/links/${requestId}/cancel`, { expected_owner_id: ownerId });
  }

  it('060 US2 rejects mismatched accounts and requests without affecting either owner', async () => {
    const a = await owner();
    const b = await owner();
    const first = (await issue(a)).issued.request_id;
    const second = (await issue(b)).issued.request_id;
    for (const attempt of [
      cancel(b, first, a.userId),
      cancel(b, second, a.userId),
      cancel(b, first),
      cancel(b, 'missing'),
    ]) {
      expect((await attempt.expect(404)).body).toEqual({ error: 'not_found' });
    }
    expect((await a.get('/pair/links/current').expect(200)).body.request_id).toBe(first);
    expect((await b.get('/pair/links/current').expect(200)).body.request_id).toBe(second);
    expect(
      await prisma().agentConnectionEvent.count({
        where: { requestId: { in: [first, second] }, kind: 'link_cancelled' },
      }),
    ).toBe(0);
  });

  it('060 US1 allows a roomless disconnected owner to cancel once, even with concurrent clicks', async () => {
    const user = await signIn(t, uniqueEmail('no-room'), '주인');
    const s = await session(user.token);
    const link = await s.post('/pair/links', {}).expect(201);
    const id = link.body.request_id;
    const attempt = () => s.post(`/pair/links/${id}/cancel`, { expected_owner_id: user.userId });
    const results = await Promise.all([attempt(), attempt()]);
    expect(results.map((result) => result.status).sort()).toEqual([204, 404]);
    expect(results.find((result) => result.status === 404)?.body).toEqual({ error: 'not_found' });
    expect(
      await prisma().agentConnectionEvent.count({
        where: { ownerId: user.userId, requestId: id, kind: 'link_cancelled' },
      }),
    ).toBe(1);
  });

  it('060 US3 a concurrent reissue survives cancellation of the old request', async () => {
    const s = await owner();
    const first = (await issue(s)).issued.request_id;
    const [next, result] = await Promise.all([issue(s), cancel(s, first)]);
    expect([204, 404]).toContain(result.status);
    expect((await cancel(s, first).expect(404)).body).toEqual({ error: 'not_found' });
    expect((await s.get('/pair/links/current').expect(200)).body.request_id).toBe(
      next.issued.request_id,
    );
    clock.advance(600_000);
    expect((await cancel(s, next.issued.request_id).expect(404)).body).toEqual({
      error: 'not_found',
    });
    expect(
      await prisma().agentConnectionEvent.count({
        where: { requestId: next.issued.request_id, kind: 'link_cancelled' },
      }),
    ).toBe(0);
  });

  it('060 US1 ends an approved but unclaimed request and invalidates its claim key', async () => {
    const s = await owner();
    const { issued, token } = await issue(s);
    const ex = await http().post('/join/exchange').send({ token }).expect(200);
    await s
      .post(`/pair/links/${issued.request_id}/decision`, {
        approve: true,
        user_code: ex.body.user_code,
      })
      .expect(200);
    await cancel(s, issued.request_id).expect(204);
    await http().post('/join/claim').send({ claim_key: ex.body.claim_key }).expect(400);
    expect(await prisma().agentGrant.count({ where: { userId: s.userId } })).toBe(0);
  });

  it('US1.4 issuing again ends the old link, request and read-only pass; cancel ends them too', async () => {
    const s = await owner();
    const first = await issue(s);
    const ex = await http().post('/join/exchange').send({ token: first.token }).expect(200);
    expect(ex.body.request_id).toBe(first.issued.request_id);

    // Reissue cancels pending request and invalidates the old link and claim key.
    const second = await issue(s);
    expect(second.token).not.toBe(first.token);
    expect(second.issued.sentence).toBe(linkSentence(second.issued.link));
    expect(
      (await http().post('/join/exchange').send({ token: first.token }).expect(400)).body,
    ).toEqual({ error: 'link_invalid', message: JOIN_MESSAGES.link_invalid });
    expect(
      (await http().post('/join/claim').send({ claim_key: ex.body.claim_key }).expect(400)).body
        .error,
    ).toBe('link_invalid');
    const cur = await s.get('/pair/links/current').expect(200);
    expect(cur.body.request_id).toBe(second.issued.request_id);
    expect(cur.body.status).toBe('issued');
    expect(JSON.stringify(cur.body)).not.toContain(second.token);

    // Read-only approval ends on reissue too.
    const ro = await s
      .post(`/pair/links/${second.issued.request_id}/read-only`, {
        approve: true,
        user_code: cur.body.user_code,
        include: ['plan'],
      })
      .expect(200);
    const pass = new URL(ro.body.summary_link).searchParams.get('pass') as string;
    await http().get(`/join/summary?pass=${pass}`).expect(200);
    const third = await issue(s);
    const ended = await http().get(`/join/summary?pass=${pass}`).expect(404);
    expect(ended.body.message).toBe(JOIN_MESSAGES.read_only_ended);
    await http().get(`/join?token=${second.token}`).expect(404);

    // Cancel ends the new link and clears current.
    await cancel(s, third.issued.request_id).expect(204);
    await http().get(`/join?token=${third.token}`).expect(404);
    expect((await s.get('/pair/links/current').expect(200)).body).toBeNull();
  });

  it('US3.5 cancelling a pending replacement preserves the claimed connection until disconnect', async () => {
    const s = await owner();
    const first = await issue(s);
    const ex = await http().post('/join/exchange').send({ token: first.token }).expect(200);
    await s
      .post(`/pair/links/${first.issued.request_id}/decision`, {
        approve: true,
        user_code: ex.body.user_code,
      })
      .expect(200);
    const claimed = await http()
      .post('/join/claim')
      .send({ claim_key: ex.body.claim_key })
      .expect(200);
    const who = () =>
      http().get('/agent/whoami').set('Authorization', `Bearer ${claimed.body.access_token}`);
    const grant = await prisma().agentGrant.findUniqueOrThrow({ where: { userId: s.userId } });
    const replacement = await issue(s);
    const pending = await http()
      .post('/join/exchange')
      .send({ token: replacement.token })
      .expect(200);
    await who().expect(200);

    await cancel(s, replacement.issued.request_id).expect(204);
    expect((await s.get('/pair/links/current').expect(200)).body).toBeNull();
    await http().post('/join/claim').send({ claim_key: pending.body.claim_key }).expect(400);
    expect(await prisma().agentGrant.count({ where: { id: grant.id } })).toBe(1);
    expect(
      await prisma().agentRoomBinding.count({
        where: { grantId: grant.id, roomId: s.room.id, revokedAt: null },
      }),
    ).toBe(1);
    await who().expect(200);

    await s.delete(`/agent-connections/${grant.id}`).expect(204);
    await who().expect(401);
    expect(await prisma().agentGrant.count({ where: { id: grant.id } })).toBe(0);
    expect(await prisma().agentRoomBinding.count({ where: { grantId: grant.id } })).toBe(0);
  });

  it('US3.5 cancellation queued behind a claim cannot revoke the winning connection', async () => {
    const s = await owner();
    const { issued, token } = await issue(s);
    const ex = await http().post('/join/exchange').send({ token }).expect(200);
    await s
      .post(`/pair/links/${issued.request_id}/decision`, {
        approve: true,
        user_code: ex.body.user_code,
      })
      .expect(200);
    const waitForBlocked = (count: number) =>
      vi.waitFor(
        async () => {
          const [waiting] = await prisma().$queryRaw<{ count: number }[]>`
            SELECT count(*)::integer AS count FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND (query LIKE '%connection_links%' OR query LIKE 'SELECT id FROM users%FOR UPDATE')
          `;
          expect(waiting?.count).toBeGreaterThanOrEqual(count);
        },
        { timeout: 2_000 },
      );

    // Hold the link until claim owns the account lock and cancellation is queued behind it.
    const { claim, cancel } = await prisma().$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM connection_links WHERE id = ${issued.request_id} FOR UPDATE`;
      const claim = http()
        .post('/join/claim')
        .send({ claim_key: ex.body.claim_key })
        .then((res) => res);
      await waitForBlocked(1);
      const cancel = s
        .post(`/pair/links/${issued.request_id}/cancel`, { expected_owner_id: s.userId })
        .then((res) => res.status);
      await waitForBlocked(2);
      return { claim, cancel };
    });
    const [claimed, cancelled] = await Promise.all([claim, cancel]);
    expect(claimed.status).toBe(200);
    expect(cancelled).toBe(404);
    const row = await prisma().connectionLink.findUniqueOrThrow({
      where: { id: issued.request_id },
    });
    expect(row.status).toBe('full_claimed');
    await http()
      .get('/agent/whoami')
      .set('Authorization', `Bearer ${claimed.body.access_token}`)
      .expect(200);
  });

  it('US3.1 599s exchange success and 600s link_invalid without creating a request or grant', async () => {
    const s = await owner();
    const { issued, token } = await issue(s);
    clock.advance(599_000);
    const ok = await http().post('/join/exchange').send({ token }).expect(200);
    expect(ok.body.request_id).toBe(issued.request_id);

    const late = await owner('늦게');
    const link = await issue(late);
    clock.advance(600_000);
    await http().post('/join/exchange').send({ token: link.token }).expect(400);
    expect((await http().post('/join/exchange').send({ token: link.token })).body.message).toBe(
      JOIN_MESSAGES.link_invalid,
    );
    expect(await prisma().agentGrant.count({ where: { userId: late.userId } })).toBe(0);
    expect(await prisma().message.count({ where: { roomId: late.room.id } })).toBe(0);
  });

  it('US3.6/US3.7 claim replaces an existing connection atomically, refreshes rotate and reuse disconnects', async () => {
    const s = await owner();
    // Existing 023 connection; new link claim replaces it.
    const oldCode = await http()
      .post('/pair/codes')
      .set('Authorization', `Bearer ${s.token}`)
      .send({ provider: 'pickle' })
      .expect(201);
    const oldTokens = await http()
      .post('/pair/exchange')
      .send({ code: oldCode.body.code })
      .expect(200);

    const { issued, token } = await issue(s);
    const cur = await s.get('/pair/links/current').expect(200);
    expect(cur.body.existing_connection?.provider).toBe('pickle');
    expect(cur.body.warning).toBe(JOIN_MESSAGES.existing_warning);
    const ex = await http().post('/join/exchange').send({ token, provider: 'dots' }).expect(200);
    await s
      .post(`/pair/links/${issued.request_id}/decision`, {
        approve: true,
        user_code: ex.body.user_code,
      })
      .expect(200);
    const claimed = await http()
      .post('/join/claim')
      .send({ claim_key: ex.body.claim_key })
      .expect(200);
    expect(
      (
        await http()
          .get('/agent/whoami')
          .set('Authorization', `Bearer ${oldTokens.body.access_token}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await http()
          .get('/agent/whoami')
          .set('Authorization', `Bearer ${claimed.body.access_token}`)
      ).status,
    ).toBe(200);
    const grants = await prisma().agentGrant.findMany({ where: { userId: s.userId } });
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      transport: 'connection_link',
      provider: 'dots',
      roomId: null,
    });
    expect(
      await prisma().agentRoomBinding.findFirst({
        where: { grantId: grants[0]?.id, roomId: s.room.id, revokedAt: null },
      }),
    ).not.toBeNull();

    // Refresh rotates and detects reuse.
    const refreshed = await http()
      .post('/pair/refresh')
      .send({ refresh_token: claimed.body.refresh_token })
      .expect(200);
    expect(refreshed.body.access_token).not.toBe(claimed.body.access_token);
    expect(
      (
        await http()
          .get('/agent/whoami')
          .set('Authorization', `Bearer ${refreshed.body.access_token}`)
      ).status,
    ).toBe(200);
    const reused = await http()
      .post('/pair/refresh')
      .send({ refresh_token: claimed.body.refresh_token })
      .expect(400);
    expect(reused.body.error).toBe('invalid_grant');
    expect(
      (
        await http()
          .get('/agent/whoami')
          .set('Authorization', `Bearer ${refreshed.body.access_token}`)
      ).status,
    ).toBe(401);

    // Access token expires after an hour; disconnect ends everything immediately.
    const s2 = await owner('지민');
    const link2 = await issue(s2);
    const cur2 = await s2.get('/pair/links/current').expect(200);
    const ex2 = await http().post('/join/exchange').send({ token: link2.token }).expect(200);
    await s2
      .post(`/pair/links/${link2.issued.request_id}/decision`, {
        approve: true,
        user_code: ex2.body.user_code,
      })
      .expect(200);
    const claimed2 = await http()
      .post('/join/claim')
      .send({ claim_key: ex2.body.claim_key })
      .expect(200);
    void cur2;
    await s2
      .delete(
        `/agent-connections/${grants.length ? (await prisma().agentGrant.findUniqueOrThrow({ where: { userId: s2.userId } })).id : 'none'}`,
      )
      .expect(204);
    expect(
      (
        await http()
          .get('/agent/whoami')
          .set('Authorization', `Bearer ${claimed2.body.access_token}`)
      ).status,
    ).toBe(401);
    expect((await s2.get('/pair/links/current').expect(200)).body).toBeNull();
  });

  it('US3.6 existing connection changed after issue blocks approval and claim without touching the new connection', async () => {
    const s = await owner();
    const issued = await issue(s);
    const token = issued.token;
    const cur = await s.get('/pair/links/current').expect(200);
    const ex = await http().post('/join/exchange').send({ token }).expect(200);
    // Replace the connection through OAuth after the link was issued (discards pending link).
    await connectAgent(t, s.token);
    const result = await s.post(`/pair/links/${issued.issued.request_id}/decision`, {
      approve: true,
      user_code: ex.body.user_code,
    });
    expect([400, 404]).toContain(result.status);
    expect((await http().post('/join/claim').send({ claim_key: ex.body.claim_key })).status).toBe(
      400,
    );
    expect(await prisma().agentGrant.count({ where: { userId: s.userId } })).toBe(1);
    void cur;
  });

  it('US3.3 second exchange after claim revokes derived access/refresh in the same link only', async () => {
    const a = await owner('가나');
    const b = await owner('다라');
    // Account B has an unrelated existing connection that must stay intact.
    const bCode = await http()
      .post('/pair/codes')
      .set('Authorization', `Bearer ${b.token}`)
      .send({ provider: 'pickle' })
      .expect(201);
    const bTokens = await http().post('/pair/exchange').send({ code: bCode.body.code }).expect(200);

    const link = await issue(a);
    const ex = await http().post('/join/exchange').send({ token: link.token }).expect(200);
    await a
      .post(`/pair/links/${link.issued.request_id}/decision`, {
        approve: true,
        user_code: ex.body.user_code,
      })
      .expect(200);
    const claimed = await http()
      .post('/join/claim')
      .send({ claim_key: ex.body.claim_key })
      .expect(200);
    const who = () =>
      http().get('/agent/whoami').set('Authorization', `Bearer ${claimed.body.access_token}`);
    expect((await who()).status).toBe(200);
    const second = await http().post('/join/exchange').send({ token: link.token }).expect(400);
    expect(second.body).toEqual({ error: 'link_invalid', message: JOIN_MESSAGES.link_invalid });
    expect((await who()).status).toBe(401);
    expect(
      (await http().post('/pair/refresh').send({ refresh_token: claimed.body.refresh_token }))
        .status,
    ).toBe(400);
    // B's connection is untouched.
    expect(
      (
        await http()
          .get('/agent/whoami')
          .set('Authorization', `Bearer ${bTokens.body.access_token}`)
      ).status,
    ).toBe(200);
    const audit = await a.get('/audit/connection-entries').expect(200);
    expect(audit.body.filter((e: { kind: string }) => e.kind === 'link_locked')).toHaveLength(1);
  });

  it('clears codeAttempts after a wrong entry followed by approval and claim', async () => {
    const s = await owner();
    const { issued, token } = await issue(s);
    const ex = await http().post('/join/exchange').send({ token }).expect(200);
    const wrong = ex.body.user_code === '0000' ? '0001' : '0000';
    await s
      .post(`/pair/links/${issued.request_id}/decision`, { approve: true, user_code: wrong })
      .expect(400);
    await s
      .post(`/pair/links/${issued.request_id}/decision`, { approve: true, user_code: wrong })
      .expect(400);
    expect(
      (await prisma().connectionLink.findUniqueOrThrow({ where: { id: issued.request_id } }))
        .codeAttempts,
    ).toBe(2);
    await s
      .post(`/pair/links/${issued.request_id}/decision`, {
        approve: true,
        user_code: ex.body.user_code,
      })
      .expect(200);
    const approved = await prisma().connectionLink.findUniqueOrThrow({
      where: { id: issued.request_id },
    });
    expect(approved.codeAttempts).toBe(0);
    await http().post('/join/claim').send({ claim_key: ex.body.claim_key }).expect(200);
    const claimed = await prisma().connectionLink.findUniqueOrThrow({
      where: { id: issued.request_id },
    });
    expect(claimed.codeAttempts).toBe(0);
    expect(claimed.linkCodeNonce).toBeNull();
  });

  it('clears claimed-link one-time hashes at the 23h threshold so hourly cleanup stays within 24h', async () => {
    const s = await owner();
    const { issued, token } = await issue(s);
    const ex = await http().post('/join/exchange').send({ token }).expect(200);
    await s
      .post(`/pair/links/${issued.request_id}/decision`, {
        approve: true,
        user_code: ex.body.user_code,
      })
      .expect(200);
    await http().post('/join/claim').send({ claim_key: ex.body.claim_key }).expect(200);
    const linkService = t.app.get(ConnectionLinkService);

    // Just before the 23h threshold the token hash is still retained for the lock window.
    clock.advance(23 * 60 * 60 * 1000 - 60 * 1000);
    await linkService.purgeExpired();
    const before = await prisma().connectionLink.findUniqueOrThrow({
      where: { id: issued.request_id },
    });
    expect(before.secretHash).not.toBeNull();
    expect(before.codeAttempts).toBe(0);
    expect(before.linkCodeNonce).toBeNull();

    // At/after the 23h threshold the hash is gone, leaving only the grant mapping.
    clock.advance(2 * 60 * 1000);
    await linkService.purgeExpired();
    const after = await prisma().connectionLink.findUniqueOrThrow({
      where: { id: issued.request_id },
    });
    expect(after.secretHash).toBeNull();
    expect(after.linkCodeNonce).toBeNull();
    expect(after.codeAttempts).toBe(0);
    expect(after.grantId).not.toBeNull();
  });

  it('keeps full_claimed link rows for the credential lifetime for anomaly lookups, then cleans up', async () => {
    const s = await owner();
    const { issued, token } = await issue(s);
    const ex = await http().post('/join/exchange').send({ token }).expect(200);
    await s
      .post(`/pair/links/${issued.request_id}/decision`, {
        approve: true,
        user_code: ex.body.user_code,
      })
      .expect(200);
    const claimed = await http()
      .post('/join/claim')
      .send({ claim_key: ex.body.claim_key })
      .expect(200);
    const grant = await prisma().agentGrant.findUniqueOrThrow({ where: { userId: s.userId } });
    const linkService = t.app.get(ConnectionLinkService);

    // Beyond the 24h one-time-hash window, only the grant mapping needed for anomaly checks
    // remains: the hash and nonce are cleared and the old original link no longer locks.
    clock.advance(25 * 60 * 60 * 1000);
    await linkService.purgeExpired();
    const kept = await prisma().connectionLink.findUnique({ where: { id: issued.request_id } });
    expect(kept).toMatchObject({
      status: 'full_claimed',
      grantId: grant.id,
      secretHash: null,
      linkCodeNonce: null,
      requestCodeNonce: null,
      claimKeyHash: null,
      viewPassHash: null,
      replyRefHash: null,
    });
    const oldLink = await http().post('/join/exchange').send({ token }).expect(400);
    expect(oldLink.body).toEqual({ error: 'link_invalid', message: JOIN_MESSAGES.link_invalid });
    expect(await prisma().agentGrant.count({ where: { id: grant.id } })).toBe(1);
    expect(
      (await prisma().connectionLink.findUniqueOrThrow({ where: { id: issued.request_id } }))
        .status,
    ).toBe('full_claimed');

    // Refresh still resolves the retained link mapping and anomaly blocking still works after it.
    process.env.TRUST_PROXY_HOPS = '1';
    try {
      const refreshed = await http()
        .post('/pair/refresh')
        .set('X-Forwarded-For', '203.0.113.10')
        .set('X-ASN', 'AS64500')
        .set('CF-IPCountry', 'US')
        .set('X-Region', 'US-WEST')
        .send({ refresh_token: claimed.body.refresh_token })
        .expect(200);
      const blocked = await http()
        .get('/agent/whoami')
        .set('Authorization', `Bearer ${refreshed.body.access_token}`)
        .set('X-Forwarded-For', '198.51.100.200')
        .set('X-ASN', 'AS64503')
        .set('CF-IPCountry', 'JP')
        .set('X-Region', 'JP-TOKYO')
        .expect(403);
      expect(blocked.body.message).toBe(JOIN_MESSAGES.anomaly);
    } finally {
      delete process.env.TRUST_PROXY_HOPS;
    }
    expect(await prisma().agentGrant.count({ where: { id: grant.id } })).toBe(0);
    const revoked = await prisma().connectionLink.findUniqueOrThrow({
      where: { id: issued.request_id },
    });
    expect(revoked.status).toBe('revoked');
    const audit = await s.get('/audit/connection-entries').expect(200);
    expect(audit.body.some((e: { kind: string }) => e.kind === 'anomaly_disconnected')).toBe(true);

    // Once the credential is gone, the retained link row can be removed by cleanup.
    await linkService.purgeExpired();
    expect(
      await prisma().connectionLink.findUnique({ where: { id: issued.request_id } }),
    ).toBeNull();
  });

  it('US3.2 code is recomputed across reloads, new per request and leading zeros stay four digits', async () => {
    const s = await owner();
    const { issued, token } = await issue(s);
    const first = await s.get('/pair/links/current').expect(200);
    const again = await s.get('/pair/links/current').expect(200);
    expect(first.body.user_code).toBe(again.body.user_code);
    expect(first.body.user_code).toMatch(/^\d{4}$/);
    const ex = await http().post('/join/exchange').send({ token }).expect(200);
    expect(ex.body.user_code).toMatch(/^\d{4}$/);
    const pending = await s.get('/pair/links/current').expect(200);
    expect(pending.body.user_code).toBe(ex.body.user_code);
    const row = await prisma().connectionLink.findUniqueOrThrow({
      where: { id: issued.request_id },
    });
    // Only nonces are stored, never the numeric code itself.
    expect(JSON.stringify(row)).not.toContain(ex.body.user_code);
  });
});
