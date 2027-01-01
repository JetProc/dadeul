import { randomUUID } from 'node:crypto';
import { ToolName } from '@dadeul/room-protocol';
import request from 'supertest';
import { AI_GUARD_NOTICE } from '../src/ai-guard/ai-guard.types.js';
import {
  BedrockGuardrailProvider,
  CompositeGuardProvider,
} from '../src/ai-guard/ai-guard-provider.js';
import { sha256 } from '../src/auth/crypto.js';
import { CardsService } from '../src/cards/cards.service.js';
import { ROOM_ACCESS } from '../src/mcp/mcp.controller.js';
import { type RoomAccess, runAgentTool } from '../src/mcp/mcp-tools.js';
import { Scope } from '../src/oauth/scopes.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { HeldMessagesService } from '../src/privacy/held-messages.service.js';
import {
  bindRoomsForUser,
  connectAgentWithAccess,
  createTestApp,
  FakeClock,
  FakeGuardProvider,
  hasDatabase,
  registerAgent,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';

const OWNER = '홍가상';
const OTHER = '김예시';

/** Every path of FR-016, through its real entry point. All names are fictional. */
describe.skipIf(!hasDatabase)('recheck without server-added names (spec 039 FR-016)', () => {
  let t: TestApp;
  let db: PrismaService;
  let world: Awaited<ReturnType<typeof twoUsersThreeRooms>>;
  let access: string;
  let grantId: string;
  const clock = new FakeClock();
  const moderation = new FakeGuardProvider();
  let sent: string[] = [];
  /** Runs inside the second Guardrails call: the recheck, when the first found a name. */
  let duringRecheck: (() => Promise<unknown>) | undefined;
  const client = {
    send: async (command: unknown) => {
      const { input } = command as { input: { content: { text: { text: string } }[] } };
      const text = input.content.map((part) => part.text.text).join('\n');
      sent.push(text);
      if (sent.length === 2) await duringRecheck?.();
      const names = [OWNER, OTHER].filter((name) => text.includes(name));
      const hit = names.length > 0;
      return {
        action: hit ? 'GUARDRAIL_INTERVENED' : 'NONE',
        outputs: [],
        assessments: hit
          ? [
              {
                sensitiveInformationPolicy: {
                  piiEntities: names.map((match) => ({
                    type: 'NAME',
                    match,
                    action: 'BLOCKED',
                    detected: true,
                  })),
                },
              },
            ]
          : [],
        usage: { contentPolicyUnits: 1, sensitiveInformationPolicyUnits: 1 },
      };
    },
  };

  beforeAll(async () => {
    vi.stubEnv('REPLY_INTENT_SECRET', randomUUID());
    const bedrock = new BedrockGuardrailProvider(client, {
      guardrailIdentifier: 'gr123',
      guardrailVersion: '1',
    });
    t = await createTestApp(undefined, {
      clock,
      guardProvider: new CompositeGuardProvider(moderation, bedrock),
    });
    db = t.app.get(PrismaService);
    world = await twoUsersThreeRooms(t);
    const clientId = await registerAgent(t);
    access = (await connectAgentWithAccess(t, world.a.token, { clientId })).access;
    const token = await db.oAuthToken.findUniqueOrThrow({ where: { tokenHash: sha256(access) } });
    grantId = token.grantId;
    await db.user.update({ where: { id: world.a.userId }, data: { displayName: OWNER } });
  });
  beforeEach(() => {
    sent = [];
    duringRecheck = undefined;
  });
  afterAll(async () => {
    await t.app.close();
    vi.unstubAllEnvs();
  });

  const inDays = (days: number) => new Date(clock.now().getTime() + days * 86_400_000);
  const day = (days: number) => inDays(days).toISOString().slice(0, 10);
  const slot = (hour: number) => `${day(4)}T${hour}:00:00+09:00`;

  async function room() {
    const { a, b } = world;
    const { id } = await db.room.create({
      data: {
        name: '보호 방',
        inviteCode: `nr-${randomUUID()}`,
        ownerId: a.userId,
        members: { create: [{ userId: a.userId }, { userId: b.userId }] },
      },
    });
    await bindRoomsForUser(t, a.userId, [id]);
    await db.agentRoomBinding.updateMany({
      where: { roomId: id, userId: a.userId },
      data: { grantId },
    });
    return id;
  }
  const question = (roomId: string, text = '같이 갈까요') =>
    db.message.create({
      data: {
        roomId,
        userId: world.b.userId,
        authorKind: 'human',
        text,
        mentions: [world.a.userId],
        createdAt: clock.now(),
      },
    });
  async function voting(roomId: string, title: string) {
    const stored = await t.app.get(CardsService).update(
      world.a.userId,
      {
        room_id: roomId,
        card: {
          room_id: roomId,
          valid_until: inDays(10).toISOString(),
          availability: [{ start: slot(18), end: slot(23), status: 'free' }],
        },
      },
      grantId,
    );
    expect(stored.ok).toBe(true);
    const { id } = await db.schedulingRequest.create({
      data: {
        roomId,
        requesterId: world.b.userId,
        title,
        dateFrom: day(3),
        dateTo: day(5),
        durationMinutes: 60,
        timeZone: 'Asia/Seoul',
        status: 'voting',
      },
    });
    const candidate = await db.requestCandidate.create({
      data: {
        requestId: id,
        rank: 0,
        start: slot(18),
        end: slot(20),
        free: [],
        tentative: [],
        unavailable: [],
        unknown: [],
      },
    });
    return { id, candidateId: candidate.id };
  }
  const tool = (name: ToolName, args: Record<string, unknown>) =>
    runAgentTool(
      {
        userId: world.a.userId,
        grantId,
        clientRowId: 'c',
        provider: 'claude',
        providerVerified: true,
        scopes: Object.values(Scope),
        resource: '',
      },
      t.app.get(ROOM_ACCESS) as RoomAccess,
      name,
      args,
    );
  const agentPosts = (roomId: string) =>
    db.message.count({ where: { roomId, authorKind: 'agent' } });

  /** Prepares one call on a path with `text` where people or the AI write, and what it stores. */
  type Prepared = { run: () => Promise<unknown>; stored: () => Promise<number> };
  const paths: Record<string, (roomId: string, text: string) => Promise<Prepared>> = {
    'room.post': async (roomId, text) => {
      const { id } = await question(roomId);
      return {
        run: () => tool(ToolName.RoomPost, { room_id: roomId, text, reply_to: id }),
        stored: () => agentPosts(roomId),
      };
    },
    'room.post question': async (roomId, text) => {
      const { id } = await question(roomId, text);
      return {
        run: () => tool(ToolName.RoomPost, { room_id: roomId, text: '네', reply_to: id }),
        stored: () => agentPosts(roomId),
      };
    },
    'prepared reply': async (roomId, text) => {
      const { id } = await question(roomId);
      const http = request(t.app.getHttpServer());
      const auth = { Authorization: `Bearer ${access}` };
      const body = { text, reply_to: id };
      const prepared = await http
        .post(`/agent/rooms/${roomId}/reply-intents`)
        .set(auth)
        .send(body)
        .expect(201);
      return {
        run: async () =>
          (
            await http
              .post(`/agent/rooms/${roomId}/messages`)
              .set(auth)
              .set('Dadeul-Reply-Id', prepared.body.reply_id)
              .send(body)
          ).body,
        stored: () => agentPosts(roomId),
      };
    },
    'request.create': async (roomId, text) => ({
      run: () =>
        tool(ToolName.RequestCreate, {
          room_id: roomId,
          title: text,
          date_from: day(3),
          date_to: day(5),
          duration_minutes: 60,
          time_zone: 'Asia/Seoul',
          asked_by_user: true,
        }),
      stored: () => db.schedulingRequest.count({ where: { roomId } }),
    }),
    'request.respond': async (roomId, text) => {
      const { id } = await voting(roomId, '저녁 모임');
      return {
        run: () => tool(ToolName.RequestRespond, { id, answer: { place_opinion: text } }),
        stored: () => db.requestResponse.count({ where: { requestId: id } }),
      };
    },
    'request.vote': async (roomId, text) => {
      const { id, candidateId } = await voting(roomId, text);
      return {
        run: () => tool(ToolName.RequestVote, { request_id: id, candidate_id: candidateId }),
        stored: () => db.requestVote.count({ where: { requestId: id } }),
      };
    },
    'card.update': async (roomId, text) => ({
      run: () =>
        tool(ToolName.CardUpdate, {
          room_id: roomId,
          card: {
            room_id: roomId,
            valid_until: inDays(5).toISOString(),
            origin: { station: text },
          },
        }),
      stored: () => db.delegationCard.count({ where: { roomId, userId: world.a.userId } }),
    }),
    'approval.ask': async (roomId, text) => ({
      run: () =>
        tool(ToolName.ApprovalAsk, {
          action: { kind: 'calendar.add', room_id: roomId, summary: text },
        }),
      stored: () => db.approval.count({ where: { roomId } }),
    }),
    'held approval': async (roomId, text) => {
      const { id } = await question(roomId);
      const hold = await db.heldMessage.create({
        data: {
          roomId,
          ownerId: world.a.userId,
          authorKind: 'agent',
          text,
          findings: [],
          replyToId: id,
          createdAt: clock.now(),
          expiresAt: inDays(1),
        },
      });
      return {
        run: () => t.app.get(HeldMessagesService).approve(world.a.userId, roomId, hold.id),
        stored: () => agentPosts(roomId),
      };
    },
  };
  const prepare = (path: string, roomId: string, text: string) => {
    const build = paths[path];
    if (!build) throw new Error(`unknown path ${path}`);
    return build(roomId, text);
  };
  const settle = (run: () => Promise<unknown>) => run().catch(() => undefined);
  const refusals = (roomId: string) =>
    db.agentAuditEntry.count({ where: { roomId, ownerId: world.a.userId, kind: 'denied' } });

  it.each(Object.keys(paths))('%s goes through with only server-added names', async (path) => {
    const roomId = await room();
    const call = await prepare(path, roomId, '강남');
    sent = [];
    await call.run();
    expect(await call.stored()).toBe(1);
    expect(await refusals(roomId)).toBe(0);
    expect(sent[0]).toContain(OWNER);
    expect(sent.slice(1).join('\n')).not.toContain(OWNER);
    expect(await db.message.count({ where: { roomId, text: AI_GUARD_NOTICE.blocked } })).toBe(0);
  });

  /** Spec 039 FR-019: a name that is no member's and is in the AI's words needs no recheck. */
  const namesMembers = ['room.post', 'prepared reply', 'held approval'];

  it('room.post answers a question that names someone else, without repeating the name', async () => {
    const roomId = await room();
    const call = await prepare('room.post question', roomId, `${OTHER} 근처`);
    sent = [];
    await call.run();
    expect(await call.stored()).toBe(1);
    expect(sent[0]).toContain(OTHER);
    expect(sent.slice(1).join('\n')).not.toContain(OTHER);
    expect(await refusals(roomId)).toBe(0);
  });

  it.each(Object.keys(paths).filter((path) => path !== 'room.post question'))(
    '%s stops at a name people or the AI wrote',
    async (path) => {
      const roomId = await room();
      const call = await prepare(path, roomId, `${OTHER} 근처`);
      sent = [];
      await settle(call.run);
      expect(await call.stored()).toBe(0);
      expect(sent).toHaveLength(namesMembers.includes(path) ? 1 : 2);
      expect(await refusals(roomId)).toBe(1);
      expect(await db.message.count({ where: { roomId, text: AI_GUARD_NOTICE.blocked } })).toBe(1);
    },
  );

  it.each(Object.keys(paths).filter((path) => path !== 'held approval'))(
    '%s stores nothing when room access is withdrawn during the recheck',
    async (path) => {
      const roomId = await room();
      const call = await prepare(path, roomId, '강남');
      sent = [];
      duringRecheck = () =>
        db.agentRoomBinding.updateMany({
          where: { roomId, userId: world.a.userId },
          data: { revokedAt: clock.now() },
        });
      await settle(call.run);
      expect(sent.length).toBeGreaterThanOrEqual(2);
      expect(await call.stored()).toBe(0);
    },
  );

  it('a held post that expires during the recheck is not released', async () => {
    const roomId = await room();
    const call = await prepare('held approval', roomId, '강남');
    sent = [];
    duringRecheck = () =>
      db.heldMessage.updateMany({ where: { roomId }, data: { expiresAt: clock.now() } });
    await expect(call.run()).rejects.toThrow();
    expect(await call.stored()).toBe(0);
  });

  it('a prepared reply that expires during the recheck is not posted', async () => {
    const roomId = await room();
    const call = await prepare('prepared reply', roomId, '강남');
    sent = [];
    duringRecheck = () =>
      db.mentionReplyIntent.updateMany({
        where: { binding: { roomId } },
        data: { expiresAt: clock.now() },
      });
    await settle(call.run);
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(await call.stored()).toBe(0);
  });

  it('a prepared reply sent again is posted and checked once', async () => {
    const roomId = await room();
    const call = await prepare('prepared reply', roomId, '강남');
    sent = [];
    const first = await call.run();
    const calls = sent.length;
    expect(first).toMatchObject({ status: 'posted' });
    expect(await call.run()).toEqual(first);
    expect(await call.stored()).toBe(1);
    expect(sent).toHaveLength(calls);
  });
});
