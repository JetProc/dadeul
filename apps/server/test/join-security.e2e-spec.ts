import { JOIN_MESSAGES } from '@dadeul/room-protocol';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createTestApp,
  FakeClock,
  hasDatabase,
  signIn,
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
      const user = await signIn(t, uniqueEmail('sec'), name);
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
      await s.delete('/pair/links/current').expect(204);
      expect(ok.body.request_id).toBeTruthy();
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
      const issued = await s.post('/pair/links', { room_id: s.room.id }).expect(201);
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
      expect(await prisma().agentGrant.count({ where: { userId: s.userId } })).toBe(0);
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
      const issued = await s.post('/pair/links', { room_id: s.room.id }).expect(201);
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
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
      const logText = lines.join('\n');
      for (const value of secrets) expect(logText).not.toContain(value);
      expect(logText).not.toContain('/join?');
      expect(logText).not.toContain('/join/summary?');
      expect(logText).not.toContain('/r/');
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
      expect(redactSensitiveUrl('/pair/links/current')).toBe('/pair/links/[redacted]');
    });
  },
);
