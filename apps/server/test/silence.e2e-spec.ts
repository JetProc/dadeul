import request from 'supertest';
import { MessagesService } from '../src/chat/messages.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  bindRoomsForUser,
  createTestApp,
  hasDatabase,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';

// All personal data here is made up. Needs a database, like the other e2e specs.

describe.skipIf(!hasDatabase)('unmentioned AI silence (e2e, database, spec 012/017)', () => {
  let t: TestApp;
  let world: Awaited<ReturnType<typeof twoUsersThreeRooms>>;
  const prisma = () => t.app.get(PrismaService);
  const messages = () => t.app.get(MessagesService);

  beforeAll(async () => {
    t = await createTestApp();
    world = await twoUsersThreeRooms(t);
  });
  afterAll(async () => {
    await t.app.close();
  });

  async function freshRoom() {
    const room = await prisma().room.create({
      data: {
        name: '합성 침묵 방',
        inviteCode: `sil-${Math.random().toString(36).slice(2)}`,
        ownerId: world.a.userId,
        members: { create: [{ userId: world.a.userId }, { userId: world.b.userId }] },
      },
    });
    await bindRoomsForUser(t, world.a.userId, [room.id]);
    await bindRoomsForUser(t, world.b.userId, [room.id]);
    return room.id;
  }

  it('denies an unmentioned proxy post without an exception and audits it (012 US3.1)', async () => {
    const roomId = await freshRoom();
    const result = await messages().post({
      roomId,
      userId: world.b.userId,
      authorKind: 'proxy',
      text: '멘션 없이 말해요',
    });
    expect(result).toEqual({ status: 'denied', reason: 'unmentioned_silent' });
    expect(await prisma().message.count({ where: { roomId } })).toBe(0);
    const denied = await prisma().agentAuditEntry.findFirst({
      where: { roomId, ownerId: world.b.userId, kind: 'denied' },
    });
    expect(denied?.snapshot).toMatchObject({ action: 'post', rule: 'unmentioned_silent' });
  });

  it('allows exception ② only while a voting card awaits the owner and counts that post (017 US3.3)', async () => {
    const roomId = await freshRoom();
    const request = await prisma().schedulingRequest.create({
      data: {
        roomId,
        requesterId: world.a.userId,
        title: '합성 약속',
        dateFrom: '2026-12-20',
        dateTo: '2026-12-21',
        durationMinutes: 60,
        timeZone: 'Asia/Seoul',
        status: 'voting',
      },
    });
    const candidate = await prisma().requestCandidate.create({
      data: {
        requestId: request.id,
        rank: 0,
        start: '2026-12-20T18:00:00+09:00',
        end: '2026-12-20T20:00:00+09:00',
        free: [],
        tentative: [],
        unavailable: [],
        unknown: [],
      },
    });
    // A voting card in the room alone is not enough: the post must reference that card.
    const unrelated = await messages().post({
      roomId,
      userId: world.b.userId,
      authorKind: 'proxy',
      text: '투표 카드 확인이 필요해요',
    });
    expect(unrelated).toEqual({ status: 'denied', reason: 'unmentioned_silent' });
    const other = await prisma().schedulingRequest.create({
      data: {
        roomId,
        requesterId: world.a.userId,
        title: '확정된 다른 약속',
        dateFrom: '2026-12-21',
        dateTo: '2026-12-22',
        durationMinutes: 60,
        timeZone: 'Asia/Seoul',
        status: 'confirmed',
      },
    });
    const wrongCard = await messages().post({
      roomId,
      userId: world.b.userId,
      authorKind: 'proxy',
      text: '다른 카드 이야기',
      requestId: other.id,
    });
    expect(wrongCard).toEqual({ status: 'denied', reason: 'unmentioned_silent' });
    // The card can still be referenced: clean it up so only `request` awaits the owner.
    await prisma().schedulingRequest.delete({ where: { id: other.id } });
    const allowed = await messages().post({
      roomId,
      userId: world.b.userId,
      authorKind: 'proxy',
      text: '투표 카드 확인이 필요해요',
      requestId: request.id,
    });
    expect(allowed.status).toBe('posted');
    if (allowed.status !== 'posted') throw new Error('allowed post failed');
    expect(allowed.message.request_id).toBe(request.id);
    await prisma().requestVote.create({
      data: {
        requestId: request.id,
        userId: world.b.userId,
        candidateId: candidate.id,
        votedBy: 'member',
      },
    });
    const blocked = await messages().post({
      roomId,
      userId: world.b.userId,
      authorKind: 'proxy',
      text: '이미 투표했어요',
      requestId: request.id,
    });
    expect(blocked).toEqual({ status: 'denied', reason: 'unmentioned_silent' });
  });

  it('preserves a held proxy exception ② request and rejects it once voted or closed (017 US3.3)', async () => {
    const roomId = await freshRoom();
    const card = await prisma().schedulingRequest.create({
      data: {
        roomId,
        requesterId: world.a.userId,
        title: '보류 투표 약속',
        dateFrom: '2026-12-20',
        dateTo: '2026-12-21',
        durationMinutes: 60,
        timeZone: 'Asia/Seoul',
        status: 'voting',
      },
    });
    const candidate = await prisma().requestCandidate.create({
      data: {
        requestId: card.id,
        rank: 0,
        start: '2026-12-20T18:00:00+09:00',
        end: '2026-12-20T20:00:00+09:00',
        free: [],
        tentative: [],
        unavailable: [],
        unknown: [],
      },
    });
    const now = new Date();
    const makeHold = (text: string) =>
      prisma().heldMessage.create({
        data: {
          roomId,
          ownerId: world.b.userId,
          authorKind: 'proxy',
          kind: 'chat',
          text,
          requestId: card.id,
          createdAt: now,
          expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
        },
      });
    const approve = (id: string) =>
      request(t.app.getHttpServer())
        .post(`/rooms/${roomId}/held/${id}/approve`)
        .set('Authorization', `Bearer ${world.b.token}`);

    const allowed = await approve((await makeHold('투표 카드 확인이 필요해요')).id).expect(200);
    expect(allowed.body.request_id).toBe(card.id);
    expect(
      (await prisma().message.findUniqueOrThrow({ where: { id: allowed.body.id } })).requestId,
    ).toBe(card.id);

    await prisma().requestVote.create({
      data: {
        requestId: card.id,
        userId: world.b.userId,
        candidateId: candidate.id,
        votedBy: 'member',
      },
    });
    const voted = await approve((await makeHold('이미 투표했어요')).id).expect(409);
    expect(voted.body.reason).toBe('unmentioned_silent');

    await prisma().requestVote.delete({
      where: { requestId_userId: { requestId: card.id, userId: world.b.userId } },
    });
    await prisma().schedulingRequest.update({
      where: { id: card.id },
      data: { status: 'cancelled', closedAt: now },
    });
    const closed = await approve((await makeHold('끝난 카드 이야기')).id).expect(409);
    expect(closed.body.reason).toBe('unmentioned_silent');
  });

  it('returns card_expired before silence when the proxy card is expired (011 D-16)', async () => {
    const roomId = await freshRoom();
    const request = await prisma().schedulingRequest.create({
      data: {
        roomId,
        requesterId: world.a.userId,
        title: '만료 카드 약속',
        dateFrom: '2026-12-20',
        dateTo: '2026-12-21',
        durationMinutes: 60,
        timeZone: 'Asia/Seoul',
        status: 'voting',
      },
    });
    await prisma().delegationCard.create({
      data: {
        roomId,
        userId: world.b.userId,
        publicPart: {},
        privatePart: {},
        validUntil: new Date(Date.now() - 1000),
      },
    });
    const result = await messages().post({
      roomId,
      userId: world.b.userId,
      authorKind: 'proxy',
      text: '만료된 카드로 말해요',
      requestId: request.id,
    });
    expect(result).toEqual({ status: 'denied', reason: 'card_expired' });
  });
});
