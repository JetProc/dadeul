import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import request from 'supertest';
import { CardsService } from '../src/cards/cards.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PrivacySettingsService } from '../src/privacy/privacy-settings.service.js';
import { SchedulingService } from '../src/scheduling/scheduling.service.js';
import {
  bindRoomsForUser,
  connectAgent,
  connectAgentWithAccess,
  createTestApp,
  FakeClock,
  hasDatabase,
  type signIn,
  signInConnected,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

const SECRET = 'SENTINEL-치과-7731';

type Tool = {
  isError?: boolean;
  content?: { type: string; text: string }[];
  structuredContent?: {
    my_vote?: string;
    my_vote_by?: string;
    candidates: {
      id: string;
      votes: { user_id: string; by: string; provider_name?: string }[];
    }[];
  };
};

describe.skipIf(!hasDatabase)('AI proxy vote (spec 024, e2e, database)', () => {
  let t: TestApp;
  const clock = new FakeClock();
  const http = () => request(t.app.getHttpServer());
  type U = Awaited<ReturnType<typeof signIn>>;
  let a: U;
  let b: U;
  let outsider: U;
  const auth = (u: U) => ({ Authorization: `Bearer ${u.token}` });
  const prisma = () => t.app.get(PrismaService);

  beforeAll(async () => {
    t = await createTestApp(undefined, { clock });
    [a, b, outsider] = [
      await signInConnected(t, uniqueEmail('pa'), '가온'),
      await signInConnected(t, uniqueEmail('pb'), '나래'),
      await signInConnected(t, uniqueEmail('po'), '바깥'),
    ];
  });
  afterAll(async () => {
    await t.app.close();
  });

  const day = (offset: number) =>
    new Date(clock.now().getTime() + offset * 86_400_000).toISOString().slice(0, 10);

  /**
   * A room of A (owner) and B. B's card: free on day 4 18–21 with a busy hour 22–23 elsewhere in
   * the evening; A's card is free all three evenings. Candidates are 2 hours long.
   */
  async function setup(bCard = true) {
    const res = await http().post('/rooms').set(auth(a)).send({ name: '저녁 모임' }).expect(201);
    const roomId: string = res.body.id;
    await http()
      .post('/rooms/join')
      .set(auth(b))
      .send({ invite_code: res.body.invite_code })
      .expect(200);
    await bindRoomsForUser(t, a.userId, [roomId]);
    await bindRoomsForUser(t, b.userId, [roomId]);
    const cards = t.app.get(CardsService);
    const valid_until = new Date(clock.now().getTime() + 10 * 86_400_000).toISOString();
    await cards.update(a.userId, {
      room_id: roomId,
      card: {
        room_id: roomId,
        valid_until,
        availability: [3, 4, 5].map((d) => ({
          start: `${day(d)}T18:00:00+09:00`,
          end: `${day(d)}T23:00:00+09:00`,
          status: 'free' as const,
        })),
      },
    });
    if (bCard)
      await cards.update(b.userId, {
        room_id: roomId,
        card: {
          room_id: roomId,
          valid_until,
          availability: [
            { start: `${day(4)}T18:00:00+09:00`, end: `${day(4)}T21:00:00+09:00`, status: 'free' },
          ],
          busy_reasons: [
            { start: `${day(4)}T22:00:00+09:00`, end: `${day(4)}T23:00:00+09:00`, title: SECRET },
          ],
        },
      });
    const created = await http()
      .post(`/rooms/${roomId}/requests`)
      .set(auth(a))
      .send({
        title: '송년회',
        date_from: day(3),
        date_to: day(5),
        duration_minutes: 120,
        window: { start: '18:00', end: '23:00' },
        time_zone: 'Asia/Seoul',
      })
      .expect(201);
    const candidates: { id: string; start: string; end: string }[] = created.body.candidates;
    const inside = candidates.find((c) => c.start.includes(`${day(4)}T18:00`));
    const outside = candidates.find((c) => !c.start.includes(day(4)));
    if (!inside || !outside) throw new Error('fixture candidates missing');
    return { roomId, requestId: created.body.id as string, inside, outside, candidates };
  }

  async function agent(u: U) {
    const token = (await connectAgentWithAccess(t, u.token)).access;
    const client = new Client({ name: 'vote', version: '0.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    const vote = (request_id: string, candidate_id: string) =>
      client.callTool({
        name: 'request.vote',
        arguments: { request_id, candidate_id },
      }) as Promise<Tool>;
    return { client, vote };
  }
  const refusal = (code: string) => ({ isError: true, content: [{ type: 'text', text: code }] });
  const auditOf = (ownerId: string, roomId: string) =>
    prisma().agentAuditEntry.findMany({
      where: { ownerId, roomId },
      orderBy: { createdAt: 'asc' },
    });

  it('US1.1–US1.4 votes within the card, shows who voted, notifies only the owner, idempotent', async () => {
    const { roomId, requestId, inside, candidates } = await setup();
    const { client, vote } = await agent(b);
    try {
      const messagesBefore = await prisma().message.count({ where: { roomId } });
      const res = await vote(requestId, inside.id);
      expect(res.isError).toBeFalsy();
      expect(res.structuredContent).toMatchObject({ my_vote: inside.id, my_vote_by: 'agent' });
      const row = await prisma().requestVote.findUniqueOrThrow({
        where: { requestId_userId: { requestId, userId: b.userId } },
      });
      expect(row).toMatchObject({ votedBy: 'agent', agentProvider: 'claude' });

      // US1.2: other members see the AI vote with the provider's display name only.
      const seen = (await http().get(`/requests/${requestId}`).set(auth(a)).expect(200)).body;
      const c = seen.candidates.find((x: { id: string }) => x.id === inside.id);
      expect(c.voters).toContain(b.userId);
      expect(c.votes).toContainEqual({ user_id: b.userId, by: 'agent', provider_name: 'Claude' });
      expect(JSON.stringify(seen)).not.toMatch(/grant|client|SENTINEL/i);

      // US1.3: only B gets a notice; A has none.
      const notices = (await http().get('/vote-notices').set(auth(b)).expect(200)).body;
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({
        request_id: requestId,
        request_title: '송년회',
        candidate_id: inside.id,
        provider_name: 'Claude',
      });
      expect((await http().get('/vote-notices').set(auth(a)).expect(200)).body).toEqual([]);

      // US4.2: a vote is not a room message.
      expect(await prisma().message.count({ where: { roomId } })).toBe(messagesBefore);

      // US1.4: the same call again changes nothing and adds no notice or audit entry.
      await vote(requestId, inside.id);
      expect(await prisma().agentVoteNotice.count({ where: { requestId } })).toBe(1);
      const audit = await auditOf(b.userId, roomId);
      expect(audit.filter((e) => e.kind === 'vote')).toHaveLength(1);
      expect(audit.find((e) => e.kind === 'vote')?.refs).toEqual({
        requestId,
        candidateId: inside.id,
        provider: 'claude',
      });

      // Another candidate within the card replaces the vote and adds a notice.
      const other = candidates.find(
        (x) => x.id !== inside.id && x.start.includes(`${day(4)}T18:30`),
      );
      if (other) {
        const moved = await vote(requestId, other.id);
        expect(moved.structuredContent?.my_vote).toBe(other.id);
        expect(await prisma().agentVoteNotice.count({ where: { requestId } })).toBe(2);
      }
    } finally {
      await client.close();
    }
  });

  it('US2.1, US2.2, US2.4 refuses outside the card without revealing it, and audits the refusal', async () => {
    const { roomId, requestId, outside } = await setup();
    // B hides time entirely: the server still judges from the stored card (US2.4).
    await t.app.get(PrivacySettingsService).change(b.userId, roomId, {
      levels: { time: 'none', location: 'none', budget: 'none', food: 'none' },
    });
    const { client, vote } = await agent(b);
    try {
      const res = await vote(requestId, outside.id);
      expect(res).toEqual(refusal('out_of_card_scope'));
      expect(JSON.stringify(res)).not.toContain('SENTINEL');
      expect(await prisma().requestVote.count({ where: { requestId, userId: b.userId } })).toBe(0);
      const denied = (await auditOf(b.userId, roomId)).filter((e) => e.kind === 'denied');
      expect(denied.at(-1)?.snapshot).toEqual({ action: 'vote', rule: 'out_of_card_scope' });
      expect(JSON.stringify(denied)).not.toContain('SENTINEL');
    } finally {
      await client.close();
    }
  });

  it('US2.2 refuses without a card, after closing, for foreign requests and candidates', async () => {
    const { requestId, inside } = await setup(false);
    const foreign = await setup();
    const { client, vote } = await agent(b);
    const out = await agent(outsider);
    try {
      expect(await vote(requestId, inside.id)).toEqual(refusal('no_card'));
      expect(await vote(requestId, foreign.inside.id)).toEqual(refusal('not_found'));
      expect(await out.vote(foreign.requestId, foreign.inside.id)).toEqual(refusal('not_found'));
      await http().post(`/requests/${foreign.requestId}/cancel`).set(auth(a)).expect(200);
      expect(await vote(foreign.requestId, foreign.inside.id)).toEqual(refusal('not_voting'));
    } finally {
      await client.close();
      await out.client.close();
    }
  });

  it('US3.1–US3.5 a person’s vote wins; cancelling stops further AI votes', async () => {
    const { requestId, inside, outside } = await setup();
    const { client, vote } = await agent(b);
    try {
      await vote(requestId, inside.id);
      // US3.1: B votes themselves; the AI mark goes away.
      const mine = await http()
        .post(`/requests/${requestId}/votes`)
        .set(auth(b))
        .send({ candidate_id: outside.id })
        .expect(200);
      expect(mine.body).toMatchObject({ my_vote: outside.id, my_vote_by: 'member' });
      // US3.3: the AI cannot replace a person's vote.
      expect(await vote(requestId, inside.id)).toEqual(refusal('owner_voted'));
      // A person clearing their own vote does not opt out of AI votes.
      await http().delete(`/requests/${requestId}/votes`).set(auth(b)).expect(200);
      expect((await vote(requestId, inside.id)).isError).toBeFalsy();
      // US3.2: B cancels the AI vote; B has no vote again.
      const cleared = await http().delete(`/requests/${requestId}/votes`).set(auth(b)).expect(200);
      expect(cleared.body.my_vote).toBeUndefined();
      expect(await t.app.get(SchedulingService).awaitsOwnerAnswer(b.userId, requestId)).toBe(true);
      // US3.4: no more AI votes on this request.
      expect(await vote(requestId, inside.id)).toEqual(refusal('owner_cancelled'));
      // US3.5: nothing changes once confirmed.
      await http()
        .post(`/requests/${requestId}/confirm`)
        .set(auth(a))
        .send({ candidate_id: inside.id })
        .expect(200);
      await http().delete(`/requests/${requestId}/votes`).set(auth(b)).expect(409);
    } finally {
      await client.close();
    }
  });

  it('US4.1, US4.3 an AI vote counts as one vote, ends exception ②, and never confirms', async () => {
    const { requestId, inside } = await setup();
    const { client, vote } = await agent(b);
    try {
      const scheduling = t.app.get(SchedulingService);
      expect(await scheduling.awaitsOwnerAnswer(b.userId, requestId)).toBe(true);
      await vote(requestId, inside.id);
      expect(await scheduling.awaitsOwnerAnswer(b.userId, requestId)).toBe(false);
      const view = (await http().get(`/requests/${requestId}`).set(auth(a))).body;
      expect(view.status).toBe('voting');
      expect(view.candidates.find((c: { id: string }) => c.id === inside.id).voters).toEqual([
        b.userId,
      ]);
      const tools = await client.listTools();
      expect(tools.tools.map((x) => x.name)).not.toContain('request.confirm');
    } finally {
      await client.close();
    }
  });

  it('FR-005 concurrent person and AI votes never leave the AI vote over the person’s', async () => {
    const { requestId, inside, outside } = await setup();
    const { client, vote } = await agent(b);
    try {
      await Promise.all([
        vote(requestId, inside.id),
        http()
          .post(`/requests/${requestId}/votes`)
          .set(auth(b))
          .send({ candidate_id: outside.id })
          .expect(200),
      ]);
      const row = await prisma().requestVote.findUniqueOrThrow({
        where: { requestId_userId: { requestId, userId: b.userId } },
      });
      // Either order is fine, but a person's vote that landed is never overwritten.
      if (row.votedBy === 'agent') {
        expect(row.candidateId).toBe(inside.id);
        const again = await http()
          .post(`/requests/${requestId}/votes`)
          .set(auth(b))
          .send({ candidate_id: outside.id })
          .expect(200);
        expect(again.body.my_vote_by).toBe('member');
      } else {
        expect(row.candidateId).toBe(outside.id);
      }
      expect(await vote(requestId, inside.id)).toEqual(refusal('owner_voted'));
    } finally {
      await client.close();
    }
  });

  it('FR-004, FR-008 notices and opt-outs go with the owner, and notices after 30 days', async () => {
    const { requestId, inside } = await setup();
    const voter = await signInConnected(t, uniqueEmail('pv'), '라온');
    const { client, vote } = await agent(b);
    try {
      await vote(requestId, inside.id);
    } finally {
      await client.close();
    }
    const db = prisma();
    // The 30-day rule of finished approvals (012 D-22).
    await db.agentVoteNotice.updateMany({
      where: { requestId },
      data: { createdAt: new Date(clock.now().getTime() - 31 * 86_400_000) },
    });
    await t.app.get(SchedulingService).purge();
    expect(await db.agentVoteNotice.count({ where: { requestId } })).toBe(0);

    // Deleting an account removes its notices and opt-outs (foreign keys, on delete cascade).
    await db.agentVoteNotice.create({
      data: { requestId, ownerId: voter.userId, candidateId: inside.id, provider: 'claude' },
    });
    await db.requestVoteOptOut.create({ data: { requestId, userId: voter.userId } });
    await db.user.delete({ where: { id: voter.userId } });
    expect(await db.agentVoteNotice.count({ where: { ownerId: voter.userId } })).toBe(0);
    expect(await db.requestVoteOptOut.count({ where: { userId: voter.userId } })).toBe(0);
  });
});
