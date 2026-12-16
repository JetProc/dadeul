import { PrismaService } from '../src/prisma/prisma.service.js';
import { AgentRoomReader } from '../src/privacy/agent-room-reader.js';
import { PrivacySettingsService } from '../src/privacy/privacy-settings.service.js';
import { createTestApp, hasDatabase, type TestApp, twoUsersThreeRooms } from './helpers.js';

describe.skipIf(!hasDatabase)('agent reading', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.app.close();
  });
  it('filters the only read method, audits delivered ids and checks room grants', async () => {
    const {
      a,
      b,
      rooms: { shared: roomId, onlyA },
    } = await twoUsersThreeRooms(t);
    const reader = t.app.get(AgentRoomReader);
    const settings = t.app.get(PrivacySettingsService);
    const db = t.app.get(PrismaService);
    const ownerId = a.userId;
    const read = async (target = roomId) => {
      const page = await reader.read({ ownerId, agentId: 'agent', roomId }, target, { limit: 20 });
      if (!page) throw new Error('no page');
      return page;
    };
    expect(Object.getOwnPropertyNames(AgentRoomReader.prototype)).toEqual(['constructor', 'read']);
    const kinds = ['chat', 'request', 'vote', 'confirmation', 'system', 'chat', 'chat'] as const;
    await db.message.createMany({
      data: kinds.map((kind, i) => ({
        kind,
        roomId,
        text: String(i),
        createdAt: new Date(1000 * i),
        authorKind: 'human',
        userId: b.userId,
        mentions: i === 5 ? [ownerId] : i === 6 ? ['agent'] : [],
      })),
    });
    const page = await read();
    expect(page.messages.map((m) => m.text)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(
      (await db.agentAuditEntry.findFirstOrThrow({ where: { roomId, ownerId } })).refs,
    ).toEqual({ messageIds: page.messages.map((m) => m.id) });
    await expect(read(onlyA)).rejects.toMatchObject({ status: 403 });
    await settings.change(ownerId, roomId, { scope: 'mentions' });
    expect((await read()).messages.map((m) => m.text)).toEqual(['5', '6']);
    await settings.change(ownerId, roomId, { scope: 'full_room', consent: true });
    expect((await read()).messages[0]?.text).toBe('0');
    await settings.setPolicy(ownerId, roomId, true);
    expect((await read()).messages.some((m) => m.text === '0')).toBe(false);
  });
});
