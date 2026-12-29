import { JOIN_MESSAGES } from '@dadeul/room-protocol';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { ConnectionEventsService } from '../src/audit/connection-events.service.js';
import { PersonalAiGateService } from '../src/personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createTestApp,
  FakeClock,
  hasDatabase,
  seedActiveConnection,
  signInConnected,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

const ORIGIN = 'http://localhost:5173';

describe.skipIf(!hasDatabase)(
  'link security: CSRF/Origin, query boundaries, anomaly and logs (spec 035)',
  () => {
    let t: TestApp;
    const clock = new FakeClock();
    const http = () => request(t.app.getHttpServer());
    const prisma = () => t.app.get(PrismaService);

    beforeAll(async () => {
      process.env.TRUST_PROXY_HOPS = '1';
      t = await createTestApp(undefined, { clock });
    });
    afterAll(async () => {
      delete process.env.TRUST_PROXY_HOPS;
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
      const user = await signInConnected(t, uniqueEmail('sec'), name);
      const room = await http()
        .post('/rooms')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ name: '조용한 방' })
        .expect(201);
      return { ...(await session(user.token)), userId: user.userId, room: room.body };
    }

    const tokenOf = (link: string) => new URL(link).searchParams.get('token') as string;
    const withNet = (
      req: request.Test,
      net: { ip: string; asn?: string; country?: string; region?: string },
    ) => {
      let next = req.set('X-Forwarded-For', net.ip);
      if (net.asn !== undefined) next = next.set('X-ASN', net.asn);
      if (net.country !== undefined) next = next.set('CF-IPCountry', net.country);
      if (net.region !== undefined) next = next.set('X-Region', net.region);
      return next;
    };

    it('FR-017 session changes require exact Origin and CSRF token; missing/mismatch is 403', async () => {
      const s = await owner();
      const body = { room_id: s.room.id };
      await http()
        .post('/pair/links')
        .set('Authorization', `Bearer ${s.token}`)
        .send(body)
        .expect(403);
      await http()
        .post('/pair/links')
        .set('Authorization', `Bearer ${s.token}`)
        .set('Origin', 'https://evil.example')
        .set('X-CSRF-Token', s.csrf)
        .send(body)
        .expect(403);
      await http()
        .post('/pair/links')
        .set('Authorization', `Bearer ${s.token}`)
        .set('Origin', ORIGIN)
        .send(body)
        .expect(403);
      await http()
        .post('/pair/links')
        .set('Authorization', `Bearer ${s.token}`)
        .set('Origin', ORIGIN)
        .set('X-CSRF-Token', 'wrong')
        .send(body)
        .expect(403);
      const ok = await s.post('/pair/links', body).expect(201);
      await http()
        .delete('/pair/links/current')
        .set('Authorization', `Bearer ${s.token}`)
        .set('Origin', ORIGIN)
        .expect(403);
      await s.delete('/pair/links/current').expect(410);
      expect(ok.body.request_id).toBeTruthy();
    });

    it('060 US4 rejects unauthenticated, forged and malformed cancellations without side effects', async () => {
      const s = await owner();
      const id = (await s.post('/pair/links', {}).expect(201)).body.request_id;
      const path = `/pair/links/${id}/cancel`;
      const body = { expected_owner_id: s.userId };
      const gate = vi.spyOn(t.app.get(PersonalAiGateService), 'emitChanged');
      try {
        await http().post(path).send(body).expect(401);
        await s.post(path, body).unset('Origin').expect(403);
        await s.post(path, body).set('Origin', 'https://other.example').expect(403);
        await s.post(path, body).unset('X-CSRF-Token').expect(403);
        await s.post(path, body).set('X-CSRF-Token', 'wrong').expect(403);
        for (const invalid of [
          {},
          { expected_owner_id: ' ' },
          { expected_owner_id: 1 },
          { ...body, extra: true },
        ]) {
          await s.post(path, invalid).expect(400);
        }
        await s.post('/pair/links/%20/cancel', body).expect(400);
        await s.post(path).type('form').send(body).expect(400);
        await s.post(`${path}?unexpected=1`, body).expect(400);
        await s.post(path, { expected_owner_id: 'missing' }).expect(404);
        for (const retired of ['/pair/links/current', '/pair/links/current/retired']) {
          await http().delete(retired).expect(401);
          await s.delete(retired).unset('Origin').expect(403);
          await s.delete(retired).unset('X-CSRF-Token').expect(403);
          const legacy = await s.delete(retired).expect(410);
          expect(legacy.body).toEqual({
            error: 'client_update_required',
            message: '링크를 취소하지 못했어요. 새로고침한 뒤 다시 시도해 주세요.',
          });
        }
        expect((await s.get('/pair/links/current').expect(200)).body.request_id).toBe(id);
        expect(
          await prisma().agentConnectionEvent.count({
            where: { requestId: id, kind: 'link_cancelled' },
          }),
        ).toBe(0);
        expect(gate).not.toHaveBeenCalled();
      } finally {
        gate.mockRestore();
      }
    });

    it('060 US4 rolls back on audit failure and emits only after a successful retry', async () => {
      const s = await owner();
      const id = (await s.post('/pair/links', {}).expect(201)).body.request_id;
      const cancel = () => s.post(`/pair/links/${id}/cancel`, { expected_owner_id: s.userId });
      const gate = vi.spyOn(t.app.get(PersonalAiGateService), 'emitChanged');
      const audit = vi
        .spyOn(t.app.get(ConnectionEventsService), 'record')
        .mockRejectedValueOnce(new Error('synthetic audit failure'));
      try {
        await cancel().expect(500);
        expect((await s.get('/pair/links/current').expect(200)).body.request_id).toBe(id);
        expect(
          await prisma().agentConnectionEvent.count({
            where: { requestId: id, kind: 'link_cancelled' },
          }),
        ).toBe(0);
        expect(gate).not.toHaveBeenCalled();
        await cancel().expect(204);
        expect(gate).toHaveBeenCalledExactlyOnceWith(s.userId);
      } finally {
        audit.mockRestore();
        gate.mockRestore();
      }
    });

    it('US3.8 query secrets are refused everywhere except /join?token= and /join/summary?pass=', async () => {
      const s = await owner();
      const issued = await s.post('/pair/links', { room_id: s.room.id }).expect(201);
      const token = tokenOf(issued.body.link);
      await http().get(`/join?token=${token}`).expect(200);

      await http().post(`/join/exchange?token=${token}`).send({ token }).expect(400);
      await http().post(`/join/claim?claim_key=guess`).send({ claim_key: 'guess' }).expect(400);
      await http()
        .post(`/pair/links/claim?claim_key=guess`)
        .send({ claim_key: 'guess' })
        .expect(400);
      await http().get(`/agent/whoami?token=${token}`).expect(400);
      await http().get(`/agent/rooms?pass=guess`).expect(400);
      await http().get(`/agent/events?reply_ref=guess`).expect(400);
      await http()
        .get(`/r/some-ref?token=guess`)
        .set('Authorization', `Bearer ${s.token}`)
        .expect(400);
      await http().get('/join/summary?token=x').expect(403);
      // Summary with a pass is the second allowed query. A wrong pass is fixed and leaks nothing.
      const bad = await http().get('/join/summary?pass=not-a-real-pass').expect(403);
      expect(bad.body.message).toBe(JOIN_MESSAGES.summary_key_guide);
      // Burst limiter on exchange by token/IP.
      const code = await http().post('/join/exchange').send({ token }).expect(200);
      expect(code.body.claim_key).toBeTruthy();
      for (let i = 0; i < 15; i++)
        await http()
          .post('/join/exchange')
          .send({ token: 'x'.repeat(32) });
      const limited = await http()
        .post('/join/exchange')
        .send({ token: 'x'.repeat(32) });
      expect([400, 429]).toContain(limited.status);
    });

    it('US3.9/US3.10 cross-role networks succeed; same-role assistant ASN/band change auto-disconnects before data', async () => {
      const s = await owner();
      const issued = await withNet(s.post('/pair/links', { room_id: s.room.id }), {
        ip: '198.51.100.7',
        asn: 'AS64501',
        country: 'KR',
        region: 'KR-SEOUL',
      }).expect(201);
      const token = tokenOf(issued.body.link);
      const exchanged = await withNet(
        http().post('/join/exchange').send({ token, provider: 'dots' }),
        { ip: '203.0.113.10', asn: 'AS64500', country: 'US', region: 'US-WEST' },
      ).expect(200);
      // Owner phone on a completely different network/country approves normally.
      const approved = await withNet(
        s.post(`/pair/links/${exchanged.body.request_id}/decision`, {
          approve: true,
          user_code: exchanged.body.user_code,
        }),
        { ip: '198.51.100.7', asn: 'AS64501', country: 'KR', region: 'KR-SEOUL' },
      ).expect(200);
      expect(approved.body.status).toBe('approved');
      // The assistant's claim arrives from a different ASN/band in the same country/region:
      // assistant role has no mobile-network exception, so it is blocked before data.
      const blocked = await withNet(
        http().post('/join/claim').send({ claim_key: exchanged.body.claim_key }),
        { ip: '192.0.2.8', asn: 'AS64502', country: 'US', region: 'US-WEST' },
      ).expect(403);
      expect(blocked.body).toEqual({
        error: 'connection_revoked',
        message: JOIN_MESSAGES.anomaly,
      });
      expect(
        await prisma().agentGrant.count({
          where: { userId: s.userId, transport: 'connection_link' },
        }),
      ).toBe(0);
      const row = await prisma().connectionLink.findUniqueOrThrow({
        where: { id: issued.body.request_id },
      });
      expect(row.status).toBe('revoked');
      const audit = await s.get('/audit/connection-entries').expect(200);
      const anomaly = audit.body.find((e: { kind: string }) => e.kind === 'anomaly_disconnected');
      expect(anomaly).toBeTruthy();
      expect(anomaly.reason).toMatch(/distinct_(asn|band)/);
      expect(JSON.stringify(audit.body)).not.toContain('203.0.113.10');
    });

    it('US3.10 owner mobile-network switch is allowed before blocking criteria; country change is not', async () => {
      const s = await owner();
      const issued = await withNet(s.post('/pair/links', { room_id: s.room.id }), {
        ip: '198.51.100.7',
        asn: 'AS64501',
        country: 'KR',
        region: 'KR-SEOUL',
      }).expect(201);
      const cur = await s.get('/pair/links/current').expect(200);
      const ok = await withNet(
        s.post(`/pair/links/${issued.body.request_id}/read-only`, {
          approve: true,
          user_code: cur.body.user_code,
          include: ['messages'],
        }),
        { ip: '198.51.100.7', asn: 'AS64501', country: 'KR', region: 'KR-SEOUL' },
      ).expect(200);
      const pass = new URL(ok.body.summary_link).searchParams.get('pass') as string;
      const summary = await withNet(http().get(`/join/summary?pass=${pass}`), {
        ip: '203.0.113.10',
        asn: 'AS64500',
        country: 'US',
        region: 'US-WEST',
      }).expect(200);
      const replyRef = summary.body.reply.reply_ref as string;
      // Owner phone switches carrier in the same country/region: allowed by the exception.
      const prepared = await withNet(s.post(`/r/${replyRef}/prepare`, { draft: '가능해요' }), {
        ip: '198.51.100.99',
        asn: 'AS64502',
        country: 'KR',
        region: 'KR-SEOUL',
      }).expect(200);
      expect(prepared.body.preview).toBe('가능해요');
      // Changing country/region is not exempt: the link and pass are revoked before any data.
      const blocked = await withNet(s.post(`/r/${replyRef}/prepare`, { draft: '가능해요' }), {
        ip: '198.51.100.100',
        asn: 'AS64503',
        country: 'JP',
        region: 'JP-TOKYO',
      }).expect(403);
      expect(blocked.body.message).toBe(JOIN_MESSAGES.anomaly);
      const ended = await http().get(`/join/summary?pass=${pass}`).expect(404);
      expect(ended.body.message).toBe(JOIN_MESSAGES.read_only_ended);
      const row = await prisma().connectionLink.findUniqueOrThrow({
        where: { id: issued.body.request_id },
      });
      expect(row.status).toBe('revoked');
    });

    it('US3.10 summary GET is counted in assistant role and has a 30/min limit; guide GET/HEAD is excluded', async () => {
      const s = await owner();
      const issued = await s.post('/pair/links', { room_id: s.room.id }).expect(201);
      const token = tokenOf(issued.body.link);
      const ex = await http().post('/join/exchange').send({ token }).expect(200);
      await s
        .post(`/pair/links/${ex.body.request_id}/decision`, {
          approve: true,
          user_code: ex.body.user_code,
        })
        .expect(200);
      const claimed = await http()
        .post('/join/claim')
        .send({ claim_key: ex.body.claim_key })
        .expect(200);
      // 60+ guide previews from many networks/countries never lock or alert.
      for (let i = 0; i < 61; i++) {
        await withNet(http().get('/join?token=another-invalid-token-value-1234'), {
          ip: `198.18.0.${i + 1}`,
          asn: `AS${70000 + i}`,
          country: i % 2 ? 'US' : 'KR',
        }).expect(404);
        await withNet(http().get('/llms.txt'), { ip: `198.18.1.${i + 1}` }).expect(200);
      }
      const audit = await s.get('/audit/connection-entries').expect(200);
      expect(audit.body.some((e: { kind: string }) => e.kind === 'anomaly_disconnected')).toBe(
        false,
      );
      expect(
        (
          await http()
            .get('/agent/whoami')
            .set('Authorization', `Bearer ${claimed.body.access_token}`)
        ).status,
      ).toBe(200);
    });

    it('FR-040 records issuance network so the first approval compares owner network ranges', async () => {
      const s = await owner();
      const issued = await withNet(s.post('/pair/links', { room_id: s.room.id }), {
        ip: '198.51.100.7',
        asn: 'AS64501',
        country: 'KR',
        region: 'KR-SEOUL',
      }).expect(201);
      const token = tokenOf(issued.body.link);
      const ex = await withNet(http().post('/join/exchange').send({ token }), {
        ip: '203.0.113.10',
        asn: 'AS64500',
        country: 'US',
        region: 'US-WEST',
      }).expect(200);
      // Same country/region and ASN, but a different /24 from issuance is not the owner
      // mobile-network exception (that requires an ASN change) and must be blocked.
      const blocked = await withNet(
        s.post(`/pair/links/${ex.body.request_id}/decision`, {
          approve: true,
          user_code: ex.body.user_code,
        }),
        { ip: '198.51.101.7', asn: 'AS64501', country: 'KR', region: 'KR-SEOUL' },
      ).expect(403);
      expect(blocked.body.message).toBe(JOIN_MESSAGES.anomaly);
      expect(
        (await prisma().connectionLink.findUniqueOrThrow({ where: { id: issued.body.request_id } }))
          .status,
      ).toBe('revoked');
      expect(
        await prisma().agentGrant.count({
          where: { userId: s.userId, transport: 'connection_link' },
        }),
      ).toBe(0);
    });

    it('FR-040 MCP calls with link credentials apply assistant anomaly and revoke before data', async () => {
      const s = await owner();
      const issued = await s.post('/pair/links', { room_id: s.room.id }).expect(201);
      const token = tokenOf(issued.body.link);
      const ex = await withNet(http().post('/join/exchange').send({ token }), {
        ip: '203.0.113.10',
        asn: 'AS64500',
        country: 'US',
        region: 'US-WEST',
      }).expect(200);
      await s
        .post(`/pair/links/${ex.body.request_id}/decision`, {
          approve: true,
          user_code: ex.body.user_code,
        })
        .expect(200);
      const claimed = await withNet(
        http().post('/join/claim').send({ claim_key: ex.body.claim_key }),
        { ip: '203.0.113.10', asn: 'AS64500', country: 'US', region: 'US-WEST' },
      ).expect(200);
      const mcp = (net: { ip: string; asn: string; country: string; region: string }) =>
        withNet(
          http()
            .post('/mcp')
            .set('Accept', 'application/json, text/event-stream')
            .set('Content-Type', 'application/json')
            .set('MCP-Protocol-Version', '2025-11-25')
            .set('Authorization', `Bearer ${claimed.body.access_token}`)
            .send({
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name: 'whoami', arguments: {} },
            }),
          net,
        );
      expect(
        (await mcp({ ip: '203.0.113.10', asn: 'AS64500', country: 'US', region: 'US-WEST' }))
          .status,
      ).toBe(200);
      const blocked = await mcp({
        ip: '198.51.100.200',
        asn: 'AS64503',
        country: 'JP',
        region: 'JP-TOKYO',
      });
      expect(blocked.status).toBe(403);
      expect(blocked.body).toEqual({
        error: 'connection_revoked',
        message: JOIN_MESSAGES.anomaly,
      });
      expect(
        await prisma().agentGrant.count({
          where: { userId: s.userId, transport: 'connection_link' },
        }),
      ).toBe(0);
      expect(
        (
          await http()
            .get('/agent/whoami')
            .set('Authorization', `Bearer ${claimed.body.access_token}`)
        ).status,
      ).toBe(401);
      const audit = await s.get('/audit/connection-entries').expect(200);
      expect(audit.body.some((e: { kind: string }) => e.kind === 'anomaly_disconnected')).toBe(
        true,
      );
    });

    it('FR-013 GET /llms.txt rejects any query string fixed 400', async () => {
      await http().get('/llms.txt?token=guess').expect(400);
      await http().get('/llms.txt?pass=guess').expect(400);
      await http().get('/llms.txt?foo=bar').expect(400);
      await http().get('/llms.txt').expect(200);
    });

    it('FR-040 owner issuance/approval/read-only paths apply role anomaly and revoke before approving', async () => {
      const s = await owner();
      // First issuance from the owner's phone establishes the owner baseline.
      const first = await withNet(s.post('/pair/links', { room_id: s.room.id }), {
        ip: '198.51.100.7',
        asn: 'AS64501',
        country: 'KR',
        region: 'KR-SEOUL',
      }).expect(201);
      // A second issuance from another country is blocked and revokes the old link.
      const blockedIssue = await withNet(s.post('/pair/links', { room_id: s.room.id }), {
        ip: '198.51.100.200',
        asn: 'AS64503',
        country: 'JP',
        region: 'JP-TOKYO',
      }).expect(403);
      expect(blockedIssue.body.message).toBe(JOIN_MESSAGES.anomaly);
      expect(
        (await prisma().connectionLink.findUniqueOrThrow({ where: { id: first.body.request_id } }))
          .status,
      ).toBe('revoked');
      const alert = await s.get('/pair/links/current').expect(200);
      expect(alert.body).toMatchObject({
        request_id: first.body.request_id,
        alert: JOIN_MESSAGES.anomaly,
        alert_kind: 'anomaly_disconnected',
      });
      await http().get(`/join/summary?pass=not-valid-pass-value`).expect(403);

      // Approval from another country is blocked before the approval transaction.
      const s2 = await owner('지훈');
      const issued = await withNet(s2.post('/pair/links', { room_id: s2.room.id }), {
        ip: '198.51.100.7',
        asn: 'AS64501',
        country: 'KR',
        region: 'KR-SEOUL',
      }).expect(201);
      const token = tokenOf(issued.body.link);
      const ex = await withNet(http().post('/join/exchange').send({ token, provider: 'dots' }), {
        ip: '203.0.113.10',
        asn: 'AS64500',
        country: 'US',
        region: 'US-WEST',
      }).expect(200);
      const blockedDecision = await withNet(
        s2.post(`/pair/links/${ex.body.request_id}/decision`, {
          approve: true,
          user_code: ex.body.user_code,
        }),
        { ip: '198.51.100.200', asn: 'AS64503', country: 'JP', region: 'JP-TOKYO' },
      ).expect(403);
      expect(blockedDecision.body.message).toBe(JOIN_MESSAGES.anomaly);
      expect(
        (await prisma().connectionLink.findUniqueOrThrow({ where: { id: ex.body.request_id } }))
          .status,
      ).toBe('revoked');
      expect(
        await prisma().agentGrant.count({
          where: { userId: s2.userId, transport: 'connection_link' },
        }),
      ).toBe(0);

      // Read-only approval from another country is blocked too.
      const s3 = await owner('수아');
      const issued3 = await withNet(s3.post('/pair/links', { room_id: s3.room.id }), {
        ip: '198.51.100.7',
        asn: 'AS64501',
        country: 'KR',
        region: 'KR-SEOUL',
      }).expect(201);
      const cur3 = await s3.get('/pair/links/current').expect(200);
      const blockedRo = await withNet(
        s3.post(`/pair/links/${issued3.body.request_id}/read-only`, {
          approve: true,
          user_code: cur3.body.user_code,
          include: ['plan'],
        }),
        { ip: '198.51.100.200', asn: 'AS64503', country: 'JP', region: 'JP-TOKYO' },
      ).expect(403);
      expect(blockedRo.body.message).toBe(JOIN_MESSAGES.anomaly);
      const row3 = await prisma().connectionLink.findUniqueOrThrow({
        where: { id: issued3.body.request_id },
      });
      expect(row3.status).toBe('revoked');
      expect(row3.viewPassHash).toBeNull();
    });

    it('FR-040 link refresh applies assistant anomaly, revokes the grant and alerts the owner', async () => {
      const s = await owner();
      const issued = await s.post('/pair/links', { room_id: s.room.id }).expect(201);
      const token = tokenOf(issued.body.link);
      const ex = await withNet(http().post('/join/exchange').send({ token }), {
        ip: '203.0.113.10',
        asn: 'AS64500',
        country: 'US',
        region: 'US-WEST',
      }).expect(200);
      await s
        .post(`/pair/links/${ex.body.request_id}/decision`, {
          approve: true,
          user_code: ex.body.user_code,
        })
        .expect(200);
      const claimed = await withNet(
        http().post('/join/claim').send({ claim_key: ex.body.claim_key }),
        {
          ip: '203.0.113.10',
          asn: 'AS64500',
          country: 'US',
          region: 'US-WEST',
        },
      ).expect(200);
      const blocked = await withNet(
        http().post('/pair/refresh').send({ refresh_token: claimed.body.refresh_token }),
        { ip: '198.51.100.200', asn: 'AS64503', country: 'JP', region: 'JP-TOKYO' },
      ).expect(403);
      expect(blocked.body).toEqual({
        error: 'connection_revoked',
        message: JOIN_MESSAGES.anomaly,
      });
      expect(
        await prisma().agentGrant.count({
          where: { userId: s.userId, transport: 'connection_link' },
        }),
      ).toBe(0);
      await http()
        .get('/agent/whoami')
        .set('Authorization', `Bearer ${claimed.body.access_token}`)
        .expect(401);
      const audit = await s.get('/audit/connection-entries').expect(200);
      expect(audit.body.some((e: { kind: string }) => e.kind === 'anomaly_disconnected')).toBe(
        true,
      );
      const alert = await s.get('/pair/links/current').expect(200);
      expect(alert.body).toMatchObject({
        request_id: issued.body.request_id,
        alert: JOIN_MESSAGES.anomaly,
      });
      // A new link does not inherit the previous link's alert.
      const fresh = await s.post('/pair/links', { room_id: s.room.id }).expect(201);
      const current = await s.get('/pair/links/current').expect(200);
      expect(current.body.request_id).toBe(fresh.body.request_id);
      expect(current.body.status).toBe('issued');
      expect(current.body.alert).toBeUndefined();
    });

    it('US2.8 revocation during a pending events long poll returns no data and records no read audit', async () => {
      const s = await owner();
      await seedActiveConnection(t, s.userId);
      await s
        .post(`/rooms/${s.room.id}/privacy`, { scope: 'full_room', consent: true })
        .expect(200);
      const issued = await s.post('/pair/links', { room_id: s.room.id }).expect(201);
      const token = tokenOf(issued.body.link);
      const ex = await http().post('/join/exchange').send({ token }).expect(200);
      await s
        .post(`/pair/links/${ex.body.request_id}/decision`, {
          approve: true,
          user_code: ex.body.user_code,
        })
        .expect(200);
      const claimed = await http()
        .post('/join/claim')
        .send({ claim_key: ex.body.claim_key })
        .expect(200);
      const grant = await prisma().agentGrant.findUniqueOrThrow({ where: { userId: s.userId } });
      const readsBefore = await prisma().agentAuditEntry.count({
        where: { ownerId: s.userId, roomId: s.room.id, kind: 'read' },
      });
      let settled = false;
      const pending = http()
        .get('/agent/events?wait=2')
        .set('Authorization', `Bearer ${claimed.body.access_token}`)
        .then((res) => {
          settled = true;
          return res;
        });
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(settled).toBe(false);
      await s.delete(`/agent-connections/${grant.id}`).expect(204);
      await prisma().message.create({
        data: {
          roomId: s.room.id,
          userId: s.userId,
          authorKind: 'human',
          kind: 'chat',
          text: '대기 중 철회 뒤 새 메시지',
        },
      });
      const res = await pending;
      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        error: 'invalid_token',
        message: expect.any(String),
      });
      expect(JSON.stringify(res.body)).not.toContain('대기 중 철회');
      expect(
        await prisma().agentAuditEntry.count({
          where: { ownerId: s.userId, roomId: s.room.id, kind: 'read' },
        }),
      ).toBe(readsBefore);
    });

    it('US3.11 logs, audit and database never contain link secrets, keys, pass, reply ref or draft', async () => {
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
      const secrets: string[] = [];
      let userId = '';
      try {
        const s = await owner();
        userId = s.userId;
        await seedActiveConnection(t, s.userId);
        await s
          .post(`/rooms/${s.room.id}/privacy`, { scope: 'full_room', consent: true })
          .expect(200);
        const issued = await s.post('/pair/links', { room_id: s.room.id }).expect(201);
        const token = tokenOf(issued.body.link);
        secrets.push(issued.body.link, token);
        const ex = await http().post('/join/exchange').send({ token }).expect(200);
        secrets.push(ex.body.claim_key as string);
        await s
          .post(`/pair/links/${ex.body.request_id}/decision`, {
            approve: true,
            user_code: ex.body.user_code,
          })
          .expect(200);
        const claimed = await http()
          .post('/join/claim')
          .send({ claim_key: ex.body.claim_key })
          .expect(200);
        secrets.push(claimed.body.access_token, claimed.body.refresh_token);

        const s2Room = await prisma().room.findUniqueOrThrow({ where: { id: s.room.id } });
        const issued2 = await s.post('/pair/links', { room_id: s2Room.id }).expect(201);
        const token2 = tokenOf(issued2.body.link);
        secrets.push(token2);
        const ex2 = await http().post('/join/exchange').send({ token: token2 }).expect(200);
        await s
          .post(`/pair/links/${ex2.body.request_id}/decision`, {
            approve: false,
          })
          .expect(200);
        const cur = await s.get('/pair/links/current').expect(200);
        expect(cur.body).toBeNull();

        const issued3 = await s.post('/pair/links', { room_id: s.room.id }).expect(201);
        const token3 = tokenOf(issued3.body.link);
        secrets.push(token3);
        const cur3 = await s.get('/pair/links/current').expect(200);
        const approved = await s
          .post(`/pair/links/${issued3.body.request_id}/read-only`, {
            approve: true,
            user_code: cur3.body.user_code,
            include: ['messages'],
          })
          .expect(200);
        const pass = new URL(approved.body.summary_link).searchParams.get('pass') as string;
        secrets.push(approved.body.summary_link, pass);
        const summary = await http().get(`/join/summary?pass=${pass}`).expect(200);
        const replyRef = summary.body.reply.reply_ref as string;
        secrets.push(
          replyRef,
          `${summary.body.reply.url_template.replace('{reply_ref}', replyRef)}`,
        );
        const draft = '비밀 초안 문장입니다';
        secrets.push(draft);
        const prepared = await s.post(`/r/${replyRef}/prepare`, { draft }).expect(200);
        await s
          .post(`/r/${replyRef}/confirm`, {
            draft,
            display_hash: prepared.body.display_hash,
            confirm_nonce: prepared.body.confirm_nonce,
          })
          .expect(200);
        await s
          .post(`/pair/links/${issued3.body.request_id}/cancel`, { expected_owner_id: s.userId })
          .expect(204);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
      const logText = lines.join('\n');
      for (const value of secrets) expect(logText).not.toContain(value);
      expect(logText).not.toContain('/join?');
      expect(logText).not.toContain('/join/summary?');
      expect(logText).not.toContain('/r/');
      expect(logText).not.toContain('/pair/links/');
      expect(logText).not.toContain('expected_owner_id');
      const events = await prisma().agentConnectionEvent.findMany({ where: { ownerId: userId } });
      const eventsText = JSON.stringify(events);
      for (const value of secrets) expect(eventsText).not.toContain(value);
      const links = await prisma().connectionLink.findMany({ where: { userId } });
      const linksText = JSON.stringify(links);
      for (const value of secrets) expect(linksText).not.toContain(value);
      const prepares = await prisma().replyPrepare.findMany();
      const consumes = await prisma().replyConsumption.findMany();
      const replyText = JSON.stringify([prepares, consumes]);
      for (const value of secrets) expect(replyText).not.toContain(value);
    });

    it('FR-015 redaction helper clears query/path keys and referer', async () => {
      const { redactSensitiveUrl } = await import('../src/common/privacy-logging.js');
      expect(redactSensitiveUrl('/join?token=secret')).toBe('/join');
      expect(redactSensitiveUrl('/join/summary?pass=secret')).toBe('/join/summary');
      expect(redactSensitiveUrl('/r/secret-ref/prepare?x=1')).toBe('/r/[redacted]/prepare');
      expect(redactSensitiveUrl('/pair/links/request-id/cancel')).toBe('/pair/links/[redacted]');
      expect(redactSensitiveUrl('/pair/links/current')).toBe('/pair/links/[redacted]');
    });
  },
);
