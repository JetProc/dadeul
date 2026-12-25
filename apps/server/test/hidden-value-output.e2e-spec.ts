import type { ChatMessage } from '@dadeul/room-protocol';
import request from 'supertest';
import { AI_GUARD_NOTICE, GuardProviderError } from '../src/ai-guard/ai-guard.types.js';
import { CardsService } from '../src/cards/cards.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import { ROOM_ACCESS } from '../src/mcp/mcp.controller.js';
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
      levels: {
        time: 'availability',
        location: 'station',
        budget: 'none',
        food: 'preferences',
      },
    });
    await t.app.get(CardsService).saveManual(c.userId, roomId, {
      food: { avoid: [], like: [WORD] },
    });
    expect(await agentPost(roomId, b.userId, '치킨 좋아요')).toMatchObject({ status: 'posted' });
    expect(await agentPost(roomId, c.userId, '치킨 좋아해요')).toMatchObject({ status: 'posted' });
  });

  const deniedAudit = async (roomId: string, ownerId: string) => {
    const rows = await db().agentAuditEntry.findMany({
      where: { roomId, ownerId, kind: 'denied' },
    });
    return rows.map((row) => row.snapshot);
  };

  it('blocks a word nobody used and looks exactly like a check outage (FR-013)', async () => {
    model.answer = '치킨 추천해요';
    const question = '오늘 뭐 먹지?';
    await remember(c.token, WORD);
    const hiddenRoom = await freshRoom();
    const hidden = await ask(hiddenRoom, question);

    const outageRoom = await freshRoom();
    model.answer = '피자 추천해요';
    const allow = guard.guardrailResult;
    guard.guardrailResult = async (input) => {
      if (input.source === 'OUTPUT') throw new GuardProviderError('http', 503);
      return allow(input);
    };
    let outage: Awaited<ReturnType<typeof ask>>;
    try {
      outage = await ask(outageRoom, question);
    } finally {
      guard.guardrailResult = allow;
    }
    expect(hidden).toEqual([['system', AI_GUARD_NOTICE.unavailable]]);
    expect(hidden).toEqual(outage);
    // B owns the AI and can read this record, so it must not say C hides something.
    const audit = await deniedAudit(hiddenRoom, b.userId);
    expect(audit).toHaveLength(1);
    expect(audit).toEqual(await deniedAudit(outageRoom, b.userId));
    expect(await agentPost(hiddenRoom, b.userId, '치킨 추천해요')).toEqual({
      status: 'denied',
      reason: 'guard_unavailable',
    });
  });

  it('never posts the speaker’s own hidden value, even after people used the word', async () => {
    const roomId = await freshRoom();
    await remember(b.token, WORD);
    expect(await ask(roomId)).toEqual([['system', AI_GUARD_NOTICE.unavailable]]);
    expect(await deniedAudit(roomId, b.userId)).toEqual([
      expect.objectContaining({ code: 'hidden_value' }),
    ]);
    expect(await db().message.count({ where: { roomId, authorKind: 'proxy' } })).toBe(0);
  });

  it('never puts a stored hidden value in model input, tool results or posted AI text', async () => {
    const values = ['합성 카드 비밀 7a1f', '합성 기억 비밀 9c2e', '합성 일정 비밀 3d4b'];
    const [cardValue, memoryValue, titleValue] = values as [string, string, string];
    const roomId = await freshRoom();
    const until = new Date(Date.now() + 3 * 86_400_000).toISOString();
    for (const user of [b, c]) {
      await t.app.get(CardsService).update(user.userId, {
        room_id: roomId,
        card: {
          room_id: roomId,
          valid_until: until,
          busy_reasons: [
            { start: '2026-12-24T18:00+09:00', end: '2026-12-24T22:00+09:00', title: titleValue },
          ],
        },
      });
      await t.app.get(CardsService).saveManual(user.userId, roomId, {
        remember: [{ text: cardValue }],
      });
      await remember(user.token, memoryValue);
    }
    guard.reset();
    for (const value of values) {
      model.answer = `제가 알기로는 ${value}`;
      await ask(roomId, '요즘 어때?');
      await agentPost(roomId, b.userId, `전해요 ${value}`);
      await agentPost(roomId, c.userId, `전해요 ${value}`);
    }
    const rooms = t.app.get(ROOM_ACCESS);
    const read = await rooms.readRoom(b.userId, roomId, {});
    const seen = JSON.stringify([
      model.inputs,
      read,
      guard.moderationCalls,
      guard.guardrailCalls,
      await db().message.findMany({ where: { roomId } }),
    ]);
    expect(model.inputs).toHaveLength(3);
    for (const value of values) expect(seen).not.toContain(value);
  });

  it('checks the approval summary an AI wrote before storing it', async () => {
    const roomId = await freshRoom();
    await remember(b.token, '합성 승인 비밀 5e6f');
    const rooms = t.app.get(ROOM_ACCESS);
    const askFor = (summary: string) =>
      rooms.askApproval(b.userId, { action: { room_id: roomId, kind: 'reservation', summary } });
    await expect(askFor('합성 승인 비밀 5e6f 예약')).rejects.toMatchObject({ code: 'blocked' });
    expect(await db().approval.count({ where: { roomId } })).toBe(0);
    expect(await askFor('저녁 자리 예약')).toMatchObject({ status: 'pending' });
  });

  it('checks the title an AI wrote before creating a request or sending it to a provider', async () => {
    const own = '합성 제목 비밀 1a2b';
    const others = '합성 제목 비밀 3c4d';
    const roomId = await freshRoom();
    await remember(b.token, own);
    await remember(c.token, others);
    const rooms = t.app.get(ROOM_ACCESS);
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const create = async (title: string, asked_by_user: boolean) =>
      rooms.createRequest?.(
        b.userId,
        {
          room_id: roomId,
          title,
          date_from: day(3),
          date_to: day(5),
          duration_minutes: 60,
          time_zone: 'Asia/Seoul',
          asked_by_user,
        },
        'claude',
      );
    guard.reset();
    for (const asked of [true, false]) {
      await expect(create(`${own} 모임`, asked)).rejects.toMatchObject({ code: 'blocked' });
      await expect(create(`${others} 모임`, asked)).rejects.toMatchObject({ code: 'unavailable' });
    }
    expect(await db().schedulingRequest.count({ where: { roomId } })).toBe(0);
    expect(await db().approval.count({ where: { roomId } })).toBe(0);
    const sent = () => JSON.stringify([guard.moderationCalls, guard.guardrailCalls]);
    for (const value of [own, others]) expect(sent()).not.toContain(value);

    expect(await create('송년회', true)).toMatchObject({ status: 'created' });
    // The provider does see an ordinary title, so the absence above is not an idle check.
    expect(sent()).toContain('송년회');
  });

  it('keeps an @모두 answer when an earlier answer repeats a word its owner hides', async () => {
    const roomId = await freshRoom();
    await remember(c.token, WORD);
    const question = await say(roomId, QUESTION);
    await db().message.create({
      data: {
        roomId,
        userId: b.userId,
        authorKind: 'agent',
        text: '치킨 좋아요',
        bundleId: question.id,
      },
    });
    const answer = {
      roomId,
      userId: c.userId,
      authorKind: 'agent' as const,
      text: '저는 다 괜찮아요',
      bundleId: question.id,
    };
    const checked = await t.app.get(MessagesService).prepareBundleCheck(answer, answer.text);
    expect(checked.verdict).toMatchObject({ verdict: 'allow' });
  });
});
