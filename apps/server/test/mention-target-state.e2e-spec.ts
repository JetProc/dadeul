import type { ChatAck, ChatMessage, ReplyProgress } from '@dadeul/room-protocol';
import type { Socket } from 'socket.io-client';
import { CardsService } from '../src/cards/cards.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { ProxyModel } from '../src/proxy/proxy-model.js';
import {
  bindRoomsForUser,
  collect,
  connectChat,
  createTestApp,
  emitAck,
  hasDatabase,
  signInConnected,
  type TestApp,
} from './helpers.js';

type Person = Awaited<ReturnType<typeof signInConnected>>;
type State = 'allowed' | 'not allowed' | 'expired';
const STATES: State[] = ['allowed', 'not allowed', 'expired'];

describe.skipIf(!hasDatabase)('naming an AI hides its state (spec 032 AS06, 046, e2e)', () => {
  let t: TestApp;
  let fail = false;
  const model: ProxyModel = {
    reply: async () => {
      if (fail) throw new Error('synthetic model failure');
      return '토요일 저녁 비어 있대요';
    },
  };
  const sockets: Socket[] = [];
  const db = () => t.app.get(PrismaService);

  beforeAll(async () => {
    t = await createTestApp(undefined, { proxyModel: model });
  });
  afterEach(() => {
    for (const s of sockets.splice(0)) s.close();
  });
  afterAll(async () => {
    await t.app.close();
  });

  async function setState(person: Person, roomId: string, state: State) {
    if (state !== 'not allowed') await bindRoomsForUser(t, person.userId, [roomId]);
    if (state !== 'expired') return;
    const past = new Date(0);
    await db().agentGrant.update({
      where: { userId: person.userId },
      data: { pairingRefreshExpiresAt: past },
    });
    await db().oAuthToken.updateMany({
      where: { grant: { userId: person.userId } },
      data: { expiresAt: past },
    });
  }

  /** A room with the asker and `count` others who all saved an AI profile and a card. */
  async function world(count: number) {
    const asker = await signInConnected(t, undefined, '민지');
    const others: Person[] = [];
    for (let i = 0; i < count; i++) others.push(await signInConnected(t, undefined, `준호${i}`));
    // Ties go to the smaller id, so the first one is who gets picked when state is ignored.
    others.sort((a, b) => (a.userId < b.userId ? -1 : 1));
    const room = await db().room.create({
      data: {
        name: '상태 시험 방',
        inviteCode: `s${Math.random().toString(36).slice(2)}`,
        ownerId: asker.userId,
        members: { create: [asker, ...others].map((p) => ({ userId: p.userId })) },
      },
    });
    for (const other of others) {
      await db().agentGrant.update({
        where: { userId: other.userId },
        data: { profile: { name: '보리', face: 1, color: 3 } },
      });
      // Saving a card needs the room permission; each test then sets the state it wants.
      await bindRoomsForUser(t, other.userId, [room.id]);
      const saved = await t.app.get(CardsService).update(other.userId, {
        room_id: room.id,
        card: {
          room_id: room.id,
          valid_until: new Date(Date.now() + 86_400_000).toISOString(),
          availability: [
            { start: '2026-12-26T18:00+09:00', end: '2026-12-26T23:00+09:00', status: 'free' },
          ],
        },
      });
      expect(saved.ok).toBe(true);
      await db().agentRoomBinding.deleteMany({ where: { userId: other.userId } });
    }
    const socket = await connectChat(t.url, asker.token);
    sockets.push(socket);
    const events = collect<ReplyProgress>(socket, 'mention.progress');
    const ask = async (targets: Person[]) => {
      const ack = await emitAck<ChatAck<ChatMessage>>(socket, 'message.send', {
        room_id: room.id,
        text: '토요일 저녁에 뭐 할까',
        ai_targets: targets.map((p) => p.userId),
      });
      if (!ack.ok) throw new Error(ack.error.code);
      return ack.data;
    };
    return { asker, others, room, socket, events, ask };
  }

  it('sends the same events and retry answers whether the AI is allowed, not allowed or expired', async () => {
    fail = true;
    const seen: Record<string, unknown> = {};
    for (const state of STATES) {
      const w = await world(1);
      const target = w.others[0] as Person;
      await setState(target, w.room.id, state);
      const retry = (requestId: string) =>
        emitAck<ChatAck<unknown>>(w.socket, 'mention.retry', {
          roomId: w.room.id,
          requestId,
          ownerId: target.userId,
        });
      const unknownRequest = await retry('missing');
      const stages = () => w.events.map((e) => e.stage);
      const started = Date.now();
      const question = await w.ask([target]);
      await vi.waitFor(() => expect(stages()).toContain('failed'), { timeout: 5000 });
      const slowEnough = Date.now() - started >= 450;
      const first = stages();
      w.events.length = 0;
      const ack = await retry(question.id);
      await vi.waitFor(() => expect(stages()).toContain('failed'), { timeout: 5000 });
      seen[state] = { unknownRequest, first, slowEnough, ack, second: stages() };
    }
    expect(seen.allowed).toEqual({
      unknownRequest: { ok: false, error: { code: 'forbidden', message: expect.any(String) } },
      first: ['thinking', 'failed'],
      slowEnough: true,
      ack: { ok: true, data: true },
      second: ['thinking', 'failed'],
    });
    expect(seen['not allowed']).toEqual(seen.allowed);
    expect(seen.expired).toEqual(seen.allowed);
  });

  it.each(['not allowed', 'expired'] as const)(
    'lets the available AI answer when the other named AI is %s',
    async (state) => {
      fail = false;
      const w = await world(2);
      const [a, b] = w.others as [Person, Person];
      await setState(a, w.room.id, state);
      await setState(b, w.room.id, 'allowed');
      const question = await w.ask([a, b]);
      await vi.waitFor(
        async () =>
          expect(await db().message.findFirst({ where: { replyToId: question.id } })).toMatchObject(
            { authorKind: 'proxy', userId: b.userId },
          ),
        { timeout: 5000 },
      );
      await vi.waitFor(() =>
        expect(w.events.map((e) => [e.ownerId, e.stage])).toEqual([
          [a.userId, 'handoff'],
          [b.userId, 'thinking'],
          [b.userId, 'done'],
        ]),
      );
    },
  );

  it('checks membership before anything else on retry', async () => {
    const w = await world(1);
    const target = w.others[0] as Person;
    const outsider = await signInConnected(t, undefined, '바깥');
    const socket = await connectChat(t.url, outsider.token);
    sockets.push(socket);
    const probe = () =>
      emitAck<ChatAck<unknown>>(socket, 'mention.retry', {
        roomId: w.room.id,
        requestId: 'missing',
        ownerId: target.userId,
      });
    const notAllowed = await probe();
    expect(notAllowed).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    await setState(target, w.room.id, 'allowed');
    expect(await probe()).toEqual(notAllowed);
  });
});
