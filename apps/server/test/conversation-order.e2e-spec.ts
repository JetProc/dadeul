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

describe.skipIf(!hasDatabase)('conversation order caps (e2e, database, spec 012/021/036)', () => {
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
        name: '합성 대화 질서 방',
        inviteCode: `co-${Math.random().toString(36).slice(2)}`,
        ownerId: world.a.userId,
        members: { create: [{ userId: world.a.userId }, { userId: world.b.userId }] },
      },
    });
    await bindRoomsForUser(t, world.a.userId, [room.id]);
    await bindRoomsForUser(t, world.b.userId, [room.id]);
    // A voting card keeps exception ② available for an unprompted proxy post.
    const request = await prisma().schedulingRequest.create({
      data: {
        roomId: room.id,
        requesterId: world.a.userId,
        title: '합성 약속',
        dateFrom: '2026-12-20',
        dateTo: '2026-12-21',
        durationMinutes: 60,
        timeZone: 'Asia/Seoul',
        status: 'voting',
      },
    });
    return { roomId: room.id, requestId: request.id };
  }

  const human = (roomId: string, text = '사람 메시지', mentions: string[] = []) =>
    messages().post({
      roomId,
      userId: world.a.userId,
      authorKind: 'human',
      text,
      mentions,
    });

  it('shares one 10-minute 3-post bucket between the proxy and agent of one owner (012 D-27, 036 FR-004)', async () => {
    const { roomId, requestId } = await freshRoom();
    await human(roomId);
    expect(
      (
        await messages().post({
          roomId,
          userId: world.b.userId,
          authorKind: 'agent',
          text: '에이전트 하나',
        })
      ).status,
    ).toBe('posted');
    await human(roomId);
    expect(
      (
        await messages().post({
          roomId,
          userId: world.b.userId,
          authorKind: 'agent',
          text: '에이전트 둘',
        })
      ).status,
    ).toBe('posted');
    await human(roomId);
    expect(
      (
        await messages().post({
          roomId,
          userId: world.b.userId,
          authorKind: 'proxy',
          text: '대리인 하나',
          requestId,
        })
      ).status,
    ).toBe('posted');
    await human(roomId);
    expect(
      await messages().post({
        roomId,
        userId: world.b.userId,
        authorKind: 'agent',
        text: '네 번째',
      }),
    ).toMatchObject({ status: 'denied', reason: 'rate_limit' });
  });

  it('does not exempt an agent answer to a mention already answered by the proxy (021 FR-001, 036 FR-004)', async () => {
    const { roomId } = await freshRoom();
    const question = await human(roomId, '@B 질문', [world.b.userId]);
    if (question.status !== 'posted') throw new Error('human post failed');
    const mention = await messages().post({
      roomId,
      userId: world.b.userId,
      authorKind: 'proxy',
      text: '대리인 첫 답',
      replyToId: question.message.id,
    });
    if (mention.status !== 'posted') throw new Error('proxy reply failed');
    // Fill the owner's bucket with three unprompted posts, separated by people.
    for (let i = 0; i < 3; i++) {
      await human(roomId, `사람 ${i}`);
      expect(
        (
          await messages().post({
            roomId,
            userId: world.b.userId,
            authorKind: 'agent',
            text: `채움 ${i}`,
          })
        ).status,
      ).toBe('posted');
    }
    const second = await messages().post({
      roomId,
      userId: world.b.userId,
      authorKind: 'agent',
      text: '두 번째 답',
      replyToId: question.message.id,
    });
    expect(second).toMatchObject({ status: 'denied', reason: 'rate_limit' });
  });

  it('blocks a proxy when the agent already gave the first answer to the mention (012 US4.2, 036 FR-004)', async () => {
    const { roomId } = await freshRoom();
    const question = await human(roomId, '@B 질문', [world.b.userId]);
    if (question.status !== 'posted') throw new Error('human post failed');
    const first = await messages().post({
      roomId,
      userId: world.b.userId,
      authorKind: 'agent',
      text: '에이전트 첫 답',
      replyToId: question.message.id,
    });
    expect(first.status).toBe('posted');
    const late = await messages().post({
      roomId,
      userId: world.b.userId,
      authorKind: 'proxy',
      text: '대리인 늦은 답',
      replyToId: question.message.id,
    });
    expect(late).toEqual({ status: 'denied', reason: 'empty' });
  });

  it('finds three consecutive bot posts older than 50 neutral notices (012 D-26, FR-006)', async () => {
    const { roomId } = await freshRoom();
    await human(roomId);
    for (let i = 0; i < 3; i++)
      await prisma().message.create({
        data: { roomId, userId: world.a.userId, authorKind: 'agent', text: `봇 ${i}` },
      });
    await prisma().message.createMany({
      data: Array.from({ length: 50 }, (_, i) => ({
        roomId,
        authorKind: 'system' as const,
        kind: 'system' as const,
        text: `중립 공지 ${i}`,
      })),
    });
    const fourth = await messages().post({
      roomId,
      userId: world.a.userId,
      authorKind: 'agent',
      text: '네 번째',
    });
    expect(fourth).toEqual({ status: 'denied', reason: 'consecutive_bot' });
  });
});
