import type { ChatMessage } from '@dadeul/room-protocol';
import request from 'supertest';
import { CardsService } from '../src/cards/cards.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PrivacySettingsService } from '../src/privacy/privacy-settings.service.js';
import type { ProxyModel, ProxyModelInput } from '../src/proxy/proxy-model.js';
import { ProxyRuntime } from '../src/proxy/proxy-runtime.js';
import {
  bindRoomsForUser,
  connectAgentWithAccess,
  createTestApp,
  FakeGuardProvider,
  hasDatabase,
  signInConnected,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

const WORD = '치킨';
const QUESTION = '오늘 치킨 어때?';

class FakeModel implements ProxyModel {
  inputs: ProxyModelInput[] = [];
  answer = '치킨 좋아요';
  async reply(input: ProxyModelInput) {
    this.inputs.push(input);
    return this.answer;
  }
}

/** A asks B's AI; C is the member whose stored value overlaps the ordinary conversation. */
describe.skipIf(!hasDatabase)('hidden values guard AI output only (039, 040, 041)', () => {
  let t: TestApp;
  const model = new FakeModel();
  const guard = new FakeGuardProvider();
  const db = () => t.app.get(PrismaService);
  let a: Awaited<ReturnType<typeof signInConnected>>;
  let b: Awaited<ReturnType<typeof signInConnected>>;
  let c: Awaited<ReturnType<typeof signInConnected>>;

  beforeAll(async () => {
    t = await createTestApp(undefined, { proxyModel: model, guardProvider: guard });
  });
  afterAll(async () => {
    await t.app.close();
  });
  beforeEach(async () => {
    model.inputs = [];
    model.answer = '치킨 좋아요';
    guard.reset();
    a = await signInConnected(t, uniqueEmail('hvo-a'), '가온');
    b = await signInConnected(t, uniqueEmail('hvo-b'), '나래');
    c = await signInConnected(t, uniqueEmail('hvo-c'), '다솜');
  });

  async function freshRoom(name = '저녁 모임') {
    const users = [a.userId, b.userId, c.userId];
    const room = await db().room.create({
      data: {
        name,
        inviteCode: `h${Math.random().toString(36).slice(2)}`,
        ownerId: a.userId,
        members: { create: users.map((userId) => ({ userId })) },
      },
    });
    for (const userId of users) await bindRoomsForUser(t, userId, [room.id]);
    const updated = await t.app.get(CardsService).update(b.userId, {
      room_id: room.id,
      card: {
        room_id: room.id,
        valid_until: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        availability: [
          { start: '2026-12-26T18:00+09:00', end: '2026-12-26T23:00+09:00', status: 'free' },
        ],
      },
    });
    expect(updated.ok).toBe(true);
    return room.id;
  }
  const remember = (token: string, content: string) =>
    request(t.app.getHttpServer())
      .post('/memory/items')
      .set('Authorization', `Bearer ${token}`)
      .send({
        category: 'food',
        content,
        public_field: 'none',
        field_level: 'none',
        source: 'manual',
      })
      .expect(201);
  const say = async (roomId: string, text: string, mentions: string[] = []) => {
    const sent = await t.app.get(MessagesService).post({
      roomId,
      userId: a.userId,
      authorKind: 'human',
      text,
      mentions,
    });
    if (sent.status !== 'posted') throw new Error('not posted');
    return sent.message as ChatMessage;
  };
  const ask = async (roomId: string, text = QUESTION, target = b.userId) => {
    const question = await say(roomId, text, [target]);
    await t.app.get(ProxyRuntime).onHumanMessage(question);
    const rows = await db().message.findMany({
      where: { roomId, authorKind: { in: ['proxy', 'agent', 'system'] } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => [row.authorKind, row.text]);
  };
  const agentPost = (roomId: string, userId: string, text: string) =>
    t.app.get(MessagesService).post({ roomId, userId, authorKind: 'agent', text });

  it('answers the same way with or without another member’s hidden card value', async () => {
    const without = await ask(await freshRoom());
    const roomId = await freshRoom();
    await t.app.get(CardsService).saveManual(c.userId, roomId, {
      food: { avoid: [WORD], like: [] },
    });
    const withValue = await ask(roomId);
    expect(withValue).toEqual([['proxy', '치킨 좋아요']]);
    expect(withValue).toEqual(without);
    expect(model.inputs).toHaveLength(2);
  });

  it('answers the same way with or without another member’s hidden memory', async () => {
    const without = await ask(await freshRoom());
    await remember(c.token, WORD);
    const withValue = await ask(await freshRoom());
    expect(withValue).toEqual([['proxy', '치킨 좋아요']]);
    expect(withValue).toEqual(without);
    expect(model.inputs).toHaveLength(2);
  });

  it('delivers an overlapping message to a connected AI room read', async () => {
    const roomId = await freshRoom();
    await t.app
      .get(PrivacySettingsService)
      .change(b.userId, roomId, { scope: 'full_room', consent: true });
    await remember(c.token, WORD);
    await say(roomId, QUESTION);
    const agent = await connectAgentWithAccess(t, b.token);
    await bindRoomsForUser(t, b.userId, [roomId]);
    const read = await request(t.app.getHttpServer())
      .get(`/agent/rooms/${roomId}/messages`)
      .set('Authorization', `Bearer ${agent.access}`)
      .expect(200);
    const chat = read.body.messages.filter((m: { kind: string }) => m.kind === 'chat');
    expect(chat.map((m: { text: string }) => m.text)).toEqual([QUESTION]);
  });

  it('does not treat a value its owner made public as hidden (041 FR-003)', async () => {
    const roomId = await freshRoom();
    await t.app.get(PrivacySettingsService).change(c.userId, roomId, {
      levels: { food: 'preferences' },
    });
    await t.app.get(CardsService).saveManual(c.userId, roomId, {
      food: { avoid: [], like: [WORD] },
    });
    expect(await agentPost(roomId, b.userId, '치킨 좋아요')).toMatchObject({ status: 'posted' });
    expect(await agentPost(roomId, c.userId, '치킨 좋아해요')).toMatchObject({ status: 'posted' });
  });
});
