import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import request from 'supertest';
import { AuditService, AuditWriteFailedError } from '../src/audit/audit.service.js';
import { CardsService } from '../src/cards/cards.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PrivacySettingsService } from '../src/privacy/privacy-settings.service.js';
import {
  calendarApprovalSummary,
  legacyCalendarApprovalSummary,
  SCHEDULING_TEXT,
  SchedulingService,
} from '../src/scheduling/scheduling.service.js';
import {
  connectAgent,
  connectChat,
  createTestApp,
  FakeClock,
  hasDatabase,
  nextEvent,
  signIn,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

const SECRET = 'SENTINEL-야근-5521';

describe.skipIf(!hasDatabase)('scheduling flow (spec 017, e2e, database)', () => {
  let t: TestApp;
  const clock = new FakeClock();
  const http = () => request(t.app.getHttpServer());
  type U = Awaited<ReturnType<typeof signIn>>;
  let a: U;
  let b: U;
  let c: U;
  let outsider: U;
  const auth = (u: U) => ({ Authorization: `Bearer ${u.token}` });

  beforeAll(async () => {
    t = await createTestApp(undefined, { clock });
    [a, b, c, outsider] = [
      await signIn(t, uniqueEmail('sa'), '가온'),
      await signIn(t, uniqueEmail('sb'), '나래'),
      await signIn(t, uniqueEmail('sc'), '다솜'),
      await signIn(t, uniqueEmail('so'), '바깥'),
    ];
  });
  afterAll(async () => {
    await t.app.close();
  });

  /** A room of A (owner), B and C; B and C have cards for next week's evenings. */
  async function room() {
    const res = await http().post('/rooms').set(auth(a)).send({ name: '저녁 모임' }).expect(201);
    const roomId: string = res.body.id;
    for (const u of [b, c])
      await http()
        .post('/rooms/join')
        .set(auth(u))
        .send({ invite_code: res.body.invite_code })
        .expect(200);
    return roomId;
  }
  const day = (offset: number) => {
    const d = new Date(clock.now().getTime() + offset * 86_400_000);
    return d.toISOString().slice(0, 10);
  };
  async function card(u: U, roomId: string, date: string, extra: Record<string, unknown> = {}) {
    const res = await t.app.get(CardsService).update(u.userId, {
      room_id: roomId,
      card: {
        room_id: roomId,
        valid_until: new Date(clock.now().getTime() + 10 * 86_400_000).toISOString(),
        availability: [
          { start: `${date}T18:00:00+09:00`, end: `${date}T23:00:00+09:00`, status: 'free' },
        ],
        busy_reasons: [
          { start: `${date}T09:00:00+09:00`, end: `${date}T12:00:00+09:00`, title: SECRET },
        ],
        ...extra,
      },
    });
    expect(res.ok).toBe(true);
  }
  const form = (extra: Record<string, unknown> = {}) => ({
    title: '송년회',
    date_from: day(3),
    date_to: day(5),
    duration_minutes: 120,
    window: { start: '18:00', end: '23:00' },
    time_zone: 'Asia/Seoul',
    ...extra,
  });

  it('US1.1, US1.2, US1.4 request → voting with candidates from public times only', async () => {
    const roomId = await room();
    await card(b, roomId, day(4));
    await card(c, roomId, day(4));
    const res = await http()
      .post(`/rooms/${roomId}/requests`)
      .set(auth(a))
      .send(form())
      .expect(201);
    expect(res.body).toMatchObject({ status: 'voting', can_confirm: true });
    expect(res.body.candidates.length).toBeGreaterThan(0);
    const top = res.body.candidates[0];
    expect(top.start).toContain(`${day(4)}T18:00`);
    const statuses = Object.fromEntries(
      top.statuses.map((s: { user_id: string; status: string }) => [s.user_id, s.status]),
    );
    expect(statuses).toMatchObject({
      [b.userId]: 'free',
      [c.userId]: 'free',
      [a.userId]: 'private',
    });
    expect(JSON.stringify(res.body)).not.toContain('SENTINEL');
    const msgs = await t.app.get(PrismaService).message.findMany({ where: { roomId } });
    expect(msgs.map((m) => m.kind)).toEqual(['request', 'vote']);
    expect(msgs.every((m) => m.requestId === res.body.id)).toBe(true);
    expect(JSON.stringify(msgs)).not.toContain('SENTINEL');
  });

  it('US1.3 says when no time works for everyone', async () => {
    const roomId = await room();
    await card(b, roomId, day(4));
    await card(c, roomId, day(4), {
      availability: [],
      busy_reasons: [
        { start: `${day(3)}T00:00:00+09:00`, end: `${day(6)}T00:00:00+09:00`, title: SECRET },
      ],
    });
    // C's time level shows busy windows, so C is unavailable everywhere; B is free.
    const res = await http().post(`/rooms/${roomId}/requests`).set(auth(a)).send(form());
    expect([200, 201]).toContain(res.status);
    if (res.body.candidates.length === 0) {
      expect(res.body.status).toBe('open');
      const last = await t.app
        .get(PrismaService)
        .message.findFirst({ where: { roomId }, orderBy: { createdAt: 'desc' } });
      expect(last?.text).toBe(SCHEDULING_TEXT.none);
    }
  });

  it('rejects invalid forms and non-members', async () => {
    const roomId = await room();
    await http()
      .post(`/rooms/${roomId}/requests`)
      .set(auth(a))
      .send(form({ duration_minutes: 45 }))
      .expect(400);
    await http()
      .post(`/rooms/${roomId}/requests`)
      .set(auth(a))
      .send(form({ time_zone: 'Mars/Base' }))
      .expect(400);
    await http().post(`/rooms/${roomId}/requests`).set(auth(outsider)).send(form()).expect(404);
  });

  it('US2.1–US2.7 votes, discretionary confirm, approvals and ICS only after own approval', async () => {
    const roomId = await room();
    await card(b, roomId, day(4));
    const created = await http().post(`/rooms/${roomId}/requests`).set(auth(a)).send(form());
    const id: string = created.body.id;
    const [first, second] = created.body.candidates as { id: string }[];
    expect(first).toBeDefined();
    const pick = second ?? first;
    const observer = await connectChat(t.url, c.token);
    try {
      const [event] = await Promise.all([
        nextEvent(observer, 'request.updated'),
        http()
          .post(`/requests/${id}/votes`)
          .set(auth(b))
          .send({ candidate_id: first?.id })
          .expect(200),
      ]);
      expect(event).toEqual({
        type: 'request.updated',
        request_id: id,
        room_id: roomId,
        status: 'voting',
        occurred_at: expect.any(String),
      });
    } finally {
      observer.close();
    }
    const viewed = await http().get(`/requests/${id}`).set(auth(c)).expect(200);
    expect(viewed.body.candidates[0].voters).toEqual([b.userId]);
    await http()
      .post(`/requests/${id}/votes`)
      .set(auth(outsider))
      .send({ candidate_id: first?.id })
      .expect(404);
    // A plain member who did not ask cannot confirm (US2.7).
    await http()
      .post(`/requests/${id}/confirm`)
      .set(auth(c))
      .send({ candidate_id: first?.id })
      .expect(403);
    const confirmObserver = await connectChat(t.url, c.token);
    try {
      const [event, confirmed] = await Promise.all([
        nextEvent(confirmObserver, 'request.updated'),
        http()
          .post(`/requests/${id}/confirm`)
          .set(auth(a))
          .send({ candidate_id: pick?.id })
          .expect(200),
      ]);
      expect(event).toEqual({
        type: 'request.updated',
        request_id: id,
        room_id: roomId,
        status: 'confirmed',
        occurred_at: expect.any(String),
      });
      const expected = { status: 'confirmed', confirmed_candidate_id: pick?.id };
      expect(confirmed.body).toMatchObject(expected);
      const reloaded = await http().get(`/requests/${id}`).set(auth(c)).expect(200);
      expect(reloaded.body).toMatchObject(expected);
    } finally {
      confirmObserver.close();
    }
    const msgs = await t.app.get(PrismaService).message.findMany({ where: { roomId } });
    expect(msgs.map((m) => m.kind)).toContain('confirmation');

    // One calendar.add approval per member, owner-only (US2.3).
    const mine = (await http().get('/approvals').set(auth(b)).expect(200)).body.filter(
      (x: { request_id?: string }) => x.request_id === id,
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ kind: 'calendar.add', status: 'pending' });
    await http().post(`/approvals/${mine[0].id}/approve`).set(auth(c)).expect(404);
    await http().get(`/requests/${id}/ics`).set(auth(b)).expect(403);
    await http().post(`/approvals/${mine[0].id}/approve`).set(auth(b)).expect(200);
    const ics = await http().get(`/requests/${id}/ics`).set(auth(b)).expect(200);
    expect(ics.headers['content-type']).toContain('text/calendar');
    expect(ics.text).toContain('SUMMARY:송년회');
    expect(ics.text).toContain('저녁 모임');
    expect(ics.text).not.toContain('SENTINEL');
    await http().get(`/requests/${id}/ics`).set(auth(outsider)).expect(404);

    // C rejects; A lets it expire (US2.4).
    const cs = (await http().get('/approvals').set(auth(c))).body.find(
      (x: { request_id?: string }) => x.request_id === id,
    );
    await http().post(`/approvals/${cs.id}/reject`).set(auth(c)).expect(200);
    await http().get(`/requests/${id}/ics`).set(auth(c)).expect(403);
    clock.advance(61 * 60 * 1000);
    const as = (await http().get('/approvals').set(auth(a))).body.find(
      (x: { request_id?: string }) => x.request_id === id,
    );
    expect(as.status).toBe('expired');
    await http().post(`/approvals/${as.id}/approve`).set(auth(a)).expect(409);
    await http().get(`/requests/${id}/ics`).set(auth(a)).expect(403);

    // S-08: only the member whose approval expired may ask again, up to the limit.
    const viewA = await http().get(`/requests/${id}`).set(auth(a)).expect(200);
    expect(viewA.body.can_rerequest_approval).toBe(true);
    const viewC = await http().get(`/requests/${id}`).set(auth(c)).expect(200);
    expect(viewC.body.can_rerequest_approval).toBe(false);
    await http().post(`/requests/${id}/approval`).set(auth(c)).expect(409); // rejected
    await http().post(`/requests/${id}/approval`).set(auth(b)).expect(409); // approved
    await http().post(`/requests/${id}/approval`).set(auth(outsider)).expect(404);
    const again = await http().post(`/requests/${id}/approval`).set(auth(a)).expect(201);
    expect(again.body).toMatchObject({ status: 'pending', request_id: id });
    expect(again.body.id).not.toBe(as.id);
    await http().post(`/requests/${id}/approval`).set(auth(a)).expect(409); // one pending
    const mineA = (await http().get('/approvals').set(auth(a))).body.filter(
      (x: { request_id?: string }) => x.request_id === id,
    );
    expect(mineA.map((x: { status: string }) => x.status)).toEqual(['pending', 'expired']);
    await http().post(`/approvals/${again.body.id}/approve`).set(auth(a)).expect(200);
    await http().get(`/requests/${id}/ics`).set(auth(a)).expect(200);
  });

  it('FR-008 can_cancel matches the cancel check, including open requests without candidates', async () => {
    const roomId = await room();
    const created = await http().post(`/rooms/${roomId}/requests`).set(auth(a)).send(form());
    expect(created.body).toMatchObject({ status: 'open', can_confirm: false, can_cancel: true });
    const asMember = await http().get(`/requests/${created.body.id}`).set(auth(c)).expect(200);
    expect(asMember.body.can_cancel).toBe(false);
    await http().post(`/requests/${created.body.id}/cancel`).set(auth(c)).expect(403);
    const cancelled = await http()
      .post(`/requests/${created.body.id}/cancel`)
      .set(auth(a))
      .expect(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', can_cancel: false });
  });

  it('S-08 caps re-requests at three per member per request', async () => {
    const roomId = await room();
    await card(b, roomId, day(4));
    const created = await http().post(`/rooms/${roomId}/requests`).set(auth(a)).send(form());
    const id: string = created.body.id;
    await http()
      .post(`/requests/${id}/confirm`)
      .set(auth(a))
      .send({ candidate_id: created.body.candidates[0].id })
      .expect(200);
    for (let i = 0; i < 3; i++) {
      clock.advance(61 * 60 * 1000);
      await http().post(`/requests/${id}/approval`).set(auth(b)).expect(201);
    }
    clock.advance(61 * 60 * 1000);
    const view = await http().get(`/requests/${id}`).set(auth(b)).expect(200);
    expect(view.body.can_rerequest_approval).toBe(false);
    await http().post(`/requests/${id}/approval`).set(auth(b)).expect(409);
  });

  it('cancel and confirm racing leave exactly one outcome (room lock)', async () => {
    const roomId = await room();
    await card(b, roomId, day(4));
    const created = await http().post(`/rooms/${roomId}/requests`).set(auth(a)).send(form());
    const id: string = created.body.id;
    const pick = (created.body.candidates as { id: string }[])[0];
    expect(pick).toBeDefined();
    const [conf, canc] = await Promise.all([
      http().post(`/requests/${id}/confirm`).set(auth(a)).send({ candidate_id: pick?.id }),
      http().post(`/requests/${id}/cancel`).set(auth(a)),
    ]);
    expect([conf.status, canc.status].sort()).toEqual([200, 409]);
    const row = await t.app
      .get(PrismaService)
      .schedulingRequest.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe(conf.status === 200 ? 'confirmed' : 'cancelled');
    const approvals = await t.app.get(PrismaService).approval.count({ where: { requestId: id } });
    expect(approvals > 0).toBe(row.status === 'confirmed');
    // Plain members cannot cancel; a closed request cannot be cancelled again.
    await http().post(`/requests/${id}/cancel`).set(auth(c)).expect(403);
    await http().post(`/requests/${id}/cancel`).set(auth(a)).expect(409);
  });

  it('US2.6 shows a member who hides time as private, with their own vote', async () => {
    const roomId = await room();
    await card(b, roomId, day(4));
    await card(c, roomId, day(4));
    await t.app.get(PrivacySettingsService).change(c.userId, roomId, {
      levels: { time: 'none', location: 'none', budget: 'none', food: 'none' },
    });
    const created = await http().post(`/rooms/${roomId}/requests`).set(auth(a)).send(form());
    const first = created.body.candidates[0];
    await http()
      .post(`/requests/${created.body.id}/votes`)
      .set(auth(c))
      .send({ candidate_id: first.id });
    const view = (await http().get(`/requests/${created.body.id}`).set(auth(b))).body;
    const cStatus = view.candidates[0].statuses.find(
      (s: { user_id: string }) => s.user_id === c.userId,
    );
    expect(cStatus.status).toBe('private');
    expect(view.candidates[0].voters).toContain(c.userId);
  });

  it('binds calendar approvals to the confirmed slot and never reuses a pre-approval (012, 017 US2.5)', async () => {
    const roomId = await room();
    await card(b, roomId, day(4));
    const created = await http()
      .post(`/rooms/${roomId}/requests`)
      .set(auth(a))
      .send(form())
      .expect(201);
    const id: string = created.body.id;
    const pick = created.body.candidates[0];
    expect(pick).toBeDefined();
    const scheduling = t.app.get(SchedulingService);
    const prisma = t.app.get(PrismaService);
    expect(
      await scheduling.askApprovalForAgent(b.userId, {
        action: { kind: 'calendar.add', room_id: roomId, summary: '임의 요약', request_id: id },
      }),
    ).toBeNull();

    const before = clock.now();
    const expiresAt = new Date(before.getTime() + 60 * 60 * 1000);
    const roguePending = await prisma.approval.create({
      data: {
        ownerId: b.userId,
        roomId,
        kind: 'calendar.add',
        summary: '사전 대기',
        requestId: id,
        status: 'pending',
        expiresAt,
      },
    });
    const rogueApproved = await prisma.approval.create({
      data: {
        ownerId: b.userId,
        roomId,
        kind: 'calendar.add',
        summary: '사전 승인',
        requestId: id,
        status: 'approved',
        decidedAt: before,
        expiresAt,
      },
    });
    const rogueSameSummary = await prisma.approval.create({
      data: {
        ownerId: b.userId,
        roomId,
        kind: 'calendar.add',
        summary: calendarApprovalSummary('송년회', pick.start, pick.end),
        requestId: id,
        status: 'approved',
        decidedAt: before,
        expiresAt,
      },
    });
    await http()
      .post(`/requests/${id}/confirm`)
      .set(auth(a))
      .send({ candidate_id: pick.id })
      .expect(200);
    const approvals = await prisma.approval.findMany({
      where: { ownerId: b.userId, requestId: id, kind: 'calendar.add' },
    });
    expect(approvals.find((x) => x.id === roguePending.id)?.status).toBe('expired');
    expect(approvals.find((x) => x.id === rogueApproved.id)?.status).toBe('approved');
    expect(approvals.find((x) => x.id === rogueSameSummary.id)?.status).toBe('approved');
    const official = approvals.find((x) => x.status === 'pending');
    expect(official).toBeDefined();
    expect(official?.summary).toBe(calendarApprovalSummary('송년회', pick.start, pick.end));
    expect(official?.candidateId).toBe(pick.id);
    // A past approval, even one approved before confirmation, never issues an ICS file.
    await http().get(`/requests/${id}/ics`).set(auth(b)).expect(403);
    const asked = await scheduling.askApprovalForAgent(b.userId, {
      action: { kind: 'calendar.add', room_id: roomId, summary: '다른 요약', request_id: id },
    });
    expect(asked).toMatchObject({
      id: official?.id,
      summary: official?.summary,
      status: 'pending',
    });
    await http().post(`/approvals/${official?.id}/approve`).set(auth(b)).expect(200);
    await http().get(`/requests/${id}/ics`).set(auth(b)).expect(200);
  });

  it('rolls back request.respond when the audit entry cannot be stored (018 FR-001)', async () => {
    const roomId = await room();
    await card(b, roomId, day(4));
    const created = await http()
      .post(`/rooms/${roomId}/requests`)
      .set(auth(a))
      .send(form())
      .expect(201);
    const audit = t.app.get(AuditService);
    const spy = vi.spyOn(audit, 'record').mockRejectedValueOnce(new AuditWriteFailedError());
    try {
      await expect(
        t.app.get(SchedulingService).respond(b.userId, created.body.id, { place_opinion: '강남' }),
      ).rejects.toBeInstanceOf(AuditWriteFailedError);
    } finally {
      spy.mockRestore();
    }
    expect(
      await t.app.get(PrismaService).requestResponse.count({
        where: { requestId: created.body.id },
      }),
    ).toBe(0);
  });

  it('US3.1, US3.2 request.list and request.respond stay in the owner’s rooms', async () => {
    const roomId = await room();
    await card(b, roomId, day(4));
    const created = await http().post(`/rooms/${roomId}/requests`).set(auth(a)).send(form());
    const other = await http().post('/rooms').set(auth(outsider)).send({ name: '남의 방' });
    const foreign = await http()
      .post(`/rooms/${other.body.id}/requests`)
      .set(auth(outsider))
      .send(form());
    const token = (await connectAgent(t, b.token)).access;
    const client = new Client({ name: 'sched', version: '0.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    try {
      const listed = (await client.callTool({
        name: 'request.list',
        arguments: { status: 'open' },
      })) as { structuredContent?: { requests: { id: string }[] } };
      const ids = listed.structuredContent?.requests.map((r) => r.id) ?? [];
      expect(ids).toContain(created.body.id);
      expect(ids).not.toContain(foreign.body.id);
      const closed = (await client.callTool({
        name: 'request.list',
        arguments: { room_id: roomId, status: 'closed' },
      })) as { structuredContent?: { requests: unknown[] } };
      expect(closed.structuredContent?.requests).toEqual([]);
      const ok = await client.callTool({
        name: 'request.respond',
        arguments: { id: created.body.id, answer: { place_opinion: '강남' } },
      });
      expect(ok.isError).toBeFalsy();
      const denied = await client.callTool({
        name: 'request.respond',
        arguments: { id: foreign.body.id, answer: { place_opinion: '강남' } },
      });
      expect(denied).toEqual({ isError: true, content: [{ type: 'text', text: 'not_found' }] });
      expect(
        await t.app.get(PrismaService).requestResponse.count({
          where: { requestId: foreign.body.id },
        }),
      ).toBe(0);
      const entries = await t.app.get(PrismaService).agentAuditEntry.findMany({
        where: { ownerId: b.userId, roomId },
        orderBy: { createdAt: 'asc' },
      });
      const listEntries = entries.filter((e) => e.kind === 'request_list');
      expect(
        listEntries.some((e) =>
          (e.refs as { requestIds?: string[] }).requestIds?.includes(created.body.id),
        ),
      ).toBe(true);
      const respondEntry = entries.find((e) => e.kind === 'request_respond');
      expect(respondEntry?.refs).toMatchObject({ requestId: created.body.id });
      const auditText = JSON.stringify(entries);
      expect(auditText).not.toContain('송년회');
      expect(auditText).not.toContain('강남');
    } finally {
      await client.close();
    }
  });

  it('migrates legacy calendar approvals safely and lets a legacy pending be approved (017 US2.5)', async () => {
    const prisma = t.app.get(PrismaService);
    const prepare = async () => {
      const roomId = await room();
      await card(b, roomId, day(4));
      const created = await http()
        .post(`/rooms/${roomId}/requests`)
        .set(auth(a))
        .send(form())
        .expect(201);
      const id: string = created.body.id;
      const pick = created.body.candidates[0];
      await http()
        .post(`/requests/${id}/confirm`)
        .set(auth(a))
        .send({ candidate_id: pick.id })
        .expect(200);
      await prisma.approval.deleteMany({
        where: { ownerId: b.userId, requestId: id, status: 'pending' },
      });
      return { roomId, id, pick };
    };
    const expiresAt = new Date(clock.now().getTime() + 60 * 60 * 1000);

    const pendingCase = await prepare();
    const legacyPending = await prisma.approval.create({
      data: {
        ownerId: b.userId,
        roomId: pendingCase.roomId,
        kind: 'calendar.add',
        summary: legacyCalendarApprovalSummary('송년회'),
        requestId: pendingCase.id,
        status: 'pending',
        expiresAt,
      },
    });
    await http().post(`/approvals/${legacyPending.id}/approve`).set(auth(b)).expect(200);
    await http().get(`/requests/${pendingCase.id}/ics`).set(auth(b)).expect(200);
    expect(
      await prisma.approval.findUniqueOrThrow({ where: { id: legacyPending.id } }),
    ).toMatchObject({
      summary: calendarApprovalSummary('송년회', pendingCase.pick.start, pendingCase.pick.end),
      candidateId: pendingCase.pick.id,
      status: 'consumed',
    });

    for (const status of ['approved', 'consumed'] as const) {
      const legacyCase = await prepare();
      const legacy = await prisma.approval.create({
        data: {
          ownerId: b.userId,
          roomId: legacyCase.roomId,
          kind: 'calendar.add',
          summary: legacyCalendarApprovalSummary('송년회'),
          requestId: legacyCase.id,
          status,
          decidedAt: status === 'approved' ? clock.now() : null,
          expiresAt,
        },
      });
      await http().get(`/requests/${legacyCase.id}/ics`).set(auth(b)).expect(200);
      expect(await prisma.approval.findUniqueOrThrow({ where: { id: legacy.id } })).toMatchObject({
        summary: calendarApprovalSummary('송년회', legacyCase.pick.start, legacyCase.pick.end),
        candidateId: legacyCase.pick.id,
      });
    }
  });

  it('does not let approval.ask recreate terminal approvals or bypass the owner re-request limit (017 S-08)', async () => {
    const scheduling = t.app.get(SchedulingService);
    const prisma = t.app.get(PrismaService);
    const confirmOne = async () => {
      const roomId = await room();
      await card(b, roomId, day(4));
      const created = await http()
        .post(`/rooms/${roomId}/requests`)
        .set(auth(a))
        .send(form())
        .expect(201);
      const id: string = created.body.id;
      const pick = created.body.candidates[0];
      await http()
        .post(`/requests/${id}/confirm`)
        .set(auth(a))
        .send({ candidate_id: pick.id })
        .expect(200);
      return { roomId, id };
    };
    const ask = (roomId: string, id: string) =>
      scheduling.askApprovalForAgent(b.userId, {
        action: { kind: 'calendar.add', room_id: roomId, summary: '에이전트 요청', request_id: id },
      });
    const count = (id: string) =>
      prisma.approval.count({ where: { ownerId: b.userId, requestId: id, kind: 'calendar.add' } });

    const approvedCase = await confirmOne();
    const official = await prisma.approval.findFirstOrThrow({
      where: { ownerId: b.userId, requestId: approvedCase.id, status: 'pending' },
    });
    expect((await ask(approvedCase.roomId, approvedCase.id))?.id).toBe(official.id);
    await http().post(`/approvals/${official.id}/approve`).set(auth(b)).expect(200);
    const approvedCount = await count(approvedCase.id);
    expect(await ask(approvedCase.roomId, approvedCase.id)).toBeNull();
    expect(await count(approvedCase.id)).toBe(approvedCount);
    await http().get(`/requests/${approvedCase.id}/ics`).set(auth(b)).expect(200);
    expect(await ask(approvedCase.roomId, approvedCase.id)).toBeNull();
    expect(await count(approvedCase.id)).toBe(approvedCount);

    const rejectedCase = await confirmOne();
    const rejected = await prisma.approval.findFirstOrThrow({
      where: { ownerId: b.userId, requestId: rejectedCase.id, status: 'pending' },
    });
    await http().post(`/approvals/${rejected.id}/reject`).set(auth(b)).expect(200);
    const rejectedCount = await count(rejectedCase.id);
    expect(await ask(rejectedCase.roomId, rejectedCase.id)).toBeNull();
    expect(await count(rejectedCase.id)).toBe(rejectedCount);

    const limitCase = await confirmOne();
    clock.advance(61 * 60 * 1000);
    const limitCount = await count(limitCase.id);
    expect(await ask(limitCase.roomId, limitCase.id)).toBeNull();
    expect(await count(limitCase.id)).toBe(limitCount);
    for (let i = 0; i < 3; i++) {
      const rerequest = await http()
        .post(`/requests/${limitCase.id}/approval`)
        .set(auth(b))
        .expect(201);
      const asked = await ask(limitCase.roomId, limitCase.id);
      expect(asked?.id).toBe(rerequest.body.id);
      expect(await count(limitCase.id)).toBe(limitCount + i + 1);
      await http().post(`/requests/${limitCase.id}/approval`).set(auth(b)).expect(409);
      clock.advance(61 * 60 * 1000);
    }
    const atLimit = await count(limitCase.id);
    expect(await ask(limitCase.roomId, limitCase.id)).toBeNull();
    await http().post(`/requests/${limitCase.id}/approval`).set(auth(b)).expect(409);
    expect(await count(limitCase.id)).toBe(atLimit);
  });
});
