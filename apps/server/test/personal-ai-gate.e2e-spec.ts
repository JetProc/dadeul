import request from 'supertest';
import { AiGuardService } from '../src/ai-guard/ai-guard.service.js';
import { randomSecret, sha256 } from '../src/auth/crypto.js';
import { SessionService } from '../src/auth/session.service.js';
import { CardsService } from '../src/cards/cards.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import { RoomsService } from '../src/chat/rooms.service.js';
import { CLOCK, type Clock } from '../src/common/clock.js';
import { VoteDelegationModule } from '../src/delegation/vote-delegation.module.js';
import { mcpResource } from '../src/oauth/oauth.config.js';
import { SUPPORTED_SCOPES } from '../src/oauth/scopes.js';
import {
  AI_CONNECTION_REQUIRED_MESSAGE,
  AiConnectionRequiredException,
} from '../src/personal-ai-gate/personal-ai-gate.errors.js';
import { PersonalAiGateService } from '../src/personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ProxyRuntime } from '../src/proxy/proxy-runtime.js';
import { SchedulingService } from '../src/scheduling/scheduling.service.js';
import { directSituationReplyContext } from '../src/situation-card/direct-situation-reply.js';
import {
  bindRoomsForUser,
  collect,
  connectChat,
  connectSocket,
  createTestApp,
  emitAck,
  FakeClock,
  hasDatabase,
  nextEvent,
  seedActiveConnection,
  signIn,
  signInConnected,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

const ORIGIN = 'http://localhost:5173';
const GATE_ERROR = {
  error: 'ai_connection_required',
  message: AI_CONNECTION_REQUIRED_MESSAGE,
  reconnect_url: '/settings/agents/connect',
};

describe.skipIf(!hasDatabase)('personal AI gate (spec 046)', () => {
  let t: TestApp;
  let clock: FakeClock;
  let prisma: PrismaService;
  const http = () => request(t.app.getHttpServer());

  beforeEach(async () => {
    clock = new FakeClock();
    t = await createTestApp(undefined, { clock, extraModules: [VoteDelegationModule] });
    prisma = t.app.get(PrismaService);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await t.app.close();
  });

  async function session(token: string) {
    const me = await http().get('/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
    const csrf = me.body.csrf_token as string;
    const headers = {
      Authorization: `Bearer ${token}`,
      Origin: ORIGIN,
      'X-CSRF-Token': csrf,
    };
    return {
      token,
      get: (path: string) => http().get(path).set('Authorization', `Bearer ${token}`),
      post: (path: string, body?: object) => http().post(path).set(headers).send(body),
      put: (path: string, body: object) => http().put(path).set(headers).send(body),
      delete: (path: string) => http().delete(path).set(headers),
    };
  }

  async function makeRoom(ownerId: string, name = '시험 방', members: string[] = [ownerId]) {
    const room = await prisma.room.create({
      data: {
        name,
        inviteCode: `inv-${randomSecret(8)}`,
        ownerId,
        members: { create: members.map((userId) => ({ userId })) },
      },
    });
    return room;
  }

  async function fixtureGrant(
    userId: string,
    transport: 'mcp_oauth' | 'pairing_code' | 'connection_link' = 'pairing_code',
    options: {
      provider?: string;
      accessExpiresAt?: Date;
      accessRevokedAt?: Date | null;
      refreshExpiresAt?: Date;
      refreshRevokedAt?: Date | null;
      pairingRefreshExpiresAt?: Date | null;
      pairingState?: 'pending' | 'superseded' | null;
      noTokens?: boolean;
    } = {},
  ) {
    await prisma.agentGrant.deleteMany({ where: { userId } });
    const now = clock.now();
    const far = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const access = randomSecret();
    const refresh = randomSecret();
    const grant = await prisma.agentGrant.create({
      data: {
        userId,
        provider: options.provider ?? 'claude',
        transport,
        providerVerified: false,
        scopes: [...SUPPORTED_SCOPES],
        pairingRefreshExpiresAt:
          options.pairingRefreshExpiresAt === undefined ? far : options.pairingRefreshExpiresAt,
        ...(options.noTokens
          ? {}
          : {
              tokens: {
                createMany: {
                  data: [
                    {
                      tokenHash: sha256(access),
                      kind: 'access',
                      familyId: randomSecret(12),
                      resource: mcpResource(),
                      expiresAt: options.accessExpiresAt ?? far,
                      revokedAt: options.accessRevokedAt ?? null,
                      ...(options.pairingState ? { pairingState: options.pairingState } : {}),
                    },
                    {
                      tokenHash: sha256(refresh),
                      kind: 'refresh',
                      familyId: randomSecret(12),
                      resource: mcpResource(),
                      expiresAt: options.refreshExpiresAt ?? far,
                      revokedAt: options.refreshRevokedAt ?? null,
                      ...(options.pairingState ? { pairingState: options.pairingState } : {}),
                    },
                  ],
                },
              },
            }),
      },
      include: { tokens: true },
    });
    return { grant, access, refresh };
  }

  it('US1.1 reports active connections for all three transports on /auth/me and /agent-connections', async () => {
    for (const transport of ['mcp_oauth', 'pairing_code', 'connection_link'] as const) {
      const user = await signIn(t, uniqueEmail(transport));
      const empty = await http()
        .get('/auth/me')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);
      expect(empty.body.aiGate).toEqual({ connected: false, activeGrantCount: 0 });
      expect(empty.body.reviewExemptRoomIds).toEqual([]);
      expect(
        (
          await http()
            .get('/agent-connections')
            .set('Authorization', `Bearer ${user.token}`)
            .expect(200)
        ).body,
      ).toEqual([]);

      const { access } = await fixtureGrant(user.userId, transport);
      const me = await http()
        .get('/auth/me')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);
      expect(me.body).toMatchObject({
        id: user.userId,
        displayName: null,
        email: user.email,
        csrf_token: expect.any(String),
        csrf: expect.any(String),
        aiGate: { connected: true, activeGrantCount: 1 },
        reviewExemptRoomIds: [],
      });
      expect(Object.keys(me.body).sort()).toEqual(
        [
          'aiGate',
          'csrf',
          'csrf_token',
          'displayName',
          'email',
          'id',
          'reviewExemptRoomIds',
        ].sort(),
      );
      const list = await http()
        .get('/agent-connections')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);
      expect(list.body).toEqual([
        expect.objectContaining({
          transport,
          active: true,
          status: 'active',
        }),
      ]);
      expect(JSON.stringify(list.body)).not.toContain(access);
    }
  });

  it('US1.2 excludes OAuth clients, unexchanged codes/links, read-only approvals and history-only rows', async () => {
    const user = await signIn(t, uniqueEmail('excluded'));
    // OAuthClient and a client-only registration do not count.
    await http()
      .post('/oauth/register')
      .send({
        client_name: '시험 에이전트',
        redirect_uris: ['http://127.0.0.1:33418/callback'],
        token_endpoint_auth_method: 'none',
      })
      .expect(201);
    // A grant with an unexchanged OAuth code has no tokens.
    const client = await prisma.oAuthClient.findFirstOrThrow({ where: { name: '시험 에이전트' } });
    await prisma.agentGrant.create({
      data: {
        userId: user.userId,
        clientId: client.id,
        provider: 'claude',
        transport: 'mcp_oauth',
        scopes: [...SUPPORTED_SCOPES],
        codes: {
          create: {
            codeHash: sha256(randomSecret()),
            codeChallenge: pkceChallenge(),
            redirectUri: 'http://127.0.0.1:33418/callback',
            resource: mcpResource(),
            expiresAt: new Date(clock.now().getTime() + 60_000),
          },
        },
      },
    });
    // An unexchanged room link and a read-only approval have no grant.
    const room = await makeRoom(user.userId);
    await prisma.connectionLink.createMany({
      data: [
        {
          userId: user.userId,
          roomId: room.id,
          secretHash: sha256(randomSecret()),
          expiresAt: new Date(clock.now().getTime() + 60_000),
          status: 'issued',
        },
        {
          userId: user.userId,
          roomId: room.id,
          expiresAt: new Date(clock.now().getTime() + 60_000),
          status: 'read_only_approved',
          tier: 'read_only',
        },
      ],
    });
    await prisma.agentConnectionEvent.create({
      data: { ownerId: user.userId, kind: 'code_issued', provider: 'claude' },
    });
    const me = await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200);
    expect(me.body.aiGate).toEqual({ connected: false, activeGrantCount: 0 });
    expect(
      (
        await http()
          .get('/agent-connections')
          .set('Authorization', `Bearer ${user.token}`)
          .expect(200)
      ).body,
    ).toEqual([]);
  });

  it('US1.3/US1.4 evaluates refresh, expiry boundaries, supersession, revocation and link blocks', async () => {
    const user = await signIn(t, uniqueEmail('expiry'));
    const now = clock.now();
    const past = new Date(now.getTime() - 1);
    const atNow = new Date(now.getTime());
    const { grant } = await fixtureGrant(user.userId, 'pairing_code', {
      accessExpiresAt: atNow,
      refreshExpiresAt: new Date(now.getTime() + 60_000),
      pairingRefreshExpiresAt: new Date(now.getTime() + 60_000),
    });
    // Access expires exactly at now, but the refresh token is still inside both windows.
    let me = await http().get('/auth/me').set('Authorization', `Bearer ${user.token}`);
    expect(me.body.aiGate).toEqual({ connected: true, activeGrantCount: 1 });
    let list = await http().get('/agent-connections').set('Authorization', `Bearer ${user.token}`);
    expect(list.body[0]).toMatchObject({ active: true, status: 'active' });

    // pairingRefreshExpiresAt null makes a pairing refresh unusable.
    await prisma.agentGrant.update({
      where: { id: grant.id },
      data: { pairingRefreshExpiresAt: null },
    });
    me = await http().get('/auth/me').set('Authorization', `Bearer ${user.token}`);
    expect(me.body.aiGate).toEqual({ connected: false, activeGrantCount: 0 });
    list = await http().get('/agent-connections').set('Authorization', `Bearer ${user.token}`);
    expect(list.body[0]).toMatchObject({ active: false, status: 'expired' });

    // Natural expiry preserves rows.
    await prisma.agentGrant.update({
      where: { id: grant.id },
      data: { pairingRefreshExpiresAt: past },
    });
    expect(await prisma.agentGrant.count({ where: { id: grant.id } })).toBe(1);
    expect(await prisma.oAuthToken.count({ where: { grantId: grant.id } })).toBe(2);

    // A superseded-only token set is reported as revoked.
    await prisma.oAuthToken.updateMany({
      where: { grantId: grant.id },
      data: { pairingState: 'superseded' },
    });
    list = await http().get('/agent-connections').set('Authorization', `Bearer ${user.token}`);
    expect(list.body[0]).toMatchObject({ active: false, status: 'revoked' });

    // A revoked connection link blocks an otherwise valid connection_link grant.
    const linkUser = await signIn(t, uniqueEmail('link-blocked'));
    const blocked = await fixtureGrant(linkUser.userId, 'connection_link');
    const room = await makeRoom(linkUser.userId);
    await prisma.connectionLink.create({
      data: {
        userId: linkUser.userId,
        roomId: room.id,
        grantId: blocked.grant.id,
        expiresAt: new Date(clock.now().getTime() + 60_000),
        status: 'revoked',
        revokedAt: clock.now(),
      },
    });
    me = await http().get('/auth/me').set('Authorization', `Bearer ${linkUser.token}`);
    expect(me.body.aiGate.connected).toBe(false);
    list = await http().get('/agent-connections').set('Authorization', `Bearer ${linkUser.token}`);
    expect(list.body[0]).toMatchObject({ active: false, status: 'revoked' });
  });

  it('US1.6 emits ai.connection.changed only to the owner user socket', async () => {
    const a = await signIn(t, uniqueEmail('event-a'), '가나');
    const b = await signIn(t, uniqueEmail('event-b'), '다라');
    const socketA = await connectSocket(t.url, a.token);
    const socketB = await connectSocket(t.url, b.token);
    try {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const bEvents = collect<unknown>(socketB, 'ai.connection.changed');
      const s = await session(a.token);
      const issued = await s.post('/pair/codes', { provider: 'pickle' }).expect(201);
      const connected = nextEvent<{
        aiGate: { connected: boolean; activeGrantCount: number };
        changedAt: string;
      }>(socketA, 'ai.connection.changed');
      await http().post('/pair/exchange').send({ code: issued.body.code }).expect(200);
      const event = await connected;
      expect(event.aiGate).toEqual({ connected: true, activeGrantCount: 1 });
      expect(Number.isFinite(Date.parse(event.changedAt))).toBe(true);
      expect(Object.keys(event).sort()).toEqual(['aiGate', 'changedAt']);

      const grant = await prisma.agentGrant.findUniqueOrThrow({ where: { userId: a.userId } });
      const disconnected = nextEvent<{ aiGate: { connected: boolean; activeGrantCount: number } }>(
        socketA,
        'ai.connection.changed',
      );
      await s.delete(`/agent-connections/${grant.id}`).expect(204);
      expect((await disconnected).aiGate).toEqual({ connected: false, activeGrantCount: 0 });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(bEvents).toEqual([]);
    } finally {
      socketA.close();
      socketB.close();
    }
  });

  it('US4.3/US4.6 blocks all human HTTP writes with the fixed error and no side effects', async () => {
    const owner = await signInConnected(t, uniqueEmail('matrix-owner'), '주인');
    const user = await signIn(t, uniqueEmail('matrix-user'), '미연결');
    const room = await makeRoom(owner.userId, '매트릭스 방', [owner.userId, user.userId]);
    const foreign = await makeRoom(owner.userId, '남의 방', [owner.userId]);
    const now = clock.now();
    const requestRow = await prisma.schedulingRequest.create({
      data: {
        roomId: room.id,
        requesterId: owner.userId,
        title: '합성 약속',
        dateFrom: '2026-12-24',
        dateTo: '2026-12-25',
        durationMinutes: 60,
        timeZone: 'Asia/Seoul',
        status: 'voting',
      },
    });
    const candidate = await prisma.requestCandidate.create({
      data: {
        requestId: requestRow.id,
        rank: 0,
        start: '2026-12-24T18:00:00+09:00',
        end: '2026-12-24T19:00:00+09:00',
        free: [],
        tentative: [],
        unavailable: [],
        unknown: [],
      },
    });
    const approval = await prisma.approval.create({
      data: {
        ownerId: user.userId,
        roomId: room.id,
        kind: 'calendar.add',
        summary: '합성 승인',
        requestId: requestRow.id,
        candidateId: candidate.id,
        createdAt: now,
        expiresAt: new Date(now.getTime() + 60_000),
      },
    });
    const hold = await prisma.heldMessage.create({
      data: {
        roomId: room.id,
        ownerId: user.userId,
        authorKind: 'agent',
        text: '보류 메시지',
        findings: [],
        createdAt: now,
        expiresAt: new Date(now.getTime() + 60_000),
      },
    });
    await prisma.room.update({
      where: { id: room.id },
      data: { ownerId: user.userId, fullRoomForbidden: true, forbiddenById: owner.userId },
    });
    const snapshot = async () => ({
      rooms: await prisma.room.count(),
      requests: await prisma.schedulingRequest.count(),
      votes: await prisma.requestVote.count(),
      approvals: await prisma.approval.count(),
      held: await prisma.heldMessage.count(),
      cards: await prisma.delegationCard.count(),
      bindings: await prisma.agentRoomBinding.count(),
      members: await prisma.roomMember.count(),
    });
    const before = await snapshot();
    const s = await session(user.token);
    const expiresAt = new Date(clock.now().getTime() + 30 * 60_000).toISOString();
    const checks: [string, request.Test][] = [
      ['create room', s.post('/rooms', { name: '새 방' })],
      ['join room', s.post('/rooms/join', { invite_code: foreign.inviteCode })],
      [
        'create request',
        s.post(`/rooms/${room.id}/requests`, {
          title: '새 약속',
          date_from: '2026-12-24',
          date_to: '2026-12-25',
          duration_minutes: 60,
          time_zone: 'Asia/Seoul',
        }),
      ],
      ['vote', s.post(`/requests/${requestRow.id}/votes`, { candidate_id: candidate.id })],
      ['clear vote', s.delete(`/requests/${requestRow.id}/votes`)],
      ['confirm', s.post(`/requests/${requestRow.id}/confirm`, { candidate_id: candidate.id })],
      ['cancel', s.post(`/requests/${requestRow.id}/cancel`, {})],
      ['rerequest approval', s.post(`/requests/${requestRow.id}/approval`, {})],
      ['approve approval', s.post(`/approvals/${approval.id}/approve`, {})],
      [
        'propose delegation',
        s.post(`/vote-delegations/rooms/${room.id}`, {
          requestId: requestRow.id,
          candidateId: candidate.id,
          expiresAt,
        }),
      ],
      [
        'decide delegation',
        s.post(`/vote-delegations/rooms/${room.id}/missing/decision`, { approve: true }),
      ],
      ['execute delegation', s.post(`/vote-delegations/rooms/${room.id}/missing/execute`, {})],
      ['save card', s.put(`/rooms/${room.id}/cards/mine`, { remember: [{ text: '카드' }] })],
      ['enable ai access', s.put(`/rooms/${room.id}/ai-access`, { allowed: true })],
      ['approve held', s.post(`/rooms/${room.id}/held/${hold.id}/approve`, {})],
      ['revise held', s.post(`/rooms/${room.id}/held/${hold.id}/revise`, { text: '수정' })],
      ['widen privacy', s.post(`/rooms/${room.id}/privacy`, { scope: 'full_room', consent: true })],
      ['widen policy', s.post(`/rooms/${room.id}/policy`, { fullRoomForbidden: false })],
    ];
    for (const [name, pending] of checks) {
      const res = await pending;
      expect(res.status, name).toBe(403);
      expect(res.body, name).toEqual(GATE_ERROR);
    }
    expect(await snapshot()).toEqual(before);

    // Account gate alone (no room binding) is enough for human writes.
    await seedActiveConnection(t, user.userId);
    expect(await prisma.agentRoomBinding.count({ where: { userId: user.userId } })).toBe(0);
    await s.post('/rooms', { name: '사람 방' }).expect(201);
    await s.post('/rooms/join', { invite_code: foreign.inviteCode }).expect(200);
    await s
      .post(`/rooms/${room.id}/requests`, {
        title: '사람 약속',
        date_from: '2026-12-24',
        date_to: '2026-12-25',
        duration_minutes: 60,
        time_zone: 'Asia/Seoul',
      })
      .expect(201);
    await s.put(`/rooms/${room.id}/cards/mine`, { remember: [{ text: '카드' }] }).expect(204);
    // Held approval is a human write too: account gate only, still no room binding.
    await s.post(`/rooms/${room.id}/held/${hold.id}/approve`, {}).expect(200);
    await s
      .post(`/rooms/${room.id}/privacy`, {
        levels: { time: 'none', location: 'none', budget: 'none', food: 'none' },
      })
      .expect(200);
  });

  it('US4.2 allows safe actions while disconnected and keeps data until intentionally deleted', async () => {
    const user = await signIn(t, uniqueEmail('safe'), '안전');
    const room = await makeRoom(user.userId, '안전 방', [user.userId]);
    const other = await makeRoom(user.userId, '나갈 방', [user.userId]);
    const now = clock.now();
    const held = await prisma.heldMessage.create({
      data: {
        roomId: room.id,
        ownerId: user.userId,
        authorKind: 'agent',
        text: '보류',
        findings: [],
        createdAt: now,
        expiresAt: new Date(now.getTime() + 60_000),
      },
    });
    const approval = await prisma.approval.create({
      data: {
        ownerId: user.userId,
        roomId: room.id,
        kind: 'calendar.add',
        summary: '승인',
        createdAt: now,
        expiresAt: new Date(now.getTime() + 60_000),
      },
    });
    const item = await prisma.memoryItem.create({
      data: {
        ownerId: user.userId,
        category: 'food',
        content: '싫어하는 음식',
        publicField: 'none',
        fieldLevel: 'none',
        source: 'manual',
      },
    });
    const audit = await prisma.memoryAuditEntry.create({
      data: {
        ownerId: user.userId,
        entityType: 'memory_item',
        entityId: item.id,
        action: 'create',
        result: 'applied',
      },
    });
    await prisma.delegationCard.create({
      data: {
        roomId: room.id,
        userId: user.userId,
        publicPart: {},
        privatePart: {},
        manualPublicPart: { remember: [{ text: '카드' }] },
        manualPrivatePart: {},
        manualOwnerId: user.userId,
        manualVersion: randomSecret(8),
      },
    });
    const s = await session(user.token);
    // Narrowing and safe controls work without an AI connection.
    const narrow = await s.post(`/rooms/${room.id}/privacy`, {
      levels: { time: 'none', location: 'none', budget: 'none', food: 'none' },
    });
    expect(narrow.status, JSON.stringify(narrow.body)).toBe(200);
    await s.post(`/rooms/${room.id}/policy`, { fullRoomForbidden: true }).expect(200);
    const widening = await s.post(`/rooms/${room.id}/policy`, { fullRoomForbidden: false });
    expect(widening.status).toBe(403);
    expect(widening.body).toEqual(GATE_ERROR);
    await s.post(`/rooms/${room.id}/held/${held.id}/reject`, {}).expect(204);
    await s.post(`/approvals/${approval.id}/reject`, {}).expect(200);
    await s.delete(`/memory/items/${item.id}`).expect(204);
    await s.delete(`/memory/audit/${audit.id}`).expect(204);
    await s.delete(`/rooms/${room.id}/cards/mine`).expect(204);
    const off = await s.put(`/rooms/${room.id}/ai-access`, { allowed: false }).expect(200);
    expect(off.body).toMatchObject({ room_id: room.id, allowed: false });
    await s.post('/vote-delegations/revoke', {}).expect(204);
    await s.post(`/rooms/${other.id}/leave`, {}).expect(204);
    expect(
      await prisma.roomMember.count({ where: { roomId: other.id, userId: user.userId } }),
    ).toBe(0);
    expect(await prisma.roomMember.count({ where: { roomId: room.id, userId: user.userId } })).toBe(
      1,
    );
    expect(await prisma.heldMessage.findUniqueOrThrow({ where: { id: held.id } })).toMatchObject({
      status: 'rejected',
      text: null,
    });
    await s.post('/auth/sign-out', {}).expect(204);
  });

  it('US4.4 rejects socket message.send and mention.retry while allowing reads and status', async () => {
    const owner = await signInConnected(t, uniqueEmail('socket-owner'), '주인');
    const user = await signIn(t, uniqueEmail('socket-user'), '미연결');
    const room = await makeRoom(owner.userId, '소켓 방', [owner.userId, user.userId]);
    const socket = await connectChat(t.url, user.token);
    try {
      const pong = await emitAck<{ at: string }>(socket, 'ping', {});
      expect(typeof pong.at).toBe('string');
      const history = await emitAck<{ ok: boolean }>(socket, 'message.history', {
        room_id: room.id,
        limit: 20,
      });
      expect(history.ok).toBe(true);
      const sent = await emitAck<unknown>(socket, 'message.send', {
        room_id: room.id,
        text: '연결 없이 보내기',
        client_id: 'c1',
        mentions: [],
      });
      expect(sent).toEqual({
        ok: false,
        error: {
          code: 'ai_connection_required',
          message: AI_CONNECTION_REQUIRED_MESSAGE,
          reconnect_url: '/settings/agents/connect',
        },
      });
      const retry = await emitAck<unknown>(socket, 'mention.retry', {
        roomId: room.id,
        requestId: 'missing',
        ownerId: owner.userId,
      });
      expect(retry).toEqual(sent);
      expect(await prisma.message.count({ where: { roomId: room.id } })).toBe(0);
    } finally {
      socket.close();
    }

    // With only the account gate (still no binding), a human socket message is allowed.
    await seedActiveConnection(t, user.userId);
    const connected = await connectChat(t.url, user.token);
    try {
      const sent = await emitAck<{ ok: boolean }>(connected, 'message.send', {
        room_id: room.id,
        text: '연결 후 보내기',
        client_id: 'c2',
        mentions: [],
      });
      expect(sent.ok).toBe(true);
      expect(await prisma.message.count({ where: { roomId: room.id } })).toBe(1);
    } finally {
      connected.close();
    }
  });

  it('US2.1/US2.2 claims an account-level link with zero bindings, then grants only the chosen room', async () => {
    const user = await signIn(t, uniqueEmail('roomless'), '방없음');
    const s = await session(user.token);
    const issued = await s.post('/pair/links', { room_id: null }).expect(201);
    expect(issued.body.room_id).toBeNull();
    expect(issued.body.link).toMatch(/^https:\/\/dadeul\.app\/join\?token=/);
    const token = new URL(issued.body.link).searchParams.get('token') as string;
    const exchanged = await http()
      .post('/join/exchange')
      .send({ token, provider: 'dots' })
      .expect(200);
    await s
      .post(`/pair/links/${exchanged.body.request_id}/decision`, {
        approve: true,
        user_code: exchanged.body.user_code,
      })
      .expect(200);
    const claimed = await http()
      .post('/join/claim')
      .send({ claim_key: exchanged.body.claim_key })
      .expect(200);
    expect(claimed.body.room_id).toBeNull();
    const grant = await prisma.agentGrant.findUniqueOrThrow({ where: { userId: user.userId } });
    expect(grant).toMatchObject({
      transport: 'connection_link',
      provider: 'dots',
      roomId: null,
    });
    expect(await prisma.agentRoomBinding.count({ where: { userId: user.userId } })).toBe(0);
    const me = await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200);
    expect(me.body.aiGate).toEqual({ connected: true, activeGrantCount: 1 });
    const access = claimed.body.access_token as string;
    const agent = (path: string) => http().get(path).set('Authorization', `Bearer ${access}`);

    const roomA = await makeRoom(user.userId, 'A 방', [user.userId]);
    const roomB = await makeRoom(user.userId, 'B 방', [user.userId]);
    expect((await s.get(`/rooms/${roomA.id}/ai-access`).expect(200)).body).toEqual({
      room_id: roomA.id,
      allowed: false,
      questions_from: null,
    });
    expect((await agent(`/agent/rooms/${roomA.id}/messages`).expect(404)).body).toEqual({
      error: 'not_found',
    });
    await agent('/agent/events?wait=0').expect(404);
    await s.put(`/rooms/${roomA.id}/ai-access`, { allowed: true }).expect(200, {
      room_id: roomA.id,
      allowed: true,
      questions_from: null,
    });
    expect(
      await prisma.agentRoomBinding.findFirst({
        where: { grantId: grant.id, roomId: roomA.id, revokedAt: null },
      }),
    ).not.toBeNull();
    const rooms = await agent('/agent/rooms').expect(200);
    expect(rooms.body.rooms.map((r: { room_id: string }) => r.room_id)).toEqual([roomA.id]);
    await agent(`/agent/rooms/${roomA.id}/messages`).expect(200);
    await agent(`/agent/rooms/${roomB.id}/messages`).expect(404);
    await agent('/agent/events?wait=0').expect(200);
    await agent(`/agent/events?wait=0&room_id=${roomB.id}`).expect(404);

    // A legacy grant.roomId pointer is never a fallback for AI room access.
    await prisma.agentGrant.update({ where: { id: grant.id }, data: { roomId: roomB.id } });
    await agent(`/agent/rooms/${roomB.id}/messages`).expect(404);
    const off = await s.put(`/rooms/${roomA.id}/ai-access`, { allowed: false }).expect(200);
    expect(off.body).toEqual({
      room_id: roomA.id,
      allowed: false,
      questions_from: expect.any(String),
    });
    await agent(`/agent/rooms/${roomA.id}/messages`).expect(404);
    expect(
      await prisma.agentRoomBinding.count({ where: { userId: user.userId, roomId: roomA.id } }),
    ).toBe(0);
    expect(await prisma.agentGrant.count({ where: { id: grant.id } })).toBe(1);
    expect(await prisma.oAuthToken.count({ where: { grantId: grant.id } })).toBeGreaterThan(0);
    const refreshed = await http()
      .post('/pair/refresh')
      .send({ refresh_token: claimed.body.refresh_token })
      .expect(200);
    await http()
      .get(`/agent/rooms/${roomA.id}/messages`)
      .set('Authorization', `Bearer ${refreshed.body.access_token}`)
      .expect(404);
  });

  it('US2.3 leaving cancels the room link and binding, clears legacy roomId and keeps the account grant', async () => {
    const user = await signIn(t, uniqueEmail('leave'), '나가기');
    await seedActiveConnection(t, user.userId);
    const room = await makeRoom(user.userId, '나갈 방', [user.userId]);
    const keep = await makeRoom(user.userId, '남을 방', [user.userId]);
    const s = await session(user.token);
    await s.put(`/rooms/${room.id}/ai-access`, { allowed: true }).expect(200);
    await s.put(`/rooms/${keep.id}/ai-access`, { allowed: true }).expect(200);
    const grant = await prisma.agentGrant.findUniqueOrThrow({ where: { userId: user.userId } });
    await prisma.agentGrant.update({ where: { id: grant.id }, data: { roomId: room.id } });
    const pending = await s.post('/pair/links', { room_id: room.id }).expect(201);
    await s.post(`/rooms/${room.id}/leave`, {}).expect(204);
    expect(
      await prisma.agentRoomBinding.count({
        where: { userId: user.userId, roomId: room.id, revokedAt: null },
      }),
    ).toBe(0);
    expect(
      await prisma.agentRoomBinding.count({
        where: { userId: user.userId, roomId: keep.id, revokedAt: null },
      }),
    ).toBe(1);
    expect(
      await prisma.connectionLink.findUniqueOrThrow({ where: { id: pending.body.request_id } }),
    ).toMatchObject({ status: 'revoked' });
    const after = await prisma.agentGrant.findUniqueOrThrow({ where: { userId: user.userId } });
    expect(after.roomId).toBeNull();
    expect(await prisma.oAuthToken.count({ where: { grantId: after.id } })).toBeGreaterThan(0);
    const me = await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200);
    expect(me.body.aiGate).toEqual({ connected: true, activeGrantCount: 1 });
  });

  it('US4.8 stops automatic proxy replies without an active connection and explicit room binding', async () => {
    const owner = await signIn(t, uniqueEmail('reply-owner'), '주인');
    const member = await signIn(t, uniqueEmail('reply-member'), '구성원');
    const room = await makeRoom(owner.userId, '자동 방', [owner.userId, member.userId]);
    const source = await prisma.message.create({
      data: {
        roomId: room.id,
        userId: owner.userId,
        authorKind: 'human',
        kind: 'chat',
        text: '@구성원 한국 시간 2026-12-26 18:00부터 19:00까지 돼?',
        mentions: [member.userId],
      },
    });
    const input = { roomId: room.id, ownerId: member.userId, sourceId: source.id };
    expect(
      await prisma.$transaction((tx) => directSituationReplyContext(tx, input, clock.now())),
    ).toBeNull();
    const { grant } = await fixtureGrant(member.userId, 'pairing_code');
    expect(
      await prisma.$transaction((tx) => directSituationReplyContext(tx, input, clock.now())),
    ).toBeNull();
    await bindRoomsForUser(t, member.userId, [room.id], grant.id);
    // Without a qualifying card the context is still null; the point is that the missing
    // binding path had already stopped before any rule/model/audit work.
    expect(
      await prisma.$transaction((tx) => directSituationReplyContext(tx, input, clock.now())),
    ).toBeNull();

    const another = await signIn(t, uniqueEmail('no-binding'), '바인딩없음');
    const anotherRoom = await makeRoom(owner.userId, '바인딩 방', [owner.userId, another.userId]);
    await fixtureGrant(another.userId, 'pairing_code');
    const result = await t.app.get(MessagesService).post({
      roomId: anotherRoom.id,
      userId: another.userId,
      authorKind: 'proxy',
      text: '연결은 있지만 이 방 허용이 없어요',
    });
    expect(result).toEqual({ status: 'denied', reason: 'connection_changed' });
    expect(await prisma.message.count({ where: { roomId: anotherRoom.id } })).toBe(0);
    expect(
      await prisma.agentAuditEntry.count({
        where: { ownerId: another.userId, roomId: anotherRoom.id },
      }),
    ).toBe(0);
  });

  it('US5.1/US5.2 limits the directory review exception to the synthetic session and designated room', async () => {
    const user = await signIn(t, uniqueEmail('review'), '심사');
    const designated = await makeRoom(user.userId, '심사 방', [user.userId]);
    const other = await makeRoom(user.userId, '다른 방', [user.userId]);
    vi.stubEnv('REVIEW_USER_ID', user.userId);
    vi.stubEnv('REVIEW_ROOM_ID', designated.id);
    const sessions = t.app.get(SessionService);
    const review = await sessions.create(user.userId, 'claude');
    const wrongPortal = await sessions.create(user.userId, 'chatgpt');
    const normal = await session(user.token);
    const reviewSession = await session(review.token);
    const wrongSession = await session(wrongPortal.token);

    const reviewMe = await reviewSession.get('/auth/me').expect(200);
    expect(reviewMe.body.reviewExemptRoomIds).toEqual([designated.id]);
    expect(reviewMe.body.aiGate).toEqual({ connected: false, activeGrantCount: 0 });
    const normalMe = await normal.get('/auth/me').expect(200);
    expect(normalMe.body.reviewExemptRoomIds).toEqual([]);
    const wrongPortalMe = await wrongSession.get('/auth/me').expect(200);
    expect(wrongPortalMe.body.reviewExemptRoomIds).toEqual([]);

    await reviewSession
      .put(`/rooms/${designated.id}/ai-access`, { allowed: true })
      .expect(200, { room_id: designated.id, allowed: true, questions_from: null });
    const normalRes = await normal.put(`/rooms/${designated.id}/ai-access`, {
      allowed: true,
    });
    expect(normalRes.status).toBe(403);
    expect(normalRes.body).toEqual(GATE_ERROR);
    const outside = await reviewSession.put(`/rooms/${other.id}/ai-access`, { allowed: true });
    expect(outside.status).toBe(403);
    expect(outside.body).toEqual(GATE_ERROR);
    const portalMismatch = await wrongSession.put(`/rooms/${designated.id}/ai-access`, {
      allowed: true,
    });
    expect(portalMismatch.status).toBe(403);
    expect(portalMismatch.body).toEqual(GATE_ERROR);
    const normalSession = await session(user.token);
    const bypass = await http()
      .put(`/rooms/${designated.id}/ai-access?review=1`)
      .set('Authorization', `Bearer ${user.token}`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', 'bad')
      .set('X-Review-Portal', 'claude')
      .send({ allowed: true });
    expect(bypass.status).toBe(403);
    void normalSession;
    await http()
      .put(`/rooms/${designated.id}/ai-access`)
      .set('Authorization', `Bearer ${designated.id}`)
      .send({ allowed: true })
      .expect(401);

    // Review session can write in the designated room through the socket gate.
    const socket = await connectChat(t.url, review.token);
    try {
      const sent = await emitAck<{ ok: boolean }>(socket, 'message.send', {
        room_id: designated.id,
        text: '심사 메시지',
        client_id: 'review-1',
        mentions: [],
      });
      expect(sent.ok).toBe(true);
    } finally {
      socket.close();
    }
    const deniedSocket = await connectChat(t.url, wrongPortal.token);
    try {
      const sent = await emitAck<unknown>(deniedSocket, 'message.send', {
        room_id: designated.id,
        text: '다른 포털',
        client_id: 'review-2',
        mentions: [],
      });
      expect(sent).toMatchObject({ ok: false, error: { code: 'ai_connection_required' } });
    } finally {
      deniedSocket.close();
    }
  });

  it('US1.4 rotation history does not turn a natural expiry into revoked; binding survives renewal', async () => {
    const user = await signIn(t, uniqueEmail('rotation-expiry'), '회전');
    const room = await makeRoom(user.userId, '회전 방', [user.userId]);
    const { grant, access } = await fixtureGrant(user.userId, 'pairing_code');
    await bindRoomsForUser(t, user.userId, [room.id], grant.id);
    const past = new Date(clock.now().getTime() - 60_000);
    await prisma.oAuthToken.createMany({
      data: [
        {
          tokenHash: sha256(randomSecret()),
          grantId: grant.id,
          kind: 'access',
          familyId: randomSecret(12),
          resource: mcpResource(),
          expiresAt: past,
          revokedAt: past,
        },
        {
          tokenHash: sha256(randomSecret()),
          grantId: grant.id,
          kind: 'refresh',
          familyId: randomSecret(12),
          resource: mcpResource(),
          expiresAt: past,
          revokedAt: past,
        },
      ],
    });
    await prisma.oAuthToken.updateMany({
      where: { grantId: grant.id, revokedAt: null },
      data: { expiresAt: past },
    });
    await prisma.agentGrant.update({
      where: { id: grant.id },
      data: { pairingRefreshExpiresAt: past },
    });
    const list = await http()
      .get('/agent-connections')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200);
    expect(list.body[0]).toMatchObject({ active: false, status: 'expired' });
    expect(
      await prisma.agentRoomBinding.count({
        where: { grantId: grant.id, roomId: room.id, revokedAt: null },
      }),
    ).toBe(1);
    await http()
      .get(`/agent/rooms/${room.id}/messages`)
      .set('Authorization', `Bearer ${access}`)
      .expect(401);
    // A refresh/renewal of the current pair restores access without recreating the binding.
    const future = new Date(clock.now().getTime() + 60 * 60 * 1000);
    await prisma.oAuthToken.updateMany({
      where: { grantId: grant.id, revokedAt: null },
      data: { expiresAt: future },
    });
    await prisma.agentGrant.update({
      where: { id: grant.id },
      data: { pairingRefreshExpiresAt: future },
    });
    const me = await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200);
    expect(me.body.aiGate).toEqual({ connected: true, activeGrantCount: 1 });
    const renewed = await http()
      .get('/agent-connections')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200);
    expect(renewed.body[0]).toMatchObject({ active: true, status: 'active' });
    await http()
      .get(`/agent/rooms/${room.id}/messages`)
      .set('Authorization', `Bearer ${access}`)
      .expect(200);
  });

  it('US2.9/US4.2 oauth revoke cancels pending links atomically with the grant', async () => {
    const user = await signIn(t, uniqueEmail('oauth-revoke'), '철회');
    const room = await makeRoom(user.userId, '철회 방', [user.userId]);
    const { grant, access } = await fixtureGrant(user.userId, 'pairing_code');
    await bindRoomsForUser(t, user.userId, [room.id], grant.id);
    const s = await session(user.token);
    const pending = await s.post('/pair/links', { room_id: room.id }).expect(201);
    await http().post('/oauth/revoke').type('form').send({ token: access }).expect(200);
    const link = await prisma.connectionLink.findUniqueOrThrow({
      where: { id: pending.body.request_id },
    });
    expect(link).toMatchObject({ status: 'revoked' });
    expect(link.revokedAt).not.toBeNull();
    expect(await prisma.agentGrant.count({ where: { id: grant.id } })).toBe(0);
    expect(await prisma.oAuthToken.count({ where: { grantId: grant.id } })).toBe(0);
    expect(
      await prisma.agentRoomBinding.count({ where: { grantId: grant.id, roomId: room.id } }),
    ).toBe(0);
    const events = await prisma.agentConnectionEvent.findMany({
      where: { ownerId: user.userId, requestId: pending.body.request_id },
      orderBy: { createdAt: 'asc' },
    });
    expect(
      events.some((event) => event.kind === 'link_cancelled' && event.reason === 'revoked'),
    ).toBe(true);
  });

  it('US4.6 card, vote, respond and mention.retry fail closed when binding/connection races a revoke', async () => {
    const owner = await signIn(t, uniqueEmail('race-owner'), '경합');
    const room = await makeRoom(owner.userId, '경합 방', [owner.userId]);
    const { grant } = await fixtureGrant(owner.userId, 'pairing_code');
    await bindRoomsForUser(t, owner.userId, [room.id], grant.id);
    const s = await session(owner.token);
    const cards = t.app.get(CardsService);
    const scheduling = t.app.get(SchedulingService);
    const gate = t.app.get(PersonalAiGateService);
    const cardInput = {
      room_id: room.id,
      card: {
        room_id: room.id,
        valid_until: new Date(clock.now().getTime() + 86_400_000).toISOString(),
        availability: [
          {
            start: '2026-12-26T18:00:00+09:00',
            end: '2026-12-26T20:00:00+09:00',
            status: 'free' as const,
          },
        ],
      },
    };
    // Card update after allowed:false (binding gone) must not store or audit.
    await s.put(`/rooms/${room.id}/ai-access`, { allowed: false }).expect(200);
    await expect(cards.update(owner.userId, cardInput, grant.id)).rejects.toBeInstanceOf(
      AiConnectionRequiredException,
    );
    expect(
      await prisma.delegationCard.count({ where: { roomId: room.id, userId: owner.userId } }),
    ).toBe(0);

    // Restore the binding and build a voting card so the AI vote/respond prechecks can pass.
    await bindRoomsForUser(t, owner.userId, [room.id], grant.id);
    const start = new Date(clock.now().getTime() + 60 * 60_000).toISOString();
    const end = new Date(clock.now().getTime() + 2 * 60 * 60_000).toISOString();
    const card = await cards.update(
      owner.userId,
      {
        room_id: room.id,
        card: {
          room_id: room.id,
          valid_until: new Date(clock.now().getTime() + 3 * 60 * 60_000).toISOString(),
          availability: [{ start, end, status: 'free' }],
          busy_reasons: [],
          food: { like: [], avoid: [] },
          standing_rules: [],
        },
      },
      grant.id,
    );
    expect(card.ok).toBe(true);
    const request = await prisma.schedulingRequest.create({
      data: {
        roomId: room.id,
        requesterId: owner.userId,
        title: '경합 약속',
        dateFrom: start.slice(0, 10),
        dateTo: end.slice(0, 10),
        durationMinutes: 60,
        timeZone: 'Asia/Seoul',
        status: 'voting',
      },
    });
    const candidate = await prisma.requestCandidate.create({
      data: {
        requestId: request.id,
        rank: 0,
        start,
        end,
        free: [owner.userId],
        tentative: [],
        unavailable: [],
        unknown: [],
      },
    });
    const original = gate.canAccessAgentRoom.bind(gate);
    for (const action of ['vote', 'respond'] as const) {
      await bindRoomsForUser(t, owner.userId, [room.id], grant.id);
      let calls = 0;
      const spy = vi.spyOn(gate, 'canAccessAgentRoom').mockImplementation(async (...args) => {
        calls += 1;
        const allowed = await original(...args);
        if (calls === 1) {
          await prisma.agentRoomBinding.deleteMany({
            where: { userId: owner.userId, roomId: room.id },
          });
        }
        return allowed;
      });
      try {
        if (action === 'vote') {
          await expect(
            scheduling.agentVote(owner.userId, request.id, candidate.id, 'claude', grant.id),
          ).rejects.toBeInstanceOf(AiConnectionRequiredException);
        } else {
          await expect(
            scheduling.respond(owner.userId, request.id, { available: '저녁' }, grant.id),
          ).rejects.toBeInstanceOf(AiConnectionRequiredException);
        }
      } finally {
        spy.mockRestore();
      }
      expect(await prisma.requestVote.count({ where: { requestId: request.id } })).toBe(0);
      expect(await prisma.requestResponse.count({ where: { requestId: request.id } })).toBe(0);
      expect(
        await prisma.agentAuditEntry.count({
          where: { ownerId: owner.userId, roomId: room.id },
        }),
      ).toBe(1); // only the card_update entry from setup
    }

    // mention.retry of a request that never failed here is refused before any proxy/model
    // execution, in the same words whatever the target owner's connection or binding is.
    const caller = await signInConnected(t, uniqueEmail('retry-caller'), '질문자');
    const target = await signInConnected(t, uniqueEmail('retry-target'), '대상');
    const retryRoom = await makeRoom(caller.userId, '재시도 방', [caller.userId, target.userId]);
    const proxy = t.app.get(ProxyRuntime);
    const proxySpy = vi.spyOn(proxy, 'onHumanMessage');
    const socket = await connectChat(t.url, caller.token);
    try {
      const ack = await emitAck<unknown>(socket, 'mention.retry', {
        roomId: retryRoom.id,
        requestId: 'missing',
        ownerId: target.userId,
      });
      expect(ack).toMatchObject({ ok: false, error: { code: 'forbidden' } });
      expect(proxySpy).not.toHaveBeenCalled();
      expect(await prisma.message.count({ where: { roomId: retryRoom.id } })).toBe(0);
    } finally {
      socket.close();
      proxySpy.mockRestore();
    }
  });

  it('US4.6 mention.retry rechecks requester access and the original target grant through posting', async () => {
    const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const prepareFailure = async (callerToken: string, roomId: string, targetId: string) => {
      const socket = await connectChat(t.url, callerToken);
      const progress: { ownerId?: string; stage?: string; requestId?: string }[] = [];
      socket.on('mention.progress', (payload: (typeof progress)[number]) => progress.push(payload));
      const sent = await emitAck<{ ok: boolean; data?: { id: string } }>(socket, 'message.send', {
        room_id: roomId,
        text: '재시도 준비 질문',
        ai_targets: [targetId],
      });
      expect(sent.ok).toBe(true);
      const requestId = sent.data?.id as string;
      await vi.waitFor(() =>
        expect(progress).toContainEqual(
          expect.objectContaining({ ownerId: targetId, requestId, stage: 'failed' }),
        ),
      );
      return { socket, requestId };
    };

    // Case 1: the requester loses the connection while retrySource is waiting.
    const caller = await signInConnected(t, uniqueEmail('retry-caller'), '질문자');
    const target = await signInConnected(t, uniqueEmail('retry-target'), '대상');
    const room = await makeRoom(caller.userId, '재시도 방', [caller.userId, target.userId]);
    const targetFixture = await fixtureGrant(target.userId, 'pairing_code');
    await bindRoomsForUser(t, target.userId, [room.id], targetFixture.grant.id);
    await prisma.agentGrant.update({
      where: { id: targetFixture.grant.id },
      data: { profile: { name: '보리', face: 1, color: 3 } },
    });
    const first = await prepareFailure(caller.token, room.id, target.userId);
    const rooms = t.app.get(RoomsService);
    const originalRetrySource = rooms.retrySource.bind(rooms);
    let deletedCaller = false;
    const callerSpy = vi.spyOn(rooms, 'retrySource').mockImplementation(async (...args) => {
      const result = await originalRetrySource(...args);
      if (!deletedCaller) {
        deletedCaller = true;
        await prisma.agentGrant.deleteMany({ where: { userId: caller.userId } });
      }
      return result;
    });
    try {
      const before = await prisma.message.count({ where: { roomId: room.id } });
      const ack = await emitAck<{ ok: boolean }>(first.socket, 'mention.retry', {
        roomId: room.id,
        requestId: first.requestId,
        ownerId: target.userId,
      });
      expect(ack.ok).toBe(true);
      await delay(150);
      expect(await prisma.message.count({ where: { roomId: room.id } })).toBe(before);
    } finally {
      callerSpy.mockRestore();
      first.socket.close();
    }

    // Case 2: the target owner's original grant is replaced while retrySource is waiting.
    await seedActiveConnection(t, caller.userId);
    const second = await prepareFailure(caller.token, room.id, target.userId);
    let replaced = false;
    const targetSpy = vi.spyOn(rooms, 'retrySource').mockImplementation(async (...args) => {
      const result = await originalRetrySource(...args);
      if (!replaced) {
        replaced = true;
        const replacement = await fixtureGrant(target.userId, 'pairing_code');
        await bindRoomsForUser(t, target.userId, [room.id], replacement.grant.id);
        await prisma.agentGrant.update({
          where: { id: replacement.grant.id },
          data: { profile: { name: '보리', face: 1, color: 3 } },
        });
      }
      return result;
    });
    try {
      const before = await prisma.message.count({ where: { roomId: room.id } });
      const ack = await emitAck<{ ok: boolean }>(second.socket, 'mention.retry', {
        roomId: room.id,
        requestId: second.requestId,
        ownerId: target.userId,
      });
      expect(ack.ok).toBe(true);
      await delay(150);
      expect(await prisma.message.count({ where: { roomId: room.id } })).toBe(before);
    } finally {
      targetSpy.mockRestore();
      second.socket.close();
    }
  });

  it('US4.6 cards, votes and responses fail when the connection expires while waiting for the room lock', async () => {
    const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const user = await signIn(t, uniqueEmail('lock-expiry'), '대기');
    const room = await makeRoom(user.userId, '대기 방', [user.userId]);
    const cards = t.app.get(CardsService);
    const scheduling = t.app.get(SchedulingService);
    const shortFixture = async () => {
      const now = clock.now();
      const expiry = new Date(now.getTime() + 60_000);
      const result = await fixtureGrant(user.userId, 'pairing_code', {
        accessExpiresAt: expiry,
        refreshExpiresAt: expiry,
        pairingRefreshExpiresAt: expiry,
      });
      await bindRoomsForUser(t, user.userId, [room.id], result.grant.id);
      return result;
    };
    const whileLocked = async <T>(run: () => Promise<T>): Promise<T> => {
      let release!: () => void;
      let locked!: () => void;
      const lockHeld = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const blocker = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${room.id} FOR UPDATE`;
        locked();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      });
      await lockHeld;
      const pending = run();
      await delay(150);
      clock.advance(61_000);
      release();
      await blocker;
      return pending;
    };

    const first = await shortFixture();
    const cardInput = {
      room_id: room.id,
      card: {
        room_id: room.id,
        valid_until: new Date(clock.now().getTime() + 86_400_000).toISOString(),
        availability: [
          {
            start: '2027-01-10T18:00:00+09:00',
            end: '2027-01-10T20:00:00+09:00',
            status: 'free' as const,
          },
        ],
      },
    };
    await expect(
      whileLocked(() => cards.update(user.userId, cardInput, first.grant.id)),
    ).rejects.toBeInstanceOf(AiConnectionRequiredException);
    expect(await prisma.delegationCard.count({ where: { roomId: room.id } })).toBe(0);

    const second = await shortFixture();
    const card = await cards.update(user.userId, cardInput, second.grant.id);
    expect(card.ok).toBe(true);
    const start = new Date(clock.now().getTime() + 60 * 60_000).toISOString();
    const end = new Date(clock.now().getTime() + 2 * 60 * 60_000).toISOString();
    const request = await prisma.schedulingRequest.create({
      data: {
        roomId: room.id,
        requesterId: user.userId,
        title: '대기 약속',
        dateFrom: start.slice(0, 10),
        dateTo: end.slice(0, 10),
        durationMinutes: 60,
        timeZone: 'Asia/Seoul',
        status: 'voting',
      },
    });
    const candidate = await prisma.requestCandidate.create({
      data: {
        requestId: request.id,
        rank: 0,
        start,
        end,
        free: [user.userId],
        tentative: [],
        unavailable: [],
        unknown: [],
      },
    });
    // The card's availability is not needed for a vote refusal via connection expiry.
    await expect(
      whileLocked(() =>
        scheduling.agentVote(user.userId, request.id, candidate.id, 'claude', second.grant.id),
      ),
    ).rejects.toBeInstanceOf(AiConnectionRequiredException);
    expect(await prisma.requestVote.count({ where: { requestId: request.id } })).toBe(0);

    const third = await shortFixture();
    await expect(
      whileLocked(() =>
        scheduling.respond(user.userId, request.id, { available: '저녁' }, third.grant.id),
      ),
    ).rejects.toBeInstanceOf(AiConnectionRequiredException);
    expect(await prisma.requestResponse.count({ where: { requestId: request.id } })).toBe(0);
  });

  it('US4.6 standing-rule approvals and notices skip when caller/target access changes during checkInput', async () => {
    const caller = await signIn(t, uniqueEmail('standing-caller'), '질문자');
    const target = await signIn(t, uniqueEmail('standing-target'), '대상');
    const room = await makeRoom(caller.userId, '상의 방', [caller.userId, target.userId]);
    await seedActiveConnection(t, caller.userId);
    const targetFixture = await fixtureGrant(target.userId, 'pairing_code');
    await bindRoomsForUser(t, target.userId, [room.id], targetFixture.grant.id);
    await prisma.delegationCard.create({
      data: {
        roomId: room.id,
        userId: target.userId,
        publicPart: {},
        privatePart: { standing_rules: ['예약은 주인 확인'] },
        validUntil: new Date(clock.now().getTime() + 86_400_000),
      },
    });
    const messages = t.app.get(MessagesService);
    const proxy = t.app.get(ProxyRuntime);
    const guard = t.app.get(AiGuardService);
    const originalCheck = guard.checkInput.bind(guard);
    const makeQuestion = async () =>
      messages.post({
        roomId: room.id,
        userId: caller.userId,
        authorKind: 'human',
        text: '@대상 2026-12-26 예약할까?',
        mentions: [target.userId],
      });

    // Case 1: requester connection is revoked while checkInput is awaiting.
    const first = await makeQuestion();
    if (first.status !== 'posted') throw new Error('question not posted');
    let triggered = false;
    const spy1 = vi.spyOn(guard, 'checkInput').mockImplementation(async (req) => {
      if (!triggered) {
        triggered = true;
        await prisma.agentGrant.deleteMany({ where: { userId: caller.userId } });
      }
      return originalCheck(req);
    });
    try {
      const beforeMessages = await prisma.message.count({
        where: { roomId: room.id, kind: 'system' },
      });
      const beforeApprovals = await prisma.approval.count({ where: { roomId: room.id } });
      await proxy.onHumanMessage(first.message, () => {}, 'proxy', {
        callerUserId: caller.userId,
        targetGrantId: targetFixture.grant.id,
      });
      expect(await prisma.approval.count({ where: { roomId: room.id } })).toBe(beforeApprovals);
      expect(await prisma.message.count({ where: { roomId: room.id, kind: 'system' } })).toBe(
        beforeMessages,
      );
    } finally {
      spy1.mockRestore();
    }

    // Case 2: the target owner's original grant is replaced and re-bound during checkInput.
    await seedActiveConnection(t, caller.userId);
    const second = await makeQuestion();
    if (second.status !== 'posted') throw new Error('question not posted');
    let replaced = false;
    const spy2 = vi.spyOn(guard, 'checkInput').mockImplementation(async (req) => {
      if (!replaced) {
        replaced = true;
        const next = await fixtureGrant(target.userId, 'pairing_code');
        await bindRoomsForUser(t, target.userId, [room.id], next.grant.id);
      }
      return originalCheck(req);
    });
    try {
      const beforeMessages = await prisma.message.count({
        where: { roomId: room.id, kind: 'system' },
      });
      const beforeApprovals = await prisma.approval.count({ where: { roomId: room.id } });
      await proxy.onHumanMessage(second.message, () => {}, 'proxy', {
        callerUserId: caller.userId,
        targetGrantId: targetFixture.grant.id,
      });
      expect(await prisma.approval.count({ where: { roomId: room.id } })).toBe(beforeApprovals);
      expect(await prisma.message.count({ where: { roomId: room.id, kind: 'system' } })).toBe(
        beforeMessages,
      );
    } finally {
      spy2.mockRestore();
    }
  });

  it('US4.6 human socket messages fail when the connection expires while waiting for the room lock', async () => {
    const user = await signIn(t, uniqueEmail('human-lock'), '대화');
    const room = await makeRoom(user.userId, '대화 방', [user.userId]);
    const now = clock.now();
    const expiry = new Date(now.getTime() + 60_000);
    await fixtureGrant(user.userId, 'pairing_code', {
      accessExpiresAt: expiry,
      refreshExpiresAt: expiry,
      pairingRefreshExpiresAt: expiry,
    });
    const socket = await connectChat(t.url, user.token);
    try {
      let release!: () => void;
      let locked!: () => void;
      const lockHeld = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const blocker = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${room.id} FOR UPDATE`;
        locked();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      });
      await lockHeld;
      const pending = emitAck<unknown>(socket, 'message.send', {
        room_id: room.id,
        text: '락 대기 메시지',
        client_id: 'human-lock-1',
        mentions: [],
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      clock.advance(61_000);
      release();
      await blocker;
      const ack = await pending;
      expect(ack).toEqual({
        ok: false,
        error: {
          code: 'ai_connection_required',
          message: AI_CONNECTION_REQUIRED_MESSAGE,
          reconnect_url: '/settings/agents/connect',
        },
      });
      expect(await prisma.message.count({ where: { roomId: room.id } })).toBe(0);
    } finally {
      socket.close();
    }
  });

  it('US4.1 natural expiry is read-only without deleting membership or data', async () => {
    const user = await signIn(t, uniqueEmail('natural'), '자연');
    const room = await makeRoom(user.userId, '자연 방', [user.userId]);
    const { grant } = await fixtureGrant(user.userId, 'pairing_code');
    await bindRoomsForUser(t, user.userId, [room.id], grant.id);
    await prisma.message.create({
      data: {
        roomId: room.id,
        userId: user.userId,
        authorKind: 'human',
        text: '남는 메시지',
      },
    });
    clock.advance(31 * 24 * 60 * 60 * 1000);
    const me = await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200);
    expect(me.body.aiGate).toEqual({ connected: false, activeGrantCount: 0 });
    expect(await prisma.agentGrant.count({ where: { id: grant.id } })).toBe(1);
    expect(await prisma.oAuthToken.count({ where: { grantId: grant.id } })).toBe(2);
    expect(
      await prisma.agentRoomBinding.count({ where: { grantId: grant.id, roomId: room.id } }),
    ).toBe(1);
    expect(await prisma.roomMember.count({ where: { roomId: room.id, userId: user.userId } })).toBe(
      1,
    );
    await (await session(user.token)).get(`/rooms/${room.id}/messages`).expect(200);
    expect(await prisma.message.count({ where: { roomId: room.id } })).toBe(1);
  });
});

function pkceChallenge(): string {
  return randomSecret(24)
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 43)
    .padEnd(43, 'A');
}
