import { MessagesService } from '../src/chat/messages.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp, hasDatabase, type TestApp, twoUsersThreeRooms } from './helpers.js';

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
    const allowed = await messages().post({
      roomId,
      userId: world.b.userId,
      authorKind: 'proxy',
      text: '투표 카드 확인이 필요해요',
    });
    expect(allowed.status).toBe('posted');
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
    });
    expect(blocked).toEqual({ status: 'denied', reason: 'unmentioned_silent' });
  });
});
