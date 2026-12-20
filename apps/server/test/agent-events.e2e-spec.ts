import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { JOIN_MESSAGES } from '@dadeul/room-protocol';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { MessagesService } from '../src/chat/messages.service.js';
import { AgentRestController } from '../src/mcp/agent-rest.controller.js';
import { MCP_RATE_LIMITER } from '../src/mcp/mcp.controller.js';
import type { RateLimiter } from '../src/mcp/rate-limiter.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createTestApp,
  FakeClock,
  hasDatabase,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';

const ORIGIN = 'http://localhost:5173';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate: () => boolean, timeoutMs = 3_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timeout');
    await delay(10);
  }
}

describe.skipIf(!hasDatabase)(
  'agent background events long-poll (spec 035 US6, SC-010–012)',
  () => {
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
      const roomId = world.rooms.shared;
      const issued = await s.post('/pair/links', { room_id: roomId }).expect(201);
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
      await s.post(`/rooms/${roomId}/privacy`, { scope: 'full_room', consent: true }).expect(200);
      const access = claimed.body.access_token as string;
      return {
        world,
        s,
        roomId,
        issued,
        ex,
        claimed,
        access,
        agentGet: (path: string) => http().get(path).set('Authorization', `Bearer ${access}`),
        agentPost: (path: string, body: object) =>
          http().post(path).set('Authorization', `Bearer ${access}`).send(body),
      };
    }

    function openEventStream(token: string, path = '/agent/events?wait=25') {
      const address = t.app.getHttpServer().address() as AddressInfo;
      const req = httpRequest({
        hostname: '127.0.0.1',
        port: address.port,
        path,
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      });
      req.on('error', () => {});
      req.end();
      return req;
    }

    it('US6.2 ends the wait loop immediately on a real client disconnect without extra DB reads', async () => {
      const { access } = await connectLink();
      const controller = t.app.get(AgentRestController) as unknown as {
        readEvents: (...args: unknown[]) => Promise<unknown>;
      };
      const original = controller.readEvents;
      const bound = original.bind(controller);
      let calls = 0;
      controller.readEvents = async (...args: unknown[]) => {
        calls += 1;
        return bound(...args);
      };
      try {
        const stream = openEventStream(access);
        await waitFor(() => calls >= 1);
        // Let the first batch finish and enter the sleep between polls.
        await delay(80);
        const callsBeforeAbort = calls;
        stream.destroy();
        await delay(450);
        expect(calls).toBe(callsBeforeAbort);
      } finally {
        controller.readEvents = original;
      }
    });

    it('US6.2/US6.3 keeps polling after a normal GET completes and returns as soon as a message arrives', async () => {
      const { world, roomId, agentGet } = await connectLink();
      const started = Date.now();
      const pending = agentGet('/agent/events?wait=25').then((res) => res);
      await delay(150);
      const postedAt = Date.now();
      await prisma().message.create({
        data: {
          roomId,
          userId: world.b.userId,
          authorKind: 'human',
          kind: 'chat',
          text: '대기 중 새 메시지',
        },
      });
      const res = await pending;
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ data_untrusted: true, idle: false });
      expect(res.body.events).toHaveLength(1);
      expect(JSON.stringify(res.body.events)).toContain('대기 중 새 메시지');
      expect(Date.now() - postedAt).toBeLessThan(2_000);
      expect(Date.now() - started).toBeLessThan(5_000);
      expect((await agentGet('/agent/events?wait=0').expect(200)).body.idle).toBe(true);
    });

    it('US6.3 returns 401/403 with zero events on token revocation during a wait', async () => {
      const { world, s, agentGet } = await connectLink();
      const grant = await prisma().agentGrant.findUniqueOrThrow({
        where: { userId: world.a.userId },
      });
      const readsBefore = await prisma().agentAuditEntry.count({
        where: { ownerId: world.a.userId, kind: 'read' },
      });
      const pending = agentGet('/agent/events?wait=25').then((res) => res);
      await delay(150);
      await s.delete(`/agent-connections/${grant.id}`).expect(204);
      const res = await pending;
      expect([401, 403]).toContain(res.status);
      expect(res.body.events).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('events":[');
      expect(
        await prisma().agentAuditEntry.count({
          where: { ownerId: world.a.userId, kind: 'read' },
        }),
      ).toBe(readsBefore);
    });

    it('US6.3 returns 401/403 with zero events when the owner leaves the bound room during a wait', async () => {
      const { s, roomId, agentGet } = await connectLink();
      const pending = agentGet('/agent/events?wait=25').then((res) => res);
      await delay(150);
      await s.post(`/rooms/${roomId}/leave`, {}).expect(204);
      const res = await pending;
      expect([401, 403]).toContain(res.status);
      expect(res.body.events).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('events":[');
    });

    it('US6.3 returns 401/403 with zero events when anomaly enforcement disconnects during a wait', async () => {
      const previousHops = process.env.TRUST_PROXY_HOPS;
      process.env.TRUST_PROXY_HOPS = '1';
      try {
        const { access, agentGet } = await connectLink();
        const pending = agentGet('/agent/events?wait=25').then((res) => res);
        await delay(150);
        const trigger = await http()
          .get('/agent/whoami')
          .set('Authorization', `Bearer ${access}`)
          .set('X-Forwarded-For', '203.0.113.10');
        expect(trigger.status).toBe(403);
        expect(trigger.body).toEqual({
          error: 'connection_revoked',
          message: JOIN_MESSAGES.anomaly,
        });
        const res = await pending;
        expect([401, 403]).toContain(res.status);
        expect(res.body.events).toBeUndefined();
        expect(JSON.stringify(res.body)).not.toContain('events":[');
      } finally {
        if (previousHops === undefined) delete process.env.TRUST_PROXY_HOPS;
        else process.env.TRUST_PROXY_HOPS = previousHops;
      }
    });

    it('US6.3 revalidates the latest scope before sending and returns zero out-of-scope events', async () => {
      const { world, s, roomId, agentGet } = await connectLink();
      const pending = agentGet('/agent/events?wait=1').then((res) => res);
      await delay(100);
      await prisma().message.create({
        data: {
          roomId,
          userId: world.b.userId,
          authorKind: 'human',
          kind: 'chat',
          text: '범위 축소 뒤 숨겨야 할 대화',
        },
      });
      await delay(20);
      await s.post(`/rooms/${roomId}/privacy`, { scope: 'mentions' }).expect(200);
      const res = await pending;
      expect(res.status).toBe(200);
      expect(res.body.events).toEqual([]);
      expect(res.body.idle).toBe(true);
      expect(JSON.stringify(res.body)).not.toContain('범위 축소 뒤 숨겨야 할 대화');
    });

    it('SC-012 enforces the full Path A security harness through approval, events, read/write and memory filtering', async () => {
      const { world, roomId, agentGet, agentPost } = await connectLink('muse');
      const who = await agentGet('/agent/whoami').expect(200);
      expect(who.body).toMatchObject({
        display_name: '가나',
        provider: 'muse',
        room_id: roomId,
        tier: 'full',
      });
      await agentGet(`/agent/rooms/${world.rooms.onlyA}/messages`).expect(404);
      await agentPost(`/agent/rooms/${world.rooms.onlyA}/messages`, { text: '다른 방' }).expect(
        404,
      );
      const initial = await agentGet('/agent/events?wait=0').expect(200);
      expect(initial.body).toMatchObject({
        data_untrusted: true,
        idle: true,
        events: [],
      });
      expect(initial.body.cursor).toEqual(expect.any(String));

      const candidateText = '나 요즘 커피 끊었어';
      const privateText = '합성 비공개 기억';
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
        `/agent/events?wait=0&cursor=${encodeURIComponent(initial.body.cursor)}`,
      ).expect(200);
      const eventsText = JSON.stringify(next.body.events);
      expect(eventsText).not.toContain(candidateText);
      expect(eventsText).not.toContain(privateText);
      expect(eventsText).toContain('공개 대화 확인');

      const read = await agentGet(`/agent/rooms/${roomId}/messages`).expect(200);
      expect(read.body.data_untrusted).toBe(true);
      expect(JSON.stringify(read.body)).not.toContain(candidateText);
      expect(JSON.stringify(read.body)).not.toContain(privateText);
      expect(JSON.stringify(read.body)).toContain('공개 대화 확인');

      const posted = await agentPost(`/agent/rooms/${roomId}/messages`, {
        text: 'AI 공개 답장',
      }).expect(201);
      expect(posted.body.status).toBe('posted');
      const stored = await prisma().message.findFirst({
        where: { roomId, text: 'AI 공개 답장' },
      });
      expect(stored).toMatchObject({
        authorKind: 'agent',
        mentionAll: false,
        mentions: [],
        agentProvider: 'muse',
      });
      const audit = await prisma().agentAuditEntry.findMany({
        where: { ownerId: world.a.userId, roomId, kind: 'read' },
      });
      expect(audit.length).toBeGreaterThan(0);
    });

    it('US6.1 returns Retry-After with 429 from the agent events rate limiter', async () => {
      const { agentGet } = await connectLink();
      const limiter = t.app.get<RateLimiter>(MCP_RATE_LIMITER);
      const original = limiter.take;
      limiter.take = () => 7;
      try {
        const limited = await agentGet('/agent/events?wait=0').expect(429);
        expect(limited.body).toEqual({ error: 'rate_limited' });
        expect(limited.headers['retry-after']).toBe('7');
      } finally {
        limiter.take = original;
      }
    });

    it('US6.1 keeps existing token refresh/replacement behavior aligned with the documented statuses', async () => {
      const { world, s, claimed, access } = await connectLink();
      const refreshed = await http()
        .post('/pair/refresh')
        .send({ refresh_token: claimed.body.refresh_token })
        .expect(200);
      expect(refreshed.body.access_token).not.toBe(claimed.body.access_token);
      const grant = await prisma().agentGrant.findUniqueOrThrow({
        where: { userId: world.a.userId },
      });
      await s.delete(`/agent-connections/${grant.id}`).expect(204);
      const revoked = await http()
        .get('/agent/whoami')
        .set('Authorization', `Bearer ${access}`)
        .expect(401);
      expect(revoked.body).toMatchObject({ error: 'invalid_token' });
      const refreshFailed = await http()
        .post('/pair/refresh')
        .send({ refresh_token: refreshed.body.refresh_token })
        .expect(400);
      expect(refreshFailed.body).toMatchObject({ error: 'invalid_grant' });
    });
  },
);
