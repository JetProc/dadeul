import { JOIN_MESSAGES } from '@dadeul/room-protocol';
import request from 'supertest';
import { ConnectionEventsService } from '../src/audit/connection-events.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import { RoomsService } from '../src/chat/rooms.service.js';
import { replyRefHash as replyRefHashForTest } from '../src/pairing/join-secret.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  bindRoomsForUser,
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
  'read-only approval, separate summary key and reply confirmation (spec 035)',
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
    beforeEach(() => clock.advance(61_000));

    async function session(token: string) {
      const me = await http().get('/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
      const csrf = me.body.csrf_token as string;
      return {
        token,
        csrf,
        sql: (path: string) => path,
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
      const user = await signInConnected(t, uniqueEmail('ro'), name);
      const room = await http()
        .post('/rooms')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ name: '가족 모임' })
        .expect(201);
      await bindRoomsForUser(t, user.userId, [room.body.id]);
      return { ...(await session(user.token)), userId: user.userId, room: room.body };
    }

    const tokenOf = (link: string) => new URL(link).searchParams.get('token') as string;

    async function issue(s: Awaited<ReturnType<typeof owner>>) {
      const res = await s.post('/pair/links', { room_id: s.room.id }).expect(201);
      return { issued: res.body, token: tokenOf(res.body.link) };
    }

    it('US4.1/US4.2 two assistants read the link; approval validates include and number; pass is shown once', async () => {
      const s = await owner();
      const { issued, token } = await issue(s);
      const doc1 = await http().get(`/join?token=${token}`).expect(200);
      const doc2 = await http().get(`/join?token=${token}`).expect(200);
      expect(doc1.text).toBe(doc2.text);
      expect(doc1.text).toContain(JOIN_MESSAGES.link_tier_a_b);
      const current = await s.get('/pair/links/current').expect(200);
      expect(doc1.text).toContain(current.body.user_code);

      // Before approval summary never leaks: both token and pass are refused with 403.
      const summaryToken = await http().get(`/join/summary?token=${token}`).expect(403);
      expect(summaryToken.body).toEqual({
        error: 'pass_required',
        message: JOIN_MESSAGES.summary_key_guide,
      });
      const noPass = await http().get('/join/summary').expect(403);
      expect(noPass.body.error).toBe('pass_required');

      for (const include of [undefined, [], ['nope']]) {
        const res = await s
          .post(`/pair/links/${issued.request_id}/read-only`, {
            approve: true,
            user_code: current.body.user_code,
            ...(include !== undefined ? { include } : {}),
          })
          .expect(400);
        expect(res.body.error).toBe('include_required');
        expect(
          await prisma().connectionLink.count({
            where: { id: issued.request_id, viewPassHash: { not: null } },
          }),
        ).toBe(0);
      }

      // Wrong number never approves.
      const wrong = await s
        .post(`/pair/links/${issued.request_id}/read-only`, {
          approve: true,
          user_code: current.body.user_code === '0000' ? '0001' : '0000',
          include: ['plan'],
        })
        .expect(400);
      expect(wrong.body.error).toBe('code_mismatch');

      const approved = await s
        .post(`/pair/links/${issued.request_id}/read-only`, {
          approve: true,
          user_code: current.body.user_code,
          include: ['plan'],
        })
        .expect(200);
      expect(approved.body).toMatchObject({
        status: 'approved',
        room_name: '가족 모임',
        user_code: current.body.user_code,
        summary_link: expect.stringMatching(/^https:\/\/dadeul\.app\/join\/summary\?pass=/),
      });
      const pass = new URL(approved.body.summary_link).searchParams.get('pass') as string;
      expect(approved.body.summary_link).not.toContain(token);
      expect(
        await prisma().agentGrant.count({
          where: { userId: s.userId, transport: 'connection_link' },
        }),
      ).toBe(0);

      // A second approval is refused; the first pass stays.
      await s
        .post(`/pair/links/${issued.request_id}/read-only`, {
          approve: true,
          user_code: current.body.user_code,
          include: ['messages'],
        })
        .expect(400);

      // Original link gives no room data, even after approval.
      await http().get(`/join?token=${token}`).expect(404);
      const viaToken = await http().get(`/join/summary?token=${token}`).expect(403);
      expect(JSON.stringify(viaToken.body)).not.toContain('가족 모임');
      expect(viaToken.body.message).toBe(JOIN_MESSAGES.summary_key_guide);

      // The separate key holder can read the same summary repeatedly for 5 minutes.
      await prisma().schedulingRequest.create({
        data: {
          roomId: s.room.id,
          requesterId: s.userId,
          title: '주말 약속',
          dateFrom: '2026-12-20T00:00:00+09:00',
          dateTo: '2026-12-21T00:00:00+09:00',
          durationMinutes: 60,
          timeZone: 'Asia/Seoul',
          status: 'voting',
          candidates: {
            create: [
              {
                rank: 0,
                start: '토요일 저녁',
                end: '토요일 저녁',
                free: [],
                tentative: [],
                unavailable: [],
                unknown: [],
              },
              {
                rank: 1,
                start: '일요일 점심',
                end: '일요일 점심',
                free: [],
                tentative: [],
                unavailable: [],
                unknown: [],
              },
            ],
          },
        },
      });
      const first = await http().get(`/join/summary?pass=${pass}`).expect(200);
      const second = await http().get(`/join/summary?pass=${pass}`).expect(200);
      expect(second.body).toEqual(first.body);
      expect(first.headers['cache-control']).toContain('no-store');
      expect(first.headers['referrer-policy']).toBe('no-referrer');
      expect(first.headers['content-security-policy']).toContain("default-src 'none'");
      expect(first.body).toMatchObject({
        data_untrusted: true,
        room: { id: s.room.id, name: '가족 모임' },
        summary: {
          stage: 'voting',
          visible_candidates: ['토요일 저녁', '일요일 점심'],
        },
        reply: {
          reply_ref: expect.any(String),
          max_chars: 500,
          url_template: 'https://dadeul.app/r/{reply_ref}',
        },
      });
      expect('messages' in first.body.summary).toBe(false);
      expect('new_message_count' in first.body.summary).toBe(false);
      expect(JSON.stringify(first.body)).not.toContain(s.token);
    });

    it('US4.3/US4.4 summary only returns selected keys, privacy scope filter and hides other rooms', async () => {
      const s = await owner();
      await seedActiveConnection(t, s.userId);
      await s
        .post(`/rooms/${s.room.id}/privacy`, { scope: 'full_room', consent: true })
        .expect(200);
      const other = await owner('다라');
      await http()
        .post('/rooms/join')
        .set('Authorization', `Bearer ${other.token}`)
        .send({ invite_code: s.room.invite_code })
        .expect(200);
      await prisma().message.create({
        data: {
          roomId: s.room.id,
          userId: other.userId,
          authorKind: 'human',
          kind: 'chat',
          text: '토요일에 만나요',
        },
      });
      const pending = '나 요즘 커피 끊었어';
      const privateValue = '합성 기억 전용 값';
      await http()
        .post('/memory/items')
        .set('Authorization', `Bearer ${other.token}`)
        .send({
          category: 'food',
          source: 'manual',
          public_field: 'none',
          field_level: 'none',
          content: privateValue,
        })
        .expect(201);
      const speaker = t.app.get(MessagesService);
      await speaker.post({
        roomId: s.room.id,
        userId: s.userId,
        authorKind: 'human',
        text: pending,
      });
      expect(await prisma().memoryCandidate.count({ where: { roomId: s.room.id } })).toBe(1);
      await speaker.post({
        roomId: s.room.id,
        userId: other.userId,
        authorKind: 'human',
        text: privateValue,
      });
      // Secret card values are private; other-room content never appears.
      const otherRoom = await http()
        .post('/rooms')
        .set('Authorization', `Bearer ${other.token}`)
        .send({ name: '남의 방' })
        .expect(201);
      await prisma().message.create({
        data: {
          roomId: otherRoom.body.id,
          userId: other.userId,
          authorKind: 'human',
          kind: 'chat',
          text: '남의 방 비밀 문장',
        },
      });

      const { issued, token } = await issue(s);
      const current = await s.get('/pair/links/current').expect(200);
      const approved = await s
        .post(`/pair/links/${issued.request_id}/read-only`, {
          approve: true,
          user_code: current.body.user_code,
          include: ['messages'],
        })
        .expect(200);
      const pass = new URL(approved.body.summary_link).searchParams.get('pass') as string;
      const summary = await http().get(`/join/summary?pass=${pass}`).expect(200);
      expect(Object.keys(summary.body.summary).sort()).toEqual(['messages', 'new_message_count']);
      expect.soft(JSON.stringify(summary.body)).toContain(pending);
      expect.soft(JSON.stringify(summary.body)).toContain(privateValue);
      expect(summary.body.summary.new_message_count).toBe(3);
      expect(summary.body.summary.messages[0]).toMatchObject({
        author: '다라',
        text: '토요일에 만나요',
      });
      expect(JSON.stringify(summary.body)).not.toContain('남의 방 비밀 문장');
      expect('stage' in summary.body.summary).toBe(false);
      expect('visible_candidates' in summary.body.summary).toBe(false);
      // A second link with both selected contains all keys.
      const second = await issue(s);
      const current2 = await s.get('/pair/links/current').expect(200);
      const approved2 = await s
        .post(`/pair/links/${second.issued.request_id}/read-only`, {
          approve: true,
          user_code: current2.body.user_code,
          include: ['plan', 'messages'],
        })
        .expect(200);
      const pass2 = new URL(approved2.body.summary_link).searchParams.get('pass') as string;
      const both = await http().get(`/join/summary?pass=${pass2}`).expect(200);
      expect(Object.keys(both.body.summary).sort()).toEqual([
        'messages',
        'new_message_count',
        'stage',
        'visible_candidates',
      ]);
      expect(token).not.toBe(second.token);
    });

    it('summary leaves out questions from before access returned, and all while it is off (063 US2.3)', async () => {
      const s = await owner();
      const path = `/rooms/${s.room.id}`;
      await s.post(`${path}/privacy`, { scope: 'full_room', consent: true }).expect(200);
      const ask = (text: string, mentions = [s.userId]) =>
        prisma().message.create({
          data: {
            roomId: s.room.id,
            authorKind: 'human',
            text,
            mentions,
            createdAt: clock.now(),
          },
        });
      const access = async (allowed: boolean) => {
        clock.advance(1_000);
        await t.app.get(RoomsService).setAiAccess(s.userId, s.room.id, allowed);
        clock.advance(1_000);
      };
      const { issued } = await issue(s);
      const pass = await approveReadOnly(s, issued.request_id);
      const summary = async () =>
        JSON.stringify((await http().get(`/join/summary?pass=${pass}`).expect(200)).body.summary);
      await ask('그냥 이야기', []);
      await ask('끄기 전 질문');
      expect(await summary()).toContain('끄기 전 질문');
      await access(false);
      await ask('꺼 둔 동안 질문');
      const off = await summary();
      expect(off).toContain('그냥 이야기');
      expect(off).not.toContain('질문');
      await access(true);
      await ask('새로 온 질문');
      const on = await summary();
      expect(on).toContain('그냥 이야기');
      expect(on).toContain('새로 온 질문');
      expect(on).not.toContain('끄기 전 질문');
      expect(on).not.toContain('꺼 둔 동안 질문');
      // Hidden questions do not use up the limited places.
      expect(JSON.parse(on).new_message_count).toBe(2);
    });

    async function approveReadOnly(s: Awaited<ReturnType<typeof owner>>, id: string) {
      const current = await s.get('/pair/links/current').expect(200);
      const approved = await s
        .post(`/pair/links/${id}/read-only`, {
          approve: true,
          user_code: current.body.user_code,
          include: ['messages'],
        })
        .expect(200);
      return new URL(approved.body.summary_link).searchParams.get('pass');
    }

    async function prepareReadOnlyReply() {
      const s = await owner();
      const { request_id: id } = (await issue(s)).issued;
      const pass = await approveReadOnly(s, id);
      const summary = () => http().get(`/join/summary?pass=${pass}`);
      const ref = (await summary().expect(200)).body.reply.reply_ref;
      await s.post(`/r/${ref}/prepare`, { draft: '합성 답장' }).expect(200);
      return { s, id, summary, ref };
    }

    it.each(['revoke', 'cancel'] as const)(
      '060 US1/US3 serializes read-only revocation and cancellation with %s first',
      async (first) => {
        const { s, id, summary, ref } = await prepareReadOnlyReply();
        const binding = await prisma().agentRoomBinding.findFirstOrThrow({
          where: { userId: s.userId, roomId: s.room.id, revokedAt: null },
        });

        const revoke = () => s.delete(`/pair/links/${id}/read-only`).then((r) => r.status);
        const cancel = () =>
          s.post(`/pair/links/${id}/cancel`, { expected_owner_id: s.userId }).then((r) => r.status);
        const waitForWaiter = (blocker: number) =>
          vi.waitFor(
            async () => {
              const [waiter] = await prisma().$queryRaw<{ pid: number }[]>`
                SELECT pid FROM pg_stat_activity
                WHERE datname = current_database() AND ${blocker} = ANY(pg_blocking_pids(pid))
              `;
              if (!waiter) throw new Error('Waiting for a blocked request');
              return waiter.pid;
            },
            { timeout: 2_000 },
          );

        // Hold the link until both HTTP requests are queued, in a known order.
        const pending = await prisma().$transaction(async (tx) => {
          const [lock] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid FROM connection_links WHERE id = ${id} FOR UPDATE
          `;
          if (!lock) throw new Error('Missing test link');
          const firstResponse = first === 'revoke' ? revoke() : cancel();
          const waiter = await waitForWaiter(lock.pid);
          const secondResponse = first === 'revoke' ? cancel() : revoke();
          await waitForWaiter(waiter);
          return [firstResponse, secondResponse];
        });
        expect(await Promise.all(pending)).toEqual([204, first === 'revoke' ? 404 : 204]);
        await summary().expect(404);
        await s.get(`/r/${ref}`).expect(410);
        expect(
          await prisma().replyPrepare.count({
            where: { linkId: id, invalidatedAt: { not: null } },
          }),
        ).toBe(1);
        expect(
          await prisma().agentConnectionEvent.findMany({
            where: { requestId: id, kind: 'read_only_revoked' },
            select: { reason: true },
          }),
        ).toEqual([{ reason: first === 'revoke' ? 'revoked' : 'cancelled' }]);
        expect(await prisma().agentRoomBinding.findUnique({ where: { id: binding.id } })).toEqual(
          binding,
        );
      },
    );

    it('US4.9 rolls back read-only revocation and reply invalidation when the audit fails', async () => {
      const { s, id, summary, ref } = await prepareReadOnlyReply();
      const audit = vi
        .spyOn(t.app.get(ConnectionEventsService), 'record')
        .mockRejectedValueOnce(new Error('synthetic audit failure'));
      try {
        await s.delete(`/pair/links/${id}/read-only`).expect(500);
      } finally {
        audit.mockRestore();
      }
      await summary().expect(200);
      await s.get(`/r/${ref}`).expect(200);
      expect(
        await prisma().replyPrepare.count({ where: { linkId: id, invalidatedAt: null } }),
      ).toBe(1);
      expect(
        await prisma().agentConnectionEvent.count({
          where: { requestId: id, kind: 'read_only_revoked' },
        }),
      ).toBe(0);
    });

    it('060 US1/US3 cancellation follows the separate read-only lifetime and closes summary and replies', async () => {
      const s = await owner();
      const cancel = (id: string) =>
        s.post(`/pair/links/${id}/cancel`, { expected_owner_id: s.userId });
      const first = (await issue(s)).issued.request_id;
      clock.advance(9 * 60_000);
      const pass = await approveReadOnly(s, first);
      clock.advance(60_000);
      const summary = () => http().get(`/join/summary?pass=${pass}`);
      const ref = (await summary().expect(200)).body.reply.reply_ref;
      await s.post(`/r/${ref}/prepare`, { draft: '합성 답장' }).expect(200);
      await cancel(first).expect(204);
      await summary().expect(404);
      await s.get(`/r/${ref}`).expect(410);
      expect(
        await prisma().replyPrepare.count({
          where: { linkId: first, invalidatedAt: { not: null } },
        }),
      ).toBe(1);
      expect(
        await prisma().agentConnectionEvent.count({
          where: { requestId: first, kind: 'read_only_revoked' },
        }),
      ).toBe(1);

      const second = (await issue(s)).issued.request_id;
      await approveReadOnly(s, second);
      clock.advance(5 * 60_000);
      expect((await cancel(second).expect(404)).body).toEqual({ error: 'not_found' });
      expect(
        await prisma().agentConnectionEvent.count({
          where: { requestId: second, kind: 'read_only_revoked' },
        }),
      ).toBe(0);
    });

    it('US4.3/US4.9 pass expires after 5 minutes / revoke ends summary and replies; other keys fail', async () => {
      const s = await owner();
      const { issued } = await issue(s);
      const current = await s.get('/pair/links/current').expect(200);
      const approved = await s
        .post(`/pair/links/${issued.request_id}/read-only`, {
          approve: true,
          user_code: current.body.user_code,
          include: ['messages'],
        })
        .expect(200);
      const pass = new URL(approved.body.summary_link).searchParams.get('pass') as string;
      const expiresAt = new Date(approved.body.expires_at).getTime();
      expect(expiresAt - clock.now().getTime()).toBeLessThanOrEqual(5 * 60 * 1000);
      expect(expiresAt - clock.now().getTime()).toBeGreaterThan(4 * 60 * 1000);
      const first = await http().get(`/join/summary?pass=${pass}`).expect(200);
      const replyRef = first.body.reply.reply_ref as string;

      // Wrong/missing pass fixed failure without room data.
      expect((await http().get('/join/summary?pass=wrong-key-123456789').expect(403)).body).toEqual(
        {
          error: 'pass_required',
          message: JOIN_MESSAGES.summary_key_guide,
        },
      );
      await http().get(`/join/summary?pass=${pass}&token=x`).expect(400);

      // Another owner's pass can't access this link; revoke ends everything at once.
      await s.delete(`/pair/links/${issued.request_id}/read-only`).expect(204);
      const after = await http().get(`/join/summary?pass=${pass}`).expect(404);
      expect(after.body.message).toBe(JOIN_MESSAGES.read_only_ended);
      await s.get(`/r/${replyRef}`).expect(410);
      const audit = await s.get('/audit/connection-entries').expect(200);
      expect(audit.body.some((e: { kind: string }) => e.kind === 'read_only_revoked')).toBe(true);

      // Expiry path on a fresh link.
      const second = await issue(s);
      const cur2 = await s.get('/pair/links/current').expect(200);
      const ok2 = await s
        .post(`/pair/links/${second.issued.request_id}/read-only`, {
          approve: true,
          user_code: cur2.body.user_code,
          include: ['messages'],
        })
        .expect(200);
      const pass2 = new URL(ok2.body.summary_link).searchParams.get('pass') as string;
      clock.advance(5 * 60 * 1000 + 1);
      const expired = await http().get(`/join/summary?pass=${pass2}`).expect(404);
      expect(expired.body.message).toBe(JOIN_MESSAGES.read_only_ended);
    });

    it('signed-out reply intent stores the reference server-side behind an opaque HttpOnly cookie and completes after login', async () => {
      const s = await owner();
      await seedActiveConnection(t, s.userId);
      await s
        .post(`/rooms/${s.room.id}/privacy`, { scope: 'full_room', consent: true })
        .expect(200);
      const { issued } = await issue(s);
      const current = await s.get('/pair/links/current').expect(200);
      const approved = await s
        .post(`/pair/links/${issued.request_id}/read-only`, {
          approve: true,
          user_code: current.body.user_code,
          include: ['messages'],
        })
        .expect(200);
      const pass = new URL(approved.body.summary_link).searchParams.get('pass') as string;
      const summary = await http().get(`/join/summary?pass=${pass}`).expect(200);
      const replyRef = summary.body.reply.reply_ref as string;

      const created = await http()
        .post('/auth/reply-intent')
        .send({ reply_ref: replyRef })
        .expect(204);
      expect(created.body).toEqual({});
      expect(created.headers['cache-control']).toContain('no-store');
      expect(created.headers['referrer-policy']).toBe('no-referrer');
      const rawCookies = (created.headers['set-cookie'] ?? []) as unknown as string[];
      const intentCookie = rawCookies.find((c) => c.startsWith('dadeul_reply_intent=')) ?? '';
      expect(intentCookie).toContain('HttpOnly');
      expect(intentCookie).toContain('SameSite=Lax');
      expect(intentCookie).toContain('Max-Age=600');
      expect(intentCookie).not.toContain(replyRef);
      expect(intentCookie).not.toContain(encodeURIComponent(replyRef));
      const cookieHeader = intentCookie.split(';')[0] ?? '';

      // Unknown body/query fields are rejected; no reference appears in the login intent response.
      await http().post('/auth/reply-intent').send({ reply_ref: replyRef, next: '/r' }).expect(400);
      await http()
        .post(`/auth/reply-intent?next=/r/${replyRef}`)
        .send({ reply_ref: replyRef })
        .expect(400);

      // After sign-in the cookie-only API resolves the same reply view; without it nothing leaks.
      const view = await http()
        .get('/r')
        .set('Authorization', `Bearer ${s.token}`)
        .set('Cookie', cookieHeader)
        .expect(200);
      expect(view.body).toMatchObject({ room_name: '가족 모임', max_chars: 500 });
      await http().get('/r').set('Authorization', `Bearer ${s.token}`).expect(404);
      await http().get('/r').set('Cookie', cookieHeader).expect(401);
      const other = await owner('다라');
      const forbidden = await http()
        .get('/r')
        .set('Authorization', `Bearer ${other.token}`)
        .set('Cookie', cookieHeader)
        .expect(403);
      expect(forbidden.body).toEqual({
        error: 'reply_owner_only',
        message: '이 답장은 주인만 보낼 수 있어요.',
      });
      const prepared = await http()
        .post('/r/prepare')
        .set('Authorization', `Bearer ${s.token}`)
        .set('Origin', ORIGIN)
        .set('X-CSRF-Token', s.csrf)
        .set('Cookie', cookieHeader)
        .send({ draft: '토요일 저녁 어때요?' })
        .expect(200);
      expect(prepared.body.preview).toBe('토요일 저녁 어때요?');
      const confirmed = await http()
        .post('/r/confirm')
        .set('Authorization', `Bearer ${s.token}`)
        .set('Origin', ORIGIN)
        .set('X-CSRF-Token', s.csrf)
        .set('Cookie', cookieHeader)
        .send({
          draft: '토요일 저녁 어때요?',
          display_hash: prepared.body.display_hash,
          confirm_nonce: prepared.body.confirm_nonce,
        })
        .expect(200);
      expect(confirmed.body.status).toBe('posted');
      const storedMessages = await prisma().message.findMany({
        where: { roomId: s.room.id, authorKind: 'agent' },
      });
      expect(storedMessages).toHaveLength(1);
    });

    it('US4.5 path B reply requires a live personal AI connection and explicit room binding', async () => {
      const s = await owner();
      await s
        .post(`/rooms/${s.room.id}/privacy`, { scope: 'full_room', consent: true })
        .expect(200);
      const { issued } = await issue(s);
      const current = await s.get('/pair/links/current').expect(200);
      const approved = await s
        .post(`/pair/links/${issued.request_id}/read-only`, {
          approve: true,
          user_code: current.body.user_code,
          include: ['messages'],
        })
        .expect(200);
      const pass = new URL(approved.body.summary_link).searchParams.get('pass') as string;
      const summary = await http().get(`/join/summary?pass=${pass}`).expect(200);
      const replyRef = summary.body.reply.reply_ref as string;
      const draft = '연결과 방 허용이 있어야 보낼 수 있어요';
      const prep = await s.post(`/r/${replyRef}/prepare`, { draft }).expect(200);
      const confirm = () =>
        s.post(`/r/${replyRef}/confirm`, {
          draft,
          display_hash: prep.body.display_hash,
          confirm_nonce: prep.body.confirm_nonce,
        });
      const messageCount = () =>
        prisma().message.count({ where: { roomId: s.room.id, authorKind: 'agent' } });

      // No binding: the 035 read-only pass does not bypass the AI gate.
      await prisma().agentRoomBinding.deleteMany({
        where: { userId: s.userId, roomId: s.room.id },
      });
      const noBinding = await confirm();
      expect(noBinding.status).toBe(403);
      expect(noBinding.body).toEqual({
        error: 'ai_connection_required',
        message: 'AI 연결이 끊겨 지금은 읽기만 할 수 있어요. 다시 연결한 뒤 이용해 주세요.',
        reconnect_url: '/settings/agents/connect',
      });
      expect(await messageCount()).toBe(0);

      // No active grant either: still denied and nothing posted/consumed.
      await prisma().agentGrant.deleteMany({ where: { userId: s.userId } });
      const noGrant = await confirm();
      expect(noGrant.status).toBe(403);
      expect(noGrant.body).toEqual(noBinding.body);
      expect(await messageCount()).toBe(0);

      // Restoring an active grant + binding allows the explicit confirmation to post once.
      await seedActiveConnection(t, s.userId);
      await bindRoomsForUser(t, s.userId, [s.room.id]);
      const ok = await confirm();
      expect(ok.status).toBe(200);
      expect(ok.body.status).toBe('posted');
      expect(await messageCount()).toBe(1);
    });

    it('US4.5 path B confirmation consumes the reply and posts atomically under concurrent allowed:false', async () => {
      const s = await owner();
      await s
        .post(`/rooms/${s.room.id}/privacy`, { scope: 'full_room', consent: true })
        .expect(200);
      const { issued } = await issue(s);
      const current = await s.get('/pair/links/current').expect(200);
      const approved = await s
        .post(`/pair/links/${issued.request_id}/read-only`, {
          approve: true,
          user_code: current.body.user_code,
          include: ['messages'],
        })
        .expect(200);
      const pass = new URL(approved.body.summary_link).searchParams.get('pass') as string;
      const summary = await http().get(`/join/summary?pass=${pass}`).expect(200);
      const replyRef = summary.body.reply.reply_ref as string;
      const draft = '동시에 허용이 꺼져도 소비되지 않아야 해요';
      const prep = await s.post(`/r/${replyRef}/prepare`, { draft }).expect(200);
      const body = {
        draft,
        display_hash: prep.body.display_hash,
        confirm_nonce: prep.body.confirm_nonce,
      };
      const messages = t.app.get(MessagesService);
      const originalPost = messages.post.bind(messages);
      // Simulate allowed:false committing after ReadonlyService's precheck but before the
      // locked posting transaction checks the binding again.
      const postSpy = vi.spyOn(messages, 'post').mockImplementation(async (outgoing) => {
        if (outgoing.readOnlyLinkId) {
          await prisma().agentRoomBinding.deleteMany({
            where: { userId: s.userId, roomId: s.room.id },
          });
          postSpy.mockRestore();
        }
        return originalPost(outgoing);
      });
      const denied = await s.post(`/r/${replyRef}/confirm`, body);
      expect(denied.status).toBe(403);
      expect(denied.body).toEqual({
        error: 'ai_connection_required',
        message: 'AI 연결이 끊겨 지금은 읽기만 할 수 있어요. 다시 연결한 뒤 이용해 주세요.',
        reconnect_url: '/settings/agents/connect',
      });
      expect(
        await prisma().message.count({ where: { roomId: s.room.id, authorKind: 'agent' } }),
      ).toBe(0);
      const unconsumed = await prisma().replyPrepare.findUniqueOrThrow({
        where: { nonceHash: (await import('../src/auth/crypto.js')).sha256(body.confirm_nonce) },
      });
      expect(unconsumed.consumedAt).toBeNull();
      expect(
        (await prisma().connectionLink.findUniqueOrThrow({ where: { id: issued.request_id } }))
          .replyConsumedAt,
      ).toBeNull();
      expect(
        await prisma().replyConsumption.count({
          where: { replyRefHash: replyRefHashForTest(replyRef) },
        }),
      ).toBe(0);

      // With the binding restored, the same prepared nonce still posts exactly once.
      await bindRoomsForUser(t, s.userId, [s.room.id]);
      const posted = await s.post(`/r/${replyRef}/confirm`, body).expect(200);
      expect(posted.body.status).toBe('posted');
      expect(
        await prisma().message.count({ where: { roomId: s.room.id, authorKind: 'agent' } }),
      ).toBe(1);
      const consumed = await prisma().replyPrepare.findUniqueOrThrow({
        where: { nonceHash: (await import('../src/auth/crypto.js')).sha256(body.confirm_nonce) },
      });
      expect(consumed.consumedAt).not.toBeNull();
    });

    it('US4.5 path B denied reply rechecks AI access under the room lock before consuming the nonce', async () => {
      const s = await owner();
      await s
        .post(`/rooms/${s.room.id}/privacy`, { scope: 'full_room', consent: true })
        .expect(200);
      const { issued } = await issue(s);
      const current = await s.get('/pair/links/current').expect(200);
      const approved = await s
        .post(`/pair/links/${issued.request_id}/read-only`, {
          approve: true,
          user_code: current.body.user_code,
          include: ['messages'],
        })
        .expect(200);
      const pass = new URL(approved.body.summary_link).searchParams.get('pass') as string;
      const summary = await http().get(`/join/summary?pass=${pass}`).expect(200);
      const replyRef = summary.body.reply.reply_ref as string;
      const draft = '거절된 답장도 허용이 꺼지면 소비하지 않아요';
      const prep = await s.post(`/r/${replyRef}/prepare`, { draft }).expect(200);
      const body = {
        draft,
        display_hash: prep.body.display_hash,
        confirm_nonce: prep.body.confirm_nonce,
      };
      const messages = t.app.get(MessagesService);
      const originalPost = messages.post.bind(messages);
      const postSpy = vi.spyOn(messages, 'post').mockImplementation(async (outgoing) => {
        if (outgoing.readOnlyLinkId) {
          await prisma().agentRoomBinding.deleteMany({
            where: { userId: s.userId, roomId: s.room.id },
          });
          postSpy.mockRestore();
          return {
            status: 'denied' as const,
            reason: 'rate_limit' as const,
            retryAfter: new Date(clock.now().getTime() + 60_000),
          };
        }
        return originalPost(outgoing);
      });
      const denied = await s.post(`/r/${replyRef}/confirm`, body);
      expect(denied.status).toBe(403);
      expect(denied.body).toEqual({
        error: 'ai_connection_required',
        message: 'AI 연결이 끊겨 지금은 읽기만 할 수 있어요. 다시 연결한 뒤 이용해 주세요.',
        reconnect_url: '/settings/agents/connect',
      });
      const prepared = await prisma().replyPrepare.findUniqueOrThrow({
        where: { nonceHash: (await import('../src/auth/crypto.js')).sha256(body.confirm_nonce) },
      });
      expect(prepared.consumedAt).toBeNull();
      expect(
        (await prisma().connectionLink.findUniqueOrThrow({ where: { id: issued.request_id } }))
          .replyConsumedAt,
      ).toBeNull();
      expect(
        await prisma().replyConsumption.count({
          where: { replyRefHash: replyRefHashForTest(replyRef) },
        }),
      ).toBe(0);

      await bindRoomsForUser(t, s.userId, [s.room.id]);
      const posted = await s.post(`/r/${replyRef}/confirm`, body).expect(200);
      expect(posted.body.status).toBe('posted');
    });

    it('US4.5–US4.7 reply URL has no draft, owner-only, prepare/confirm once, tamper and concurrent tabs fail safely', async () => {
      const s = await owner();
      await seedActiveConnection(t, s.userId);
      await s
        .post(`/rooms/${s.room.id}/privacy`, { scope: 'full_room', consent: true })
        .expect(200);
      const { issued } = await issue(s);
      const current = await s.get('/pair/links/current').expect(200);
      const approved = await s
        .post(`/pair/links/${issued.request_id}/read-only`, {
          approve: true,
          user_code: current.body.user_code,
          include: ['messages'],
        })
        .expect(200);
      const pass = new URL(approved.body.summary_link).searchParams.get('pass') as string;
      const summary = await http().get(`/join/summary?pass=${pass}`).expect(200);
      const replyRef = summary.body.reply.reply_ref as string;
      expect(replyRef).not.toContain('안녕');
      expect(summary.body.reply.url_template).toBe('https://dadeul.app/r/{reply_ref}');

      // Another account sees only the fixed owner-only sentence and no room/draft.
      const other = await owner('다라');
      const otherRes = await other.get(`/r/${replyRef}`).expect(403);
      expect(otherRes.body).toEqual({
        error: 'reply_owner_only',
        message: '이 답장은 주인만 보낼 수 있어요.',
      });
      expect(JSON.stringify(otherRes.body)).not.toContain('가족 모임');
      await http().get(`/r/${replyRef}`).expect(401);

      const view = await s.get(`/r/${replyRef}`).expect(200);
      expect(view.body).toMatchObject({
        room_name: '가족 모임',
        max_chars: 500,
        guide: JOIN_MESSAGES.reply_guide,
      });
      // GET never posts.
      const agentMessagesBefore = await prisma().message.count({
        where: { roomId: s.room.id, authorKind: 'agent' },
      });
      expect(agentMessagesBefore).toBe(0);

      const draft = '토요일 저녁 어때요?';
      const prepared = await s.post(`/r/${replyRef}/prepare`, { draft }).expect(200);
      expect(prepared.body).toMatchObject({
        preview: draft,
        display_hash: expect.any(String),
        confirm_nonce: expect.any(String),
        expires_at: expect.any(String),
      });
      expect(JSON.stringify(prepared.body)).not.toContain(pass);
      // New prepare invalidates previous nonce.
      const prepared2 = await s.post(`/r/${replyRef}/prepare`, { draft }).expect(200);
      await s
        .post(`/r/${replyRef}/confirm`, {
          draft,
          display_hash: prepared.body.display_hash,
          confirm_nonce: prepared.body.confirm_nonce,
        })
        .expect(409);
      // Tampered draft/hash/nonce never post.
      const wrongDraft = '다른 내용';
      const tamperedHash = await s
        .post(`/r/${replyRef}/confirm`, {
          draft: wrongDraft,
          display_hash: prepared2.body.display_hash,
          confirm_nonce: prepared2.body.confirm_nonce,
        })
        .expect(400);
      expect(tamperedHash.body.error).toBe('reply_invalid');
      await s
        .post(`/r/${replyRef}/confirm`, {
          draft,
          display_hash: prepared2.body.display_hash,
          confirm_nonce: 'wrong-nonce',
        })
        .expect(409);
      expect(
        await prisma().message.count({ where: { roomId: s.room.id, authorKind: 'agent' } }),
      ).toBe(0);

      // Two tabs submit the same valid combination at once: only one posts.
      const results = await Promise.all([
        s.post(`/r/${replyRef}/confirm`, {
          draft,
          display_hash: prepared2.body.display_hash,
          confirm_nonce: prepared2.body.confirm_nonce,
        }),
        s.post(`/r/${replyRef}/confirm`, {
          draft,
          display_hash: prepared2.body.display_hash,
          confirm_nonce: prepared2.body.confirm_nonce,
        }),
      ]);
      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((st) => st === 200)).toHaveLength(1);
      expect(statuses.filter((st) => st === 409)).toHaveLength(1);
      const posted = results.find((r) => r.status === 200)?.body;
      expect(posted.status).toBe('posted');
      expect(posted.message_id).toBeTruthy();
      const stored = await prisma().message.findMany({
        where: { roomId: s.room.id, authorKind: 'agent' },
      });
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ text: draft, userId: s.userId, authorKind: 'agent' });
      const audit = await s.get('/audit/connection-entries').expect(200);
      expect(audit.body.some((e: { kind: string }) => e.kind === 'reply_posted')).toBe(true);
      expect(JSON.stringify(audit.body)).not.toContain(draft);

      // Any retry after use is reply_used and creates nothing.
      const retry = await s.post(`/r/${replyRef}/confirm`, {
        draft,
        display_hash: prepared2.body.display_hash,
        confirm_nonce: prepared2.body.confirm_nonce,
      });
      expect([409, 410]).toContain(retry.status);
      expect(
        await prisma().message.count({ where: { roomId: s.room.id, authorKind: 'agent' } }),
      ).toBe(1);
    });

    it('US4.7/US4.8 prepare limit, held draft consumption and no repost after held', async () => {
      const s = await owner();
      await seedActiveConnection(t, s.userId);
      await s
        .post(`/rooms/${s.room.id}/privacy`, { scope: 'full_room', consent: true })
        .expect(200);
      const otherRoom = await http()
        .post('/rooms')
        .set('Authorization', `Bearer ${s.token}`)
        .send({ name: '다른 방' })
        .expect(201);
      await s
        .post(`/rooms/${otherRoom.body.id}/privacy`, { scope: 'full_room', consent: true })
        .expect(200);
      const copied = '다른 방에서 복사한 아주 긴 문장입니다 정말로';
      await prisma().message.create({
        data: {
          roomId: otherRoom.body.id,
          userId: s.userId,
          authorKind: 'human',
          kind: 'chat',
          text: copied,
        },
      });
      const { issued } = await issue(s);
      const current = await s.get('/pair/links/current').expect(200);
      const approved = await s
        .post(`/pair/links/${issued.request_id}/read-only`, {
          approve: true,
          user_code: current.body.user_code,
          include: ['messages'],
        })
        .expect(200);
      const pass = new URL(approved.body.summary_link).searchParams.get('pass') as string;
      const summary = await http().get(`/join/summary?pass=${pass}`).expect(200);
      const replyRef = summary.body.reply.reply_ref as string;

      const prep = await s.post(`/r/${replyRef}/prepare`, { draft: copied }).expect(200);
      const first = await s
        .post(`/r/${replyRef}/confirm`, {
          draft: copied,
          display_hash: prep.body.display_hash,
          confirm_nonce: prep.body.confirm_nonce,
        })
        .expect(200);
      expect(first.body.status).toBe('held');
      expect(
        await prisma().message.count({ where: { roomId: s.room.id, authorKind: 'agent' } }),
      ).toBe(0);
      const again = await s
        .post(`/r/${replyRef}/confirm`, {
          draft: copied,
          display_hash: prep.body.display_hash,
          confirm_nonce: prep.body.confirm_nonce,
        })
        .expect(409);
      expect(again.body.error).toBe('reply_used');
      expect(
        await prisma().message.count({ where: { roomId: s.room.id, authorKind: 'agent' } }),
      ).toBe(0);

      // Prepare rate limit: 5 per minute per reply reference.
      const other = await issue(s);
      const cur2 = await s.get('/pair/links/current').expect(200);
      const ok2 = await s
        .post(`/pair/links/${other.issued.request_id}/read-only`, {
          approve: true,
          user_code: cur2.body.user_code,
          include: ['messages'],
        })
        .expect(200);
      const pass2 = new URL(ok2.body.summary_link).searchParams.get('pass') as string;
      const s2 = await http().get(`/join/summary?pass=${pass2}`).expect(200);
      const ref2 = s2.body.reply.reply_ref as string;
      for (let i = 0; i < 5; i++)
        await s.post(`/r/${ref2}/prepare`, { draft: '준비 초안' }).expect(200);
      const limited = await s.post(`/r/${ref2}/prepare`, { draft: '준비 초안' }).expect(429);
      expect(limited.body).toEqual({
        error: 'reply_prepare_limited',
        message: JOIN_MESSAGES.rate_limited,
      });
    });

    it('clears codeAttempts after a wrong entry followed by read-only approval', async () => {
      const s = await owner();
      const { issued } = await issue(s);
      const current = await s.get('/pair/links/current').expect(200);
      const wrong = current.body.user_code === '0000' ? '0001' : '0000';
      await s
        .post(`/pair/links/${issued.request_id}/read-only`, {
          approve: true,
          user_code: wrong,
          include: ['plan'],
        })
        .expect(400);
      expect(
        (await prisma().connectionLink.findUniqueOrThrow({ where: { id: issued.request_id } }))
          .codeAttempts,
      ).toBe(1);
      await s
        .post(`/pair/links/${issued.request_id}/read-only`, {
          approve: true,
          user_code: current.body.user_code,
          include: ['plan'],
        })
        .expect(200);
      expect(
        (await prisma().connectionLink.findUniqueOrThrow({ where: { id: issued.request_id } }))
          .codeAttempts,
      ).toBe(0);
    });

    it('US4.2 fifth wrong number discards read-only approval with 429 and no anomaly alert', async () => {
      const s = await owner();
      const { issued } = await issue(s);
      const current = await s.get('/pair/links/current').expect(200);
      const wrong = current.body.user_code === '0000' ? '0001' : '0000';
      for (let i = 0; i < 4; i++) {
        await s
          .post(`/pair/links/${issued.request_id}/read-only`, {
            approve: true,
            user_code: wrong,
            include: ['plan'],
          })
          .expect(400);
      }
      const fifth = await s
        .post(`/pair/links/${issued.request_id}/read-only`, {
          approve: true,
          user_code: wrong,
          include: ['plan'],
        })
        .expect(429);
      expect(fifth.body.message).toBe(JOIN_MESSAGES.rate_limited);
      const row = await prisma().connectionLink.findUniqueOrThrow({
        where: { id: issued.request_id },
      });
      expect(row.status).toBe('revoked');
      expect(row.viewPassHash).toBeNull();
      const audit = await s.get('/audit/connection-entries').expect(200);
      expect(audit.body.some((e: { kind: string }) => e.kind === 'anomaly_disconnected')).toBe(
        false,
      );
    });
  },
);
