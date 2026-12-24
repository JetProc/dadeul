import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { AuditService, AuditWriteFailedError } from '../src/audit/audit.service.js';
import { CardsService } from '../src/cards/cards.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PrivacySettingsService } from '../src/privacy/privacy-settings.service.js';
import {
  calendarApprovalSummary,
  SCHEDULING_TEXT,
  SchedulingService,
} from '../src/scheduling/scheduling.service.js';
import {
  bindRoomsForUser,
  connectAgent,
  connectAgentWithAccess,
  connectChat,
  createTestApp,
  FakeClock,
  hasDatabase,
  nextEvent,
  type signIn,
  signInConnected,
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
      await signInConnected(t, uniqueEmail('sa'), '가온'),
      await signInConnected(t, uniqueEmail('sb'), '나래'),
      await signInConnected(t, uniqueEmail('sc'), '다솜'),
      await signInConnected(t, uniqueEmail('so'), '바깥'),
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
    for (const u of [a, b, c]) await bindRoomsForUser(t, u.userId, [roomId]);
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
    expect(approvals.find((x) => x.id === rogueApproved.id)?.status).toBe('expired');
    expect(approvals.find((x) => x.id === rogueSameSummary.id)?.status).toBe('expired');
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

  it('request.list returns nothing when its audit entry cannot be stored (018 FR-001)', async () => {
    const roomId = await room();
    await http().post(`/rooms/${roomId}/requests`).set(auth(a)).send(form()).expect(201);
    const token = (await connectAgentWithAccess(t, b.token)).access;
    const client = new Client({ name: 'sched', version: '0.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    const audit = t.app.get(AuditService);
    const record = audit.record.bind(audit);
    const spy = vi.spyOn(audit, 'record').mockImplementation((entry, tx) => {
      if (entry.kind === 'request_list') return Promise.reject(new AuditWriteFailedError());
      return record(entry, tx);
    });
    try {
      const listed = await client.callTool({
        name: 'request.list',
        arguments: { room_id: roomId },
      });
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'request_list' }),
        expect.anything(),
      );
      expect(listed).toEqual({ isError: true, content: [{ type: 'text', text: 'unavailable' }] });
    } finally {
      spy.mockRestore();
      await client.close();
    }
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
    const token = (await connectAgentWithAccess(t, b.token)).access;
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

  it('045 rejects an unbound legacy approval and preserves the official re-request path', async () => {
    const prisma = t.app.get(PrismaService);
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
    const legacy = await prisma.approval.create({
      data: {
        ownerId: b.userId,
        roomId,
        kind: 'calendar.add',
        requestId: id,
        summary: '송년회 캘린더에 추가',
        status: 'approved',
        decidedAt: clock.now(),
        expiresAt: new Date(clock.now().getTime() + 60 * 60 * 1000),
      },
    });
    await http().get(`/requests/${id}/ics`).set(auth(b)).expect(403);
    expect(await prisma.approval.findUniqueOrThrow({ where: { id: legacy.id } })).toMatchObject({
      candidateId: null,
      status: 'expired',
      supersededAt: expect.any(Date),
    });
    const official = await prisma.approval.findFirstOrThrow({
      where: { ownerId: b.userId, requestId: id, candidateId: pick.id, status: 'pending' },
    });
    await http().post(`/approvals/${official.id}/approve`).set(auth(b)).expect(200);
    await http().get(`/requests/${id}/ics`).set(auth(b)).expect(200);
  });

  it.each(['pending', 'approved'] as const)(
    '045 requires fresh confirmation after changing %s content, even on A → B → A',
    async (status) => {
      const roomId = await room();
      const scheduling = t.app.get(SchedulingService);
      const prisma = t.app.get(PrismaService);
      const ask = (summary: string) =>
        scheduling.askApprovalForAgent(a.userId, {
          action: { kind: 'reservation', room_id: roomId, summary },
        });
      const first = await ask('합성 A');
      if (!first) throw new Error('Expected approval request');
      if (status === 'approved') await scheduling.decide(a.userId, first.id, true);
      const second = await ask('합성 B');
      const third = await ask('합성 A');
      expect(new Set([first.id, second?.id, third?.id]).size).toBe(3);
      expect(third?.status).toBe('pending');
      await expect(scheduling.decide(a.userId, first.id, true)).rejects.toThrow('not_pending');
      expect(
        await prisma.approval.findMany({
          where: { ownerId: a.userId, roomId, status: { in: ['pending', 'approved'] } },
          select: { id: true },
        }),
      ).toEqual([{ id: third?.id }]);
      expect(await prisma.approval.findUnique({ where: { id: first.id } })).toMatchObject({
        summary: '합성 A',
        status: 'expired',
        supersededAt: expect.any(Date),
      });
    },
  );

  it.each(['rejected', 'expired'] as const)(
    '045 never reuses an older pre-migration approval after the newer request was %s',
    async (terminalStatus) => {
      const roomId = await room();
      const prisma = t.app.get(PrismaService);
      const scheduling = t.app.get(SchedulingService);
      const scope = { ownerId: a.userId, roomId, kind: 'reservation' };
      const now = clock.now().getTime();
      const oldA = await prisma.approval.create({
        data: {
          requestOrder: null,
          ...scope,
          summary: '이관 전 합성 A',
          status: 'approved',
          createdAt: new Date(now - 2_000),
          decidedAt: new Date(now - 1_500),
          expiresAt: new Date(now + 30 * 60_000),
        },
      });
      const newB = await prisma.approval.create({
        data: {
          requestOrder: null,
          ...scope,
          summary: '이관 전 합성 B',
          createdAt: new Date(now - 1_000),
          expiresAt: new Date(now + (terminalStatus === 'rejected' ? 60_000 : -1)),
        },
      });
      if (terminalStatus === 'rejected') {
        await http().post(`/approvals/${newB.id}/reject`).set(auth(a)).expect(200);
      } else {
        await http().get('/approvals').set(auth(a)).expect(200);
      }

      const input = {
        action: { kind: 'reservation' as const, room_id: roomId, summary: oldA.summary },
      };
      const updated = await scheduling.askApprovalForAgent(a.userId, input);
      expect(updated).toMatchObject({
        id: expect.any(String),
        status: 'pending',
        summary: oldA.summary,
      });
      expect(updated?.id).not.toBe(oldA.id);
      expect((await scheduling.askApprovalForAgent(a.userId, input))?.id).toBe(updated?.id);
      expect(await prisma.approval.findUniqueOrThrow({ where: { id: oldA.id } })).toMatchObject({
        status: 'expired',
        summary: oldA.summary,
        decidedAt: oldA.decidedAt,
        supersededAt: expect.any(Date),
      });
      expect(await prisma.approval.findUniqueOrThrow({ where: { id: newB.id } })).toMatchObject({
        status: terminalStatus,
        summary: newB.summary,
      });
    },
  );

  it('045 refuses an older pending decision behind a rejected legacy request', async () => {
    const roomId = await room();
    const prisma = t.app.get(PrismaService);
    const now = clock.now().getTime();
    const scope = {
      ownerId: a.userId,
      roomId,
      kind: 'reservation',
      expiresAt: new Date(now + 60_000),
    };
    const oldA = await prisma.approval.create({
      data: {
        requestOrder: null,
        ...scope,
        summary: '이관 전 합성 A',
        createdAt: new Date(now - 2_000),
      },
    });
    const newB = await prisma.approval.create({
      data: {
        requestOrder: null,
        ...scope,
        summary: '이관 전 합성 B',
        createdAt: new Date(now - 1_000),
      },
    });
    await http().post(`/approvals/${newB.id}/reject`).set(auth(a)).expect(200);
    await http().post(`/approvals/${oldA.id}/approve`).set(auth(a)).expect(409);
    expect(await prisma.approval.findUniqueOrThrow({ where: { id: oldA.id } })).toMatchObject({
      status: 'expired',
      supersededAt: expect.any(Date),
    });
  });

  it.each(['approved', 'consumed'] as const)(
    '045 never issues ICS from a legacy %s row behind a rejected official request',
    async (status) => {
      const roomId = await room();
      const prisma = t.app.get(PrismaService);
      await card(b, roomId, day(4));
      const created = await http()
        .post(`/rooms/${roomId}/requests`)
        .set(auth(a))
        .send(form())
        .expect(201);
      const requestId: string = created.body.id;
      const pick = created.body.candidates[0];
      await http()
        .post(`/requests/${requestId}/confirm`)
        .set(auth(a))
        .send({ candidate_id: pick.id })
        .expect(200);
      const scope = {
        ownerId: b.userId,
        roomId,
        requestId,
        kind: 'calendar.add',
        candidateId: pick.id,
      };
      const oldA = await prisma.approval.findFirstOrThrow({ where: scope });
      const now = clock.now();
      await prisma.approval.update({
        where: { id: oldA.id },
        data: { status, decidedAt: now, requestOrder: null },
      });
      await prisma.schedulingRequest.update({
        where: { id: requestId },
        data: { title: '다른 합성 제목' },
      });
      const newB = await prisma.approval.create({
        data: {
          requestOrder: null,
          ...scope,
          summary: calendarApprovalSummary('다른 합성 제목', pick.start, pick.end),
          createdAt: new Date(oldA.createdAt.getTime() + 1),
          expiresAt: new Date(now.getTime() + 60_000),
        },
      });
      await http().post(`/approvals/${newB.id}/reject`).set(auth(b)).expect(200);
      await prisma.schedulingRequest.update({
        where: { id: requestId },
        data: { title: '송년회' },
      });
      await http().get(`/requests/${requestId}/ics`).set(auth(b)).expect(403);
      expect(await prisma.approval.findUniqueOrThrow({ where: { id: oldA.id } })).toMatchObject({
        status,
        summary: oldA.summary,
        decidedAt: now,
      });
      expect(await prisma.approval.findUniqueOrThrow({ where: { id: newB.id } })).toMatchObject({
        status: 'rejected',
        summary: newB.summary,
      });
    },
  );

  it.each([
    ['z', 'a'],
    ['a', 'z'],
  ])(
    '045 does not infer the order of same-millisecond legacy approvals from IDs %s → %s',
    async (firstPrefix, secondPrefix) => {
      const roomId = await room();
      const prisma = t.app.get(PrismaService);
      const scheduling = t.app.get(SchedulingService);
      const now = clock.now();
      const scope = { ownerId: a.userId, roomId, kind: 'reservation', createdAt: now };
      const oldA = await prisma.approval.create({
        data: {
          requestOrder: null,
          ...scope,
          id: `${firstPrefix}-${roomId}`,
          summary: '동시각 A',
          status: 'approved',
          decidedAt: now,
          expiresAt: new Date(now.getTime() + 60_000),
        },
      });
      const newerB = await prisma.approval.create({
        data: {
          requestOrder: null,
          ...scope,
          id: `${secondPrefix}-${roomId}`,
          summary: '동시각 B',
          expiresAt: now,
        },
      });
      await http().get('/approvals').set(auth(a)).expect(200);
      expect(await prisma.approval.findUniqueOrThrow({ where: { id: newerB.id } })).toMatchObject({
        status: 'expired',
      });
      const updated = await scheduling.askApprovalForAgent(a.userId, {
        action: { kind: 'reservation', room_id: roomId, summary: oldA.summary },
      });
      expect(updated).toMatchObject({ status: 'pending' });
      expect(updated?.id).not.toBe(oldA.id);
      expect(await prisma.approval.findUniqueOrThrow({ where: { id: oldA.id } })).toMatchObject({
        summary: '동시각 A',
        decidedAt: now,
        supersededAt: expect.any(Date),
      });
    },
  );

  it.each([
    ['z', 'a'],
    ['a', 'z'],
  ])(
    '045 refuses an official same-millisecond legacy ICS with IDs %s → %s',
    async (firstPrefix, secondPrefix) => {
      const roomId = await room();
      const prisma = t.app.get(PrismaService);
      await card(b, roomId, day(4));
      const { body: request } = await http()
        .post(`/rooms/${roomId}/requests`)
        .set(auth(a))
        .send(form())
        .expect(201);
      const pick = request.candidates[0];
      await http()
        .post(`/requests/${request.id}/confirm`)
        .set(auth(a))
        .send({ candidate_id: pick.id })
        .expect(200);
      const scope = {
        ownerId: b.userId,
        roomId,
        requestId: request.id,
        kind: 'calendar.add',
        candidateId: pick.id,
      };
      await prisma.approval.deleteMany({ where: scope });
      const now = clock.now();
      const oldA = await prisma.approval.create({
        data: {
          requestOrder: null,
          ...scope,
          id: `${firstPrefix}-${roomId}`,
          summary: calendarApprovalSummary('송년회', pick.start, pick.end),
          status: 'approved',
          decidedAt: now,
          createdAt: now,
          expiresAt: new Date(now.getTime() + 60_000),
        },
      });
      await prisma.schedulingRequest.update({
        where: { id: request.id },
        data: { title: '동시각 B' },
      });
      const newerB = await prisma.approval.create({
        data: {
          requestOrder: null,
          ...scope,
          id: `${secondPrefix}-${roomId}`,
          summary: calendarApprovalSummary('동시각 B', pick.start, pick.end),
          createdAt: now,
          expiresAt: now,
        },
      });
      await http().get('/approvals').set(auth(b)).expect(200);
      expect(await prisma.approval.findUniqueOrThrow({ where: { id: newerB.id } })).toMatchObject({
        status: 'expired',
      });
      await prisma.schedulingRequest.update({
        where: { id: request.id },
        data: { title: '송년회' },
      });
      await http().get(`/requests/${request.id}/ics`).set(auth(b)).expect(403);
      expect(await prisma.approval.findUniqueOrThrow({ where: { id: oldA.id } })).toMatchObject({
        status: 'expired',
        supersededAt: expect.any(Date),
      });
      const fresh = await http().post(`/requests/${request.id}/approval`).set(auth(b)).expect(201);
      expect(fresh.body).toMatchObject({ summary: oldA.summary, status: 'pending' });
      expect(fresh.body.id).not.toBe(oldA.id);
    },
  );

  it('045 orders new requests independently of timestamps and their ID sort order', async () => {
    const roomId = await room();
    const prisma = t.app.get(PrismaService);
    const scheduling = t.app.get(SchedulingService);
    const now = clock.now();
    const fakeNow = vi.spyOn(clock, 'now').mockReturnValue(now);
    const ask = (summary: string) =>
      scheduling.askApprovalForAgent(a.userId, {
        action: { kind: 'reservation', room_id: roomId, summary },
      });
    try {
      const first = await ask('새 승인 A');
      if (!first) throw new Error('Expected first request');
      const oldA = await prisma.approval.update({
        where: { id: first.id },
        data: { id: `z-${roomId}` },
      });
      const second = await ask('새 승인 B');
      if (!second) throw new Error('Expected second request');
      const newB = await prisma.approval.update({
        where: { id: second.id },
        data: { id: `a-${roomId}` },
      });
      expect(newB.createdAt).toEqual(oldA.createdAt);
      if (oldA.requestOrder === null || newB.requestOrder === null)
        throw new Error('Expected explicit request order');
      expect(newB.requestOrder > oldA.requestOrder).toBe(true);
      expect(await ask('새 승인 B')).toMatchObject({ id: newB.id, expires_at: second.expires_at });
      const third = await ask('새 승인 A');
      expect(third?.id).not.toBe(oldA.id);
      expect(third?.status).toBe('pending');
    } finally {
      fakeNow.mockRestore();
    }
  });

  it('045 refuses an owner decision on either side of an ambiguous legacy timestamp', async () => {
    const roomId = await room();
    const prisma = t.app.get(PrismaService);
    const now = clock.now();
    const scope = {
      ownerId: a.userId,
      roomId,
      kind: 'reservation',
      createdAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
      requestOrder: null,
    };
    const [first, second] = await Promise.all([
      prisma.approval.create({ data: { ...scope, summary: '동시각 A' } }),
      prisma.approval.create({ data: { ...scope, summary: '동시각 B' } }),
    ]);
    await http().post(`/approvals/${first.id}/approve`).set(auth(a)).expect(409);
    await http().post(`/approvals/${second.id}/approve`).set(auth(a)).expect(409);
    expect(
      await prisma.approval.count({
        where: { roomId, ownerId: a.userId, status: 'expired', supersededAt: { not: null } },
      }),
    ).toBe(2);
  });

  it('045 serializes simultaneous summaries and keeps only the current approval when approval races a change', async () => {
    const roomId = await room();
    const scheduling = t.app.get(SchedulingService);
    const prisma = t.app.get(PrismaService);
    const ask = (summary: string) =>
      scheduling.askApprovalForAgent(a.userId, {
        action: { kind: 'reservation', room_id: roomId, summary },
      });
    const retries = await Promise.all([ask('합성 A'), ask('합성 A'), ask('합성 A')]);
    const [first] = retries;
    if (!first) throw new Error('Expected approval request');
    expect(retries.map((row) => [row?.id, row?.expires_at])).toEqual(
      Array.from({ length: 3 }, () => [first.id, first.expires_at]),
    );
    const decision = Promise.allSettled([
      scheduling.decide(a.userId, first.id, true),
      ask('합성 B'),
      ask('합성 C'),
    ]);
    const [, second, third] = await decision;
    expect(second.status).toBe('fulfilled');
    expect(third.status).toBe('fulfilled');
    expect(
      await prisma.approval.count({
        where: { roomId, ownerId: a.userId, status: { in: ['pending', 'approved'] } },
      }),
    ).toBe(1);
    expect(await prisma.approval.findUnique({ where: { id: first.id } })).toMatchObject({
      summary: '합성 A',
      status: 'expired',
      supersededAt: expect.any(Date),
    });
  });

  it('045 preserves approval scope across owners, rooms, kinds and request IDs', async () => {
    const roomId = await room();
    const anotherRoom = await room();
    const scheduling = t.app.get(SchedulingService);
    // The two owners are current members in both rooms; request IDs still bind to their own room.
    const requestA = await http()
      .post(`/rooms/${roomId}/requests`)
      .set(auth(a))
      .send(form())
      .expect(201);
    const requestB = await http()
      .post(`/rooms/${roomId}/requests`)
      .set(auth(a))
      .send(form())
      .expect(201);
    const ask = (
      ownerId: string,
      room: string,
      kind: 'reservation' | 'payment',
      request_id: string | undefined,
      summary = '합성 A',
    ) =>
      scheduling.askApprovalForAgent(ownerId, {
        action: { kind, room_id: room, request_id, summary },
      });
    const initial = await ask(a.userId, roomId, 'reservation', requestA.body.id);
    const others = await Promise.all([
      ask(b.userId, roomId, 'reservation', requestA.body.id),
      ask(a.userId, anotherRoom, 'reservation', undefined),
      ask(a.userId, roomId, 'payment', requestA.body.id),
      ask(a.userId, roomId, 'reservation', requestB.body.id),
    ]);
    expect(await ask(outsider.userId, roomId, 'reservation', requestA.body.id)).toBeNull();
    expect(await ask(a.userId, anotherRoom, 'reservation', requestA.body.id)).toBeNull();
    const changed = await ask(a.userId, roomId, 'reservation', requestA.body.id, '합성 B');
    expect(changed?.id).not.toBe(initial?.id);
    expect(
      await t.app.get(PrismaService).approval.count({
        where: { id: { in: others.flatMap((row) => (row ? [row.id] : [])) }, status: 'pending' },
      }),
    ).toBe(4);
    if (!changed) throw new Error('Expected approval request');
    await expect(scheduling.decide(b.userId, changed.id, true)).rejects.toThrow();
  });

  async function waitForApprovalRoomLock(prisma: PrismaService, count: number) {
    await vi.waitFor(
      async () => {
        const [waiting] = await prisma.$queryRaw<{ count: number }[]>`
        SELECT count(*)::integer AS count FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query LIKE 'SELECT id FROM rooms WHERE id = % FOR UPDATE'
      `;
        expect(waiting?.count).toBeGreaterThanOrEqual(count);
      },
      { timeout: 2_000 },
    );
  }

  it('045 expires a decision or retry waiting behind the room lock', async () => {
    const roomId = await room();
    const prisma = t.app.get(PrismaService);
    const scheduling = t.app.get(SchedulingService);
    const ask = () =>
      scheduling.askApprovalForAgent(a.userId, {
        action: { kind: 'reservation', room_id: roomId, summary: '합성 A' },
      });
    const first = await ask();
    if (!first) throw new Error('Expected approval request');
    clock.advance(Date.parse(first.expires_at) - clock.now().getTime() - 5_000);
    expect((await ask())?.expires_at).toBe(first.expires_at);

    let unlock = () => {};
    let locked = () => {};
    const waitForLock = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const releaseLock = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    const blocker = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} FOR UPDATE`;
      locked();
      await releaseLock;
    });
    await waitForLock;
    const actions = Promise.allSettled([scheduling.decide(a.userId, first.id, true), ask()]);
    try {
      await waitForApprovalRoomLock(prisma, 2);
      clock.advance(Date.parse(first.expires_at) - clock.now().getTime());
    } finally {
      unlock();
      await blocker;
    }
    const [decision, retry] = await actions;
    expect(decision.status).toBe('rejected');
    expect(retry).toMatchObject({
      status: 'fulfilled',
      value: { id: expect.any(String), status: 'pending' },
    });
    if (retry.status !== 'fulfilled') throw retry.reason;
    expect(retry.value?.id).not.toBe(first.id);
  });

  it('045 serializes the official calendar content change ahead of a waiting ICS consumer', async () => {
    const roomId = await room();
    const prisma = t.app.get(PrismaService);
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
    const approval = await prisma.approval.findFirstOrThrow({
      where: { ownerId: b.userId, requestId: id, status: 'pending' },
    });
    await http().post(`/approvals/${approval.id}/approve`).set(auth(b)).expect(200);

    let unlock = () => {};
    let locked = () => {};
    const waitForLock = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const releaseLock = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    const change = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} FOR UPDATE`;
      await tx.schedulingRequest.update({ where: { id }, data: { title: '바뀐 합성 제목' } });
      locked();
      await releaseLock;
    });
    await waitForLock;
    const download = Promise.resolve(http().get(`/requests/${id}/ics`).set(auth(b)));
    try {
      await waitForApprovalRoomLock(prisma, 1);
    } finally {
      unlock();
      await change;
    }
    expect((await download).status).toBe(403);
    expect(await prisma.approval.findUniqueOrThrow({ where: { id: approval.id } })).toMatchObject({
      status: 'expired',
      supersededAt: expect.any(Date),
    });
    const again = await http().post(`/requests/${id}/approval`).set(auth(b)).expect(201);
    expect(again.body).toMatchObject({
      status: 'pending',
      summary: expect.stringContaining('바뀐 합성 제목'),
    });
    expect(again.body.id).not.toBe(approval.id);
  });

  /** Holds the room lock so queued operations run in a known order once it is released. */
  async function holdRoomLock(prisma: PrismaService, roomId: string) {
    let unlock = () => {};
    let locked = () => {};
    const acquired = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const released = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} FOR UPDATE`;
      locked();
      await released;
    });
    await acquired;
    return async () => {
      unlock();
      await holder;
    };
  }

  it.each(['approval', 'change'] as const)(
    '045 US1.2, US1.3 never revives A when the %s commits first and A returns',
    async (firstJob) => {
      const roomId = await room();
      const prisma = t.app.get(PrismaService);
      const scheduling = t.app.get(SchedulingService);
      const ask = (summary: string) =>
        scheduling.askApprovalForAgent(a.userId, {
          action: { kind: 'reservation', room_id: roomId, summary },
        });
      const first = await ask('합성 A');
      if (!first) throw new Error('Expected approval request');
      const approve = () => scheduling.decide(a.userId, first.id, true);
      const change = () => ask('합성 B');
      const jobs: (() => Promise<unknown>)[] =
        firstJob === 'approval' ? [approve, change] : [change, approve];

      const release = await holdRoomLock(prisma, roomId);
      const running: Promise<PromiseSettledResult<unknown>[]>[] = [];
      try {
        for (const job of [...jobs, () => ask('합성 A')]) {
          running.push(Promise.allSettled([job()]));
          await waitForApprovalRoomLock(prisma, running.length);
        }
      } finally {
        await release();
      }
      const results = (await Promise.all(running)).flat();
      const decision = results[firstJob === 'approval' ? 0 : 1];
      expect(decision?.status).toBe(firstJob === 'approval' ? 'fulfilled' : 'rejected');
      const rows = await prisma.approval.findMany({
        where: { roomId, ownerId: a.userId },
        orderBy: { requestOrder: 'asc' },
      });
      expect(rows.map((row) => [row.summary, row.status])).toEqual([
        ['합성 A', 'expired'],
        ['합성 B', 'expired'],
        ['합성 A', 'pending'],
      ]);
      await expect(approve()).rejects.toThrow('not_pending');
    },
  );

  it.each([
    [1, 200, 'consumed'],
    [0, 403, 'expired'],
  ] as const)(
    '045 US1.4 decides ICS use by the time after the lock wait (%i ms left → %i)',
    async (msLeft, httpStatus, approvalStatus) => {
      const roomId = await room();
      const prisma = t.app.get(PrismaService);
      await card(b, roomId, day(4));
      const created = await http()
        .post(`/rooms/${roomId}/requests`)
        .set(auth(a))
        .send(form())
        .expect(201);
      const id: string = created.body.id;
      await http()
        .post(`/requests/${id}/confirm`)
        .set(auth(a))
        .send({ candidate_id: created.body.candidates[0].id })
        .expect(200);
      const approval = await prisma.approval.findFirstOrThrow({
        where: { ownerId: b.userId, requestId: id, status: 'pending' },
      });
      await http().post(`/approvals/${approval.id}/approve`).set(auth(b)).expect(200);

      const at = (left: number) => new Date(approval.expiresAt.getTime() - left);
      const now = vi.spyOn(clock, 'now').mockReturnValue(at(2));
      try {
        const release = await holdRoomLock(prisma, roomId);
        const download = Promise.resolve(http().get(`/requests/${id}/ics`).set(auth(b)));
        try {
          await waitForApprovalRoomLock(prisma, 1);
          now.mockReturnValue(at(msLeft));
        } finally {
          await release();
        }
        expect((await download).status).toBe(httpStatus);
        // Reading at the deadline settles unused approvals and leaves consumed ones as they are.
        now.mockReturnValue(at(0));
        await http().get('/approvals').set(auth(b)).expect(200);
        expect(
          await prisma.approval.findUniqueOrThrow({ where: { id: approval.id } }),
        ).toMatchObject({ status: approvalStatus });
        await http().post(`/approvals/${approval.id}/approve`).set(auth(b)).expect(409);
        await http().get(`/requests/${id}/ics`).set(auth(b)).expect(httpStatus);
      } finally {
        now.mockRestore();
      }
    },
  );

  it('045 US1.5 keeps summaries out of socket events, logs and room messages', async () => {
    const roomId = await room();
    const scheduling = t.app.get(SchedulingService);
    const ask = (summary: string) =>
      scheduling.askApprovalForAgent(a.userId, {
        action: { kind: 'payment', room_id: roomId, summary },
      });
    const events: unknown[] = [];
    const sockets = await Promise.all([a, b, c].map((user) => connectChat(t.url, user.token)));
    const logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(Logger.prototype, level),
    );
    try {
      for (const socket of sockets) socket.onAny((...args: unknown[]) => events.push(args));
      await ask('합성 결제 표식 A');
      await ask('합성 결제 표식 A');
      const changed = await ask('합성 결제 표식 B');
      await http().post(`/approvals/${changed?.id}/approve`).set(auth(a)).expect(200);
      // A later room event reaches everyone, so anything sent for the approvals arrived before it.
      await http().post(`/rooms/${roomId}/requests`).set(auth(a)).send(form()).expect(201);
      await vi.waitFor(() => expect(events.length).toBeGreaterThanOrEqual(sockets.length));
      expect(JSON.stringify(events)).not.toContain('합성 결제 표식');
      expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toContain('합성 결제 표식');
      const messages = await t.app.get(PrismaService).message.findMany({ where: { roomId } });
      expect(JSON.stringify(messages)).not.toContain('합성 결제 표식');
    } finally {
      for (const log of logs) log.mockRestore();
      for (const socket of sockets) socket.close();
    }
  });

  it('045 never reissues a consumed ICS after a detected change, even if the previous title returns', async () => {
    const roomId = await room();
    const prisma = t.app.get(PrismaService);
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
    const approval = await prisma.approval.findFirstOrThrow({
      where: { ownerId: b.userId, requestId: id, status: 'pending' },
    });
    await http().post(`/approvals/${approval.id}/approve`).set(auth(b)).expect(200);
    const ics = () => http().get(`/requests/${id}/ics`).set(auth(b));
    await ics().expect(200);
    await ics().expect(200);
    await prisma.schedulingRequest.update({ where: { id }, data: { title: '바뀐 합성 제목' } });
    await ics().expect(403);
    await prisma.schedulingRequest.update({ where: { id }, data: { title: '송년회' } });
    await ics().expect(403);
    expect(await prisma.approval.findUniqueOrThrow({ where: { id: approval.id } })).toMatchObject({
      status: 'consumed',
      supersededAt: expect.any(Date),
    });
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
