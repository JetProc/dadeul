import request from 'supertest';
import { AuditService, AuditWriteFailedError } from '../src/audit/audit.service.js';
import { SessionService } from '../src/auth/session.service.js';
import { CardsService } from '../src/cards/cards.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import { RoomsService } from '../src/chat/rooms.service.js';
import { VoteDelegationModule } from '../src/delegation/vote-delegation.module.js';
import { VoteDelegationService } from '../src/delegation/vote-delegation.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SchedulingService } from '../src/scheduling/scheduling.service.js';
import {
  bindRoomsForUser,
  createTestApp,
  FakeClock,
  hasDatabase,
  signIn,
  signInConnected,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

describe.skipIf(!hasDatabase)('037 owner-confirmed vote delegation', () => {
  let t: TestApp;
  let clock: FakeClock;
  const http = () => request(t.app.getHttpServer());
  const db = () => t.app.get(PrismaService);
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeEach(async () => {
    clock = new FakeClock();
    t = await createTestApp(undefined, { clock, extraModules: [VoteDelegationModule] });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await t.app.close();
  });

  async function prepare() {
    const owner = await signInConnected(t, uniqueEmail('vote-delegation'), '소유자');
    const other = await signInConnected(t, uniqueEmail('vote-delegation'), '다른 참가자');
    const { body: room } = await http()
      .post('/rooms')
      .set(auth(owner.token))
      .send({ name: '테스트방' })
      .expect(201);
    await bindRoomsForUser(t, owner.userId, [room.id]);
    const start = new Date(clock.now().getTime() + 60 * 60_000).toISOString();
    const end = new Date(clock.now().getTime() + 2 * 60 * 60_000).toISOString();
    const validUntil = new Date(clock.now().getTime() + 3 * 60 * 60_000).toISOString();
    const card = async (userId = owner.userId) => {
      await bindRoomsForUser(t, userId, [room.id]);
      return t.app.get(CardsService).update(userId, {
        room_id: room.id,
        card: {
          room_id: room.id,
          valid_until: validUntil,
          availability: [{ start, end, status: 'free' }],
          busy_reasons: [],
          food: { like: [], avoid: [] },
          standing_rules: [],
        },
      });
    };
    await card();
    const voting = await db().schedulingRequest.create({
      data: {
        roomId: room.id,
        requesterId: owner.userId,
        title: '합성 일정 표식',
        status: 'voting',
        dateFrom: start.slice(0, 10),
        dateTo: end.slice(0, 10),
        durationMinutes: 60,
        timeZone: 'Asia/Seoul',
      },
    });
    const candidate = await db().requestCandidate.create({
      data: {
        requestId: voting.id,
        rank: 1,
        start,
        end,
        free: [owner.userId],
        tentative: [],
        unavailable: [],
        unknown: [],
      },
    });
    const base = `/vote-delegations/rooms/${room.id}`;
    const input = {
      requestId: voting.id,
      candidateId: candidate.id,
      expiresAt: new Date(clock.now().getTime() + 30 * 60_000).toISOString(),
    };
    const propose = async () => {
      const response = await http().post(base).set(auth(owner.token)).send(input).expect(201);
      return response.body.id as string;
    };
    const decide = (id: string, token = owner.token, approve = true) =>
      http().post(`${base}/${id}/decision`).set(auth(token)).send({ approve });
    const execute = (id: string, token = owner.token) =>
      http().post(`${base}/${id}/execute`).set(auth(token)).send({});
    const revoke = () => http().post('/vote-delegations/revoke').set(auth(owner.token)).send({});
    const join = async () => {
      const res = await http()
        .post('/rooms/join')
        .set(auth(other.token))
        .send({ invite_code: room.invite_code })
        .expect(200);
      await bindRoomsForUser(t, other.userId, [room.id]);
      return res;
    };
    const voteCount = () => db().requestVote.count({ where: { requestId: voting.id } });
    return {
      owner,
      other,
      room,
      voting,
      base,
      input,
      propose,
      decide,
      execute,
      revoke,
      join,
      voteCount,
      card,
    };
  }

  it('uses the owner session and serializes competing confirmations and real votes', async () => {
    const f = await prepare();
    await f.join();
    await http().post(f.base).send(f.input).expect(401);
    await http()
      .post(f.base)
      .set(auth(f.owner.token))
      .send({ ...f.input, actions: ['payment'] })
      .expect(400);
    const id = await f.propose();
    await f.execute(id).expect(404);
    await f.decide(id, f.other.token).expect(404);
    const secondSession = await t.app.get(SessionService).create(f.owner.userId);
    await f.decide(id, secondSession.token).expect(404);
    const confirmed = await Promise.all([f.decide(id), f.decide(id)]);
    expect(confirmed.map(({ status }) => status).sort()).toEqual([204, 404]);
    const executed = await Promise.all([f.execute(id), f.execute(id)]);
    expect(executed.map(({ status }) => status).sort()).toEqual([204, 404]);
    expect(await f.voteCount()).toBe(1);
    expect(await db().voteDelegation.count({ where: { id } })).toBe(0);

    const audits = `/audit/rooms/${f.room.id}/entries`;
    const ownerAudit = await http().get(audits).set(auth(f.owner.token)).expect(200);
    expect(
      ownerAudit.body.filter((entry: { kind: string }) => entry.kind === 'delegation_vote'),
    ).toHaveLength(3);
    expect(JSON.stringify(ownerAudit.body)).not.toContain('합성 일정 표식');
    const otherAudit = await http().get(audits).set(auth(f.other.token)).expect(200);
    expect(otherAudit.body).toEqual([]);
  });

  it('invalidates a confirmation after a join and again after the roster returns to its former state', async () => {
    const f = await prepare();
    const id = await f.propose();
    await f.join();
    await f.decide(id).expect(409);
    await t.app.get(RoomsService).leave(f.other.userId, f.room.id);
    await f.decide(id).expect(409);
    expect(await f.voteCount()).toBe(0);
  });

  it('rejects expired proposals and a reviewed card that changes before execution', async () => {
    const f = await prepare();
    const stale = await f.propose();
    clock.advance(10 * 60_000);
    await f.decide(stale).expect(409);
    await t.app.get(VoteDelegationService).purge();
    expect(await db().voteDelegation.count({ where: { id: stale } })).toBe(0);
    const id = await f.propose();
    await f.decide(id).expect(204);
    await db().delegationCard.update({
      where: { roomId_userId: { roomId: f.room.id, userId: f.owner.userId } },
      data: { updatedAt: new Date(clock.now().getTime() + 1) },
    });
    await f.execute(id).expect(409);
    expect(await f.voteCount()).toBe(0);
  });

  it('rolls back a real vote, notice and one-time consumption if the delegation audit fails', async () => {
    const f = await prepare();
    const id = await f.propose();
    await f.decide(id).expect(204);
    const audit = t.app.get(AuditService);
    const record = audit.record.bind(audit);
    vi.spyOn(audit, 'record').mockImplementation((entry, tx) => {
      if (entry.kind === 'delegation_vote' && entry.result === 'executed')
        return Promise.reject(new AuditWriteFailedError());
      return record(entry, tx);
    });
    await f.execute(id).expect(500);
    expect(await f.voteCount()).toBe(0);
    expect(await db().agentVoteNotice.count({ where: { requestId: f.voting.id } })).toBe(0);
    expect(await db().voteDelegation.count({ where: { id } })).toBe(1);
    vi.restoreAllMocks();
    await f.execute(id).expect(204);
  });

  it('rejects a replacement without changing the current grant and replaces it only after fresh confirmation', async () => {
    const f = await prepare();
    const active = await f.propose();
    await f.decide(active).expect(204);
    const { body: replacement } = await http()
      .post(f.base)
      .set(auth(f.owner.token))
      .send(f.input)
      .expect(201);
    expect(replacement.previous).toMatchObject({ id: active, candidateId: f.input.candidateId });
    await f.decide(replacement.id, f.owner.token, false).expect(204);
    expect(await db().voteDelegation.count({ where: { id: active, approved: true } })).toBe(1);
    const fresh = await f.propose();
    await f.decide(fresh).expect(204);
    await f.execute(active).expect(404);
    await f.execute(fresh).expect(204);
    expect(await f.voteCount()).toBe(1);
  });

  it('cancels a pending replacement when its previous permission is consumed', async () => {
    const f = await prepare();
    const active = await f.propose();
    await f.decide(active).expect(204);
    const pending = await f.propose();
    await f.execute(active).expect(204);
    await f.decide(pending).expect(404);
    expect(await db().voteDelegation.count({ where: { id: pending } })).toBe(0);
    expect(
      await db().agentAuditEntry.findFirst({
        where: {
          kind: 'delegation_vote',
          ownerId: f.owner.userId,
          snapshot: { path: ['stage'], equals: 'invalidated' },
        },
      }),
    ).not.toBeNull();
  });

  it('allows only one winner when replacement confirmation races the previous execution', async () => {
    const f = await prepare();
    const active = await f.propose();
    await f.decide(active).expect(204);
    const pending = await f.propose();
    const [confirmed, executed] = await Promise.all([f.decide(pending), f.execute(active)]);
    expect([confirmed.status, executed.status].sort()).toEqual([204, 404]);
    if (confirmed.status === 204) await f.execute(pending).expect(204);
    expect(await f.voteCount()).toBe(1);
    expect(await db().voteDelegation.count({ where: { requestId: f.voting.id } })).toBe(0);
  });

  it('denies a stale preview when its previous permission expires before confirmation', async () => {
    const f = await prepare();
    const { body: first } = await http()
      .post(f.base)
      .set(auth(f.owner.token))
      .send({
        ...f.input,
        expiresAt: new Date(clock.now().getTime() + 60_000).toISOString(),
      })
      .expect(201);
    await f.decide(first.id).expect(204);
    const replacement = await f.propose();
    clock.advance(60_000);
    await f.decide(replacement).expect(409);
    await f.execute(first.id).expect(409);
    expect(await f.voteCount()).toBe(0);
  });

  it('revokes the current permission and its pending change without approving or executing either', async () => {
    const f = await prepare();
    const active = await f.propose();
    await f.decide(active).expect(204);
    const pending = await f.propose();
    await f.revoke().expect(204);
    await f.decide(pending).expect(404);
    await f.execute(active).expect(404);
    expect(await f.voteCount()).toBe(0);
  });

  it.each(['cancel', 'confirm'] as const)(
    'discards both grant and pending change when scheduling closes by %s',
    async (action) => {
      const f = await prepare();
      const active = await f.propose();
      await f.decide(active).expect(204);
      const pending = await f.propose();
      const unrelated = await prepare();
      const unrelatedId = await unrelated.propose();

      await http()
        .post(`/requests/${f.voting.id}/${action}`)
        .set(auth(f.owner.token))
        .send(action === 'confirm' ? { candidate_id: f.input.candidateId } : {})
        .expect(200);
      await f.decide(pending).expect(404);
      await f.execute(active).expect(404);
      expect(await db().voteDelegation.count({ where: { id: unrelatedId } })).toBe(1);
      expect(
        await db().agentAuditEntry.count({
          where: {
            ownerId: f.owner.userId,
            roomId: f.room.id,
            kind: 'delegation_vote',
            snapshot: { path: ['stage'], equals: 'invalidated' },
          },
        }),
      ).toBe(2);
      expect(
        await db().approval.count({
          where: { ownerId: f.owner.userId, requestId: f.voting.id, status: 'pending' },
        }),
      ).toBe(action === 'confirm' ? 1 : 0);
      expect(await f.voteCount()).toBe(0);
    },
  );

  it('serializes closing a request with execution and preserves any vote that already committed', async () => {
    const f = await prepare();
    const active = await f.propose();
    await f.decide(active).expect(204);
    const [closed, executed] = await Promise.all([
      http().post(`/requests/${f.voting.id}/cancel`).set(auth(f.owner.token)).send({}),
      f.execute(active),
    ]);
    expect(closed.status).toBe(200);
    expect([204, 404]).toContain(executed.status);
    expect(await f.voteCount()).toBe(executed.status === 204 ? 1 : 0);
    await f.execute(active).expect(404);
  });

  it('blocks execution after the current card is removed', async () => {
    const f = await prepare();
    const active = await f.propose();
    await f.decide(active).expect(204);
    await db().delegationCard.delete({
      where: { roomId_userId: { roomId: f.room.id, userId: f.owner.userId } },
    });
    await f.execute(active).expect(409);
    expect(await f.voteCount()).toBe(0);
  });

  it('clears the cancelling owner’s vote permissions without touching other owners or independent approvals', async () => {
    const f = await prepare();
    await f.join();
    await f.card(f.other.userId);
    const active = await f.propose();
    await f.decide(active).expect(204);
    const pending = await f.propose();
    const { body: other } = await http()
      .post(f.base)
      .set(auth(f.other.token))
      .send(f.input)
      .expect(201);

    const scheduling = t.app.get(SchedulingService);
    expect(
      await scheduling.agentVote(f.owner.userId, f.voting.id, f.input.candidateId, 'claude'),
    ).toMatchObject({ ok: true });
    const approval = await scheduling.askApprovalForAgent(f.owner.userId, {
      action: {
        kind: 'reservation',
        room_id: f.room.id,
        request_id: f.voting.id,
        summary: '합성 예약',
      },
    });
    if (approval === null) throw new Error('Expected an independent owner approval');

    const { body: source } = await http()
      .post('/rooms')
      .set(auth(f.owner.token))
      .send({ name: '별도 합성 방' })
      .expect(201);
    const copied = '송년회는 십이월 이십사일 저녁 가상호프에서 합니다';
    await db().message.create({
      data: { roomId: source.id, authorKind: 'system', kind: 'system', text: copied },
    });
    expect(
      await t.app.get(MessagesService).post({
        roomId: f.room.id,
        userId: f.owner.userId,
        authorKind: 'agent',
        requestId: f.voting.id,
        text: `다른 방 내용입니다. ${copied}`,
      }),
    ).toEqual({ status: 'held' });
    const hold = await db().heldMessage.findFirstOrThrow({
      where: {
        roomId: f.room.id,
        ownerId: f.owner.userId,
        requestId: f.voting.id,
        status: 'pending',
      },
    });

    await http().delete(`/requests/${f.voting.id}/votes`).set(auth(f.owner.token)).expect(200);
    await f.decide(pending).expect(404);
    await f.execute(active).expect(404);
    expect(await f.voteCount()).toBe(0);
    expect(
      await scheduling.agentVote(f.owner.userId, f.voting.id, f.input.candidateId, 'claude'),
    ).toEqual({ ok: false, code: 'owner_cancelled' });
    expect(await db().voteDelegation.count({ where: { id: other.id } })).toBe(1);
    expect(
      await db().approval.findUnique({ where: { id: approval.id }, select: { status: true } }),
    ).toEqual({ status: 'pending' });
    await http()
      .post(`/rooms/${f.room.id}/held/${hold.id}/approve`)
      .set(auth(f.other.token))
      .expect(404);
    await http()
      .post(`/rooms/${f.room.id}/held/${hold.id}/approve`)
      .set(auth(f.owner.token))
      .expect(200);
  });

  it('serializes ambiguous revocation with an in-flight vote and blocks every later call', async () => {
    const f = await prepare();
    const id = await f.propose();
    await f.decide(id).expect(204);
    const [revocation, execution] = await Promise.all([f.revoke(), f.execute(id)]);
    expect(revocation.status).toBe(204);
    expect([204, 404]).toContain(execution.status);
    expect(await f.voteCount()).toBe(execution.status === 204 ? 1 : 0);
    await f.execute(id).expect(404);
    expect(await db().voteDelegation.count({ where: { id } })).toBe(0);
  });
  it('requires a finite delegated card and preserves its confirmation when a manual card changes', async () => {
    const f = await prepare();
    const cards = t.app.get(CardsService);
    const key = { roomId_userId: { roomId: f.room.id, userId: f.owner.userId } };
    await db().delegationCard.delete({ where: key });
    await cards.saveManual(f.owner.userId, f.room.id, { remember: [{ text: '합성 메모' }] });
    await http().post(f.base).set(auth(f.owner.token)).send(f.input).expect(409);
    expect(await f.voteCount()).toBe(0);

    await f.card();
    const id = await f.propose();
    await f.decide(id).expect(204);
    const before = await db().delegationCard.findUniqueOrThrow({ where: key });
    await cards.saveManual(f.owner.userId, f.room.id, { remember: [{ text: '갱신 메모' }] });
    const after = await db().delegationCard.findUniqueOrThrow({ where: key });
    expect(after.manualVersion).not.toBe(before.manualVersion);
    expect(after.validUntil).toEqual(before.validUntil);
    expect(after.updatedAt).toEqual(before.updatedAt);
    await f.execute(id).expect(204);
    expect(await f.voteCount()).toBe(1);
  });
});
