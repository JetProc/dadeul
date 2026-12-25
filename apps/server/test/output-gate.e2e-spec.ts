import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { coarsenCard, REDACTION_PLACEHOLDER } from '@dadeul/privacy-guard';
import { ChatEvent, type ChatMessage, DelegationCard } from '@dadeul/room-protocol';
import type { LoggerService } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { AI_GUARD_PROVIDER } from '../src/ai-guard/ai-guard.types.js';
import { AppModule } from '../src/app.module.js';
import { AuditService, AuditWriteFailedError } from '../src/audit/audit.service.js';
import { DevOutboxMailer, MAILER } from '../src/auth/mailer.js';
import { HOLD_TTL_MS, MessagesService } from '../src/chat/messages.service.js';
import { CLOCK, type Clock } from '../src/common/clock.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  HeldMessagesService,
  OTHER_ROOM_PLACEHOLDER,
} from '../src/privacy/held-messages.service.js';
import { HoldExpiry } from '../src/privacy/hold-expiry.js';
import { OutputContextBuilder } from '../src/privacy/output-context.js';
import { OutputGateFailedError } from '../src/privacy/output-gate.js';
import {
  bindRoomsForUser,
  collect,
  connectChat,
  FakeGuardProvider,
  hasDatabase,
  listenOnLoopback,
  signIn,
  signInConnected,
  type TestApp,
} from './helpers.js';

// All personal data here is made up.

class CaptureLogger implements LoggerService {
  lines: string[] = [];
  private push(...args: unknown[]) {
    this.lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  }
  log = (...a: unknown[]) => this.push(...a);
  error = (...a: unknown[]) => this.push(...a);
  warn = (...a: unknown[]) => this.push(...a);
  debug = (...a: unknown[]) => this.push(...a);
  verbose = (...a: unknown[]) => this.push(...a);
}

const settle = () => new Promise((r) => setTimeout(r, 150));

describe.skipIf(!hasDatabase)('output gate (e2e, database, spec 011)', () => {
  let t: TestApp;
  let prisma: PrismaService;
  let messages: MessagesService;
  let held: HeldMessagesService;
  const logs = new CaptureLogger();
  let now = new Date();
  const clock: Clock = { now: () => now };
  const sockets: Socket[] = [];
  const http = () => request(t.app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  let previousBudgetKey: string | undefined;
  beforeAll(async () => {
    const outbox = new DevOutboxMailer();
    previousBudgetKey = process.env.AI_GUARD_BUDGET_KEY;
    process.env.AI_GUARD_BUDGET_KEY = `output-gate-${Math.random().toString(36).slice(2)}`;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAILER)
      .useValue(outbox)
      .overrideProvider(CLOCK)
      .useValue(clock)
      .overrideProvider(AI_GUARD_PROVIDER)
      .useValue(new FakeGuardProvider())
      .compile();
    const app = moduleRef.createNestApplication({ logger: logs });
    t = { app, url: await listenOnLoopback(app), outbox };
    prisma = app.get(PrismaService);
    messages = app.get(MessagesService);
    held = app.get(HeldMessagesService);
  });

  afterEach(() => {
    for (const s of sockets.splice(0)) s.close();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await t.app.close();
    if (previousBudgetKey === undefined) delete process.env.AI_GUARD_BUDGET_KEY;
    else process.env.AI_GUARD_BUDGET_KEY = previousBudgetKey;
  });

  beforeEach(() => {
    now = new Date();
  });

  /** Owner A and member B in a room, both connected, A with a card whose budget is private. */
  async function setup(cardValidMs = 24 * 60 * 60 * 1000) {
    const a = await signInConnected(t, undefined, '합성A');
    const b = await signInConnected(t, undefined, '합성B');
    const room = await http()
      .post('/rooms')
      .set(auth(a.token))
      .send({ name: '합성 방' })
      .expect(201);
    await http()
      .post('/rooms/join')
      .set(auth(b.token))
      .send({ invite_code: room.body.invite_code })
      .expect(200);
    const roomId: string = room.body.id;
    await bindRoomsForUser(t, a.userId, [roomId]);
    await bindRoomsForUser(t, b.userId, [roomId]);
    const validUntil = new Date(now.getTime() + cardValidMs);
    const { public: pub, private: priv } = coarsenCard(
      DelegationCard.parse({
        room_id: roomId,
        valid_until: validUntil.toISOString(),
        budget: { per_person_max: 40000 },
        busy_reasons: [
          { start: '2026-12-24T18:00+09:00', end: '2026-12-24T22:00+09:00', title: '합성야근' },
        ],
      }),
    );
    await prisma.delegationCard.create({
      data: {
        roomId,
        userId: a.userId,
        publicPart: pub as unknown as Prisma.InputJsonValue,
        privatePart: priv as unknown as Prisma.InputJsonValue,
        validUntil,
      },
    });
    const sa = await connectChat(t.url, a.token);
    const sb = await connectChat(t.url, b.token);
    sockets.push(sa, sb);
    return {
      a,
      b,
      roomId,
      eventsA: collect<ChatMessage>(sa, ChatEvent.MessageNew),
      eventsB: collect<ChatMessage>(sb, ChatEvent.MessageNew),
    };
  }

  const bot = (
    roomId: string,
    userId: string,
    text: string,
    // Agents: holds are for agents; a proxy's held answer is discarded (spec 015 P-06).
    authorKind: 'proxy' | 'agent' = 'agent',
  ) => messages.post({ roomId, userId, authorKind, text });

  async function holdOne(roomId: string, userId: string, text?: string) {
    if (text === undefined) {
      await otherRoomRun(userId);
      text = `그쪽 방 얘기인데 ${COPIED}`;
    }
    expect(await bot(roomId, userId, text)).toEqual({ status: 'held' });
    const row = await prisma.heldMessage.findFirstOrThrow({
      where: { roomId, ownerId: userId, status: 'pending' },
      orderBy: { createdAt: 'desc' },
    });
    return row.id;
  }

  const roomRows = (roomId: string) => prisma.message.findMany({ where: { roomId } });
  const COPIED = '송년회는 십이월 이십사일 저녁 가상호프에서 합니다';
  async function otherRoomRun(userId: string, text = COPIED) {
    const other = await prisma.room.create({
      data: {
        name: '다른 합성 방',
        inviteCode: `og-${Math.random().toString(36).slice(2)}`,
        members: { create: { userId } },
      },
    });
    await prisma.message.create({
      data: { roomId: other.id, authorKind: 'system', kind: 'system', text },
    });
    return other.id;
  }
  const heldUrl = (roomId: string, id: string, action: string) =>
    `/rooms/${roomId}/held/${id}/${action}`;

  describe('US1 allow and redact', () => {
    it('US1.1 posts a clean agent message as is, without labels', async () => {
      const { a, roomId, eventsB } = await setup();
      const result = await bot(roomId, a.userId, '토요일 저녁 7시 가능해요', 'agent');
      expect(result.status).toBe('posted');
      await settle();
      expect(eventsB).toHaveLength(1);
      expect(eventsB[0]?.text).toBe('토요일 저녁 7시 가능해요');
      expect(eventsB[0]?.protection_labels).toBeUndefined();
      const [row] = await roomRows(roomId);
      expect(row?.protectionLabels).toEqual([]);
    });

    it('US1.2 stores and sends no phone, address or account number, with chip labels', async () => {
      const { a, roomId, eventsA, eventsB } = await setup();
      const text = '가게 010-0000-1234, 테헤란로 123, 신한 110-555-012345';
      expect((await bot(roomId, a.userId, text)).status).toBe('posted');
      await settle();
      const rows = await roomRows(roomId);
      const everything = JSON.stringify([rows, eventsA, eventsB]);
      for (const value of ['010-0000-1234', '테헤란로 123', '110-555-012345']) {
        expect(everything).not.toContain(value);
      }
      expect(rows[0]?.text).toBe(
        `가게 ${REDACTION_PLACEHOLDER.phone}, ${REDACTION_PLACEHOLDER.address}, 신한 ${REDACTION_PLACEHOLDER.account_number}`,
      );
      for (const events of [eventsA, eventsB]) {
        expect(events[0]?.protection_labels).toEqual([
          '전화번호 가림',
          '주소 가림',
          '계좌번호 가림',
        ]);
      }
    });

    it("US1.3 posts a person's message without the filter", async () => {
      const { a, roomId } = await setup();
      const result = await messages.post({
        roomId,
        userId: a.userId,
        authorKind: 'human',
        text: '제 번호 010-0000-5678 이고 4만 원까지 돼요',
      });
      expect(result).toMatchObject({
        status: 'posted',
        message: { text: '제 번호 010-0000-5678 이고 4만 원까지 돼요' },
      });
      expect(await prisma.heldMessage.count({ where: { roomId } })).toBe(0);
    });

    it('US1.4 has no other code path that creates message rows', () => {
      const offenders: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const path = join(dir, name);
          if (statSync(path).isDirectory()) {
            if (name !== 'generated') walk(path);
          } else if (path.endsWith('.ts') && !path.endsWith('.spec.ts')) {
            const source = readFileSync(path, 'utf8');
            if (/\bmessage\s*\.\s*(create|createMany|createManyAndReturn|upsert)\b/.test(source))
              offenders.push(path);
            if (/INSERT\s+INTO\s+"?messages"?/i.test(source)) offenders.push(path);
          }
        }
      };
      walk(join(import.meta.dirname, '../src'));
      expect(offenders.map((p) => p.replace(/^.*\/src\//, 'src/'))).toEqual([
        'src/chat/messages.service.ts',
      ]);
    });
  });

  describe('US2 hold and owner review', () => {
    it('US2.1 blocks a private budget with a neutral notice and never holds it (spec 039)', async () => {
      const { a, b, roomId, eventsA, eventsB } = await setup();
      const result = await bot(roomId, a.userId, '저는 4만 원까지 괜찮아요');
      expect(result).toEqual({ status: 'denied', reason: 'guard_blocked' });
      await settle();
      const rows = await roomRows(roomId);
      expect(rows.map((r) => [r.authorKind, r.text])).toEqual([
        ['system', '지금은 답변을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.'],
      ]);
      expect(JSON.stringify(rows)).not.toContain('4만');
      expect(eventsB.map((m) => m.text)).toEqual([
        '지금은 답변을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.',
      ]);
      for (const user of [a, b]) {
        const heldRows = await http()
          .get(`/rooms/${roomId}/held`)
          .set(auth(user.token))
          .expect(200);
        expect(heldRows.body).toEqual([]);
      }
      expect(await prisma.heldMessage.count({ where: { roomId } })).toBe(0);
      const denied = await prisma.agentAuditEntry.findFirst({
        where: { roomId, ownerId: a.userId, kind: 'denied', answerer: 'agent' },
        orderBy: { createdAt: 'desc' },
      });
      expect(denied?.snapshot).toMatchObject({
        action: 'guard',
        rule: 'ai_guard',
        code: 'hidden_value',
        policy_version: expect.any(String),
      });
      expect(JSON.stringify(denied)).not.toContain('4만');
      expect(eventsA).toHaveLength(1);
      expect(eventsB).toHaveLength(1);
    });

    it('US2.2 holds text copied from another room, and the owner may approve it (D-12)', async () => {
      const { a, roomId, eventsB } = await setup();
      const other = await http()
        .post('/rooms')
        .set(auth(a.token))
        .send({ name: '다른 합성 방' })
        .expect(201);
      const copied = '송년회는 십이월 이십사일 저녁 가상호프에서 합니다';
      await prisma.message.create({
        data: {
          roomId: other.body.id,
          userId: null,
          authorKind: 'system',
          kind: 'system',
          text: copied,
        },
      });
      const id = await holdOne(roomId, a.userId, `그쪽 방 얘기인데 ${copied}`);
      await settle();
      // Copied runs are hidden even from the owner's review (spec 018 privacy impact).
      const review = await http().get(`/rooms/${roomId}/held`).set(auth(a.token)).expect(200);
      expect(review.body[0].text).toBe(`그쪽 방 얘기인데 ${OTHER_ROOM_PLACEHOLDER}`);
      expect(review.body[0].findings).toEqual([{ kind: 'other_room', label: '다른 방 내용' }]);
      expect(await roomRows(roomId)).toHaveLength(0);
      expect(eventsB).toHaveLength(0);
      const res = await http()
        .post(heldUrl(roomId, id, 'approve'))
        .set(auth(a.token))
        .expect(200);
      expect(res.body.text).toBe(`그쪽 방 얘기인데 ${copied}`);
      expect(await roomRows(roomId)).toHaveLength(1);
    });

    it('keeps the answered question on a held reply so approval re-judges the mention exemption', async () => {
      const { a, b, roomId } = await setup();
      for (let i = 0; i < 3; i++) {
        await messages.post({
          roomId,
          userId: b.userId,
          authorKind: 'human',
          text: `사람 ${i}`,
          mentions: [],
        });
        expect((await bot(roomId, a.userId, `채움 ${i}`, 'agent')).status).toBe('posted');
      }
      const question = await messages.post({
        roomId,
        userId: b.userId,
        authorKind: 'human',
        text: '@A 예산?',
        mentions: [a.userId],
      });
      if (question.status !== 'posted') throw new Error('question not posted');
      const other = await http()
        .post('/rooms')
        .set(auth(a.token))
        .send({ name: '다른 합성 방' })
        .expect(201);
      const copied = '송년회는 십이월 이십사일 저녁 가상호프에서 합니다';
      await prisma.message.create({
        data: {
          roomId: other.body.id,
          authorKind: 'system',
          kind: 'system',
          text: copied,
        },
      });
      const heldReply = await messages.post({
        roomId,
        userId: a.userId,
        authorKind: 'agent',
        text: `그쪽 방 얘기인데 ${copied}`,
        replyToId: question.message.id,
      });
      expect(heldReply).toEqual({ status: 'held' });
      const hold = await prisma.heldMessage.findFirstOrThrow({
        where: { roomId, ownerId: a.userId, status: 'pending' },
      });
      expect(hold.replyToId).toBe(question.message.id);
      const res = await http()
        .post(heldUrl(roomId, hold.id, 'approve'))
        .set(auth(a.token))
        .expect(200);
      expect(res.body.reply_to).toBe(question.message.id);
      const row = await prisma.message.findUniqueOrThrow({ where: { id: res.body.id } });
      expect(row.replyToId).toBe(question.message.id);
    });

    it('counts a held mention reply when another answer was posted while it waited', async () => {
      const { a, b, roomId } = await setup();
      for (let i = 0; i < 3; i++) {
        await messages.post({
          roomId,
          userId: b.userId,
          authorKind: 'human',
          text: `사람 ${i}`,
          mentions: [],
        });
        expect((await bot(roomId, a.userId, `채움 ${i}`, 'agent')).status).toBe('posted');
      }
      const question = await messages.post({
        roomId,
        userId: b.userId,
        authorKind: 'human',
        text: '@A 예산?',
        mentions: [a.userId],
      });
      if (question.status !== 'posted') throw new Error('question not posted');
      const other = await http()
        .post('/rooms')
        .set(auth(a.token))
        .send({ name: '다른 합성 방' })
        .expect(201);
      const copied = '송년회는 십이월 이십사일 저녁 가상호프에서 합니다';
      await prisma.message.create({
        data: {
          roomId: other.body.id,
          authorKind: 'system',
          kind: 'system',
          text: copied,
        },
      });
      const heldReply = await messages.post({
        roomId,
        userId: a.userId,
        authorKind: 'agent',
        text: `그쪽 방 얘기인데 ${copied}`,
        replyToId: question.message.id,
      });
      expect(heldReply).toEqual({ status: 'held' });
      const hold = await prisma.heldMessage.findFirstOrThrow({
        where: { roomId, ownerId: a.userId, status: 'pending' },
      });
      const answer = await messages.post({
        roomId,
        userId: a.userId,
        authorKind: 'agent',
        text: '다른 답',
        replyToId: question.message.id,
      });
      expect(answer.status).toBe('posted');
      const res = await http()
        .post(heldUrl(roomId, hold.id, 'approve'))
        .set(auth(a.token))
        .expect(409);
      expect(res.body.reason).toBe('rate_limit');
      expect(await prisma.heldMessage.findUniqueOrThrow({ where: { id: hold.id } })).toMatchObject({
        status: 'pending',
      });
      const texts = (await roomRows(roomId)).map((row) => row.text);
      expect(texts.some((text) => text.includes(copied))).toBe(false);
    });

    it('stores and restores a held message request reference', async () => {
      const { a, roomId } = await setup();
      await otherRoomRun(a.userId);
      const result = await messages.post({
        roomId,
        userId: a.userId,
        authorKind: 'agent',
        text: `그쪽 방 얘기인데 ${COPIED}`,
        requestId: 'req-synthetic',
      });
      expect(result).toEqual({ status: 'held' });
      const hold = await prisma.heldMessage.findFirstOrThrow({
        where: { roomId, ownerId: a.userId, status: 'pending' },
      });
      expect(hold.requestId).toBe('req-synthetic');
      const res = await http()
        .post(heldUrl(roomId, hold.id, 'revise'))
        .set(auth(a.token))
        .send({ text: '토요일 좋아요' })
        .expect(200);
      expect(res.body.request_id).toBe('req-synthetic');
      const row = await prisma.message.findUniqueOrThrow({ where: { id: res.body.id } });
      expect(row.requestId).toBe('req-synthetic');
    });

    it('US2.3 refuses another member everything and shows no content', async () => {
      const { a, b, roomId } = await setup();
      const id = await holdOne(roomId, a.userId);
      for (const action of ['approve', 'reject']) {
        const res = await http()
          .post(heldUrl(roomId, id, action))
          .set(auth(b.token))
          .expect(404);
        expect(JSON.stringify(res.body)).not.toContain(COPIED);
      }
      const revise = await http()
        .post(heldUrl(roomId, id, 'revise'))
        .set(auth(b.token))
        .send({ text: '아무거나' })
        .expect(404);
      expect(JSON.stringify(revise.body)).not.toContain(COPIED);
      const outsider = await signInConnected(t, undefined, '합성C');
      await http().get(`/rooms/${roomId}/held`).set(auth(outsider.token)).expect(403);
      await http()
        .post(heldUrl(roomId, id, 'approve'))
        .set(auth(outsider.token))
        .expect(403);
      const row = await prisma.heldMessage.findUniqueOrThrow({ where: { id } });
      expect(row.status).toBe('pending');
      expect(await roomRows(roomId)).toHaveLength(0);
    });

    it('US2.4 rejecting posts nothing and clears the text and findings at once (D-13)', async () => {
      const { a, roomId, eventsB } = await setup();
      const id = await holdOne(roomId, a.userId);
      await http()
        .post(heldUrl(roomId, id, 'reject'))
        .set(auth(a.token))
        .expect(204);
      await settle();
      const row = await prisma.heldMessage.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ status: 'rejected', text: null, findings: null });
      expect(await roomRows(roomId)).toHaveLength(0);
      expect(eventsB).toHaveLength(0);
    });

    it('US2.5 blocks a private card value without hold even after the card changes (spec 039)', async () => {
      const { a, roomId, eventsB } = await setup();
      const result = await bot(roomId, a.userId, '저는 4만 원까지 괜찮아요');
      expect(result).toEqual({ status: 'denied', reason: 'guard_blocked' });
      expect(await prisma.heldMessage.count({ where: { roomId } })).toBe(0);
      expect(await roomRows(roomId)).toHaveLength(1);
      expect(await roomRows(roomId)).toMatchObject([
        {
          authorKind: 'system',
          text: '지금은 답변을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.',
        },
      ]);
      await settle();
      expect(eventsB).toHaveLength(1);
    });

    it('US2.6 posts a clean revision and keeps the hold when the revision is caught again', async () => {
      const { a, roomId, eventsB } = await setup();
      const id = await holdOne(roomId, a.userId);
      const again = await http()
        .post(heldUrl(roomId, id, 'revise'))
        .set(auth(a.token))
        .send({ text: '그날은 합성야근이라 4만 원 이하로요' })
        .expect(409);
      expect(again.body.reason).toBe('blocked');
      expect(JSON.stringify(again.body)).not.toMatch(/4만|합성야근/);
      expect((await prisma.heldMessage.findUniqueOrThrow({ where: { id } })).status).toBe(
        'pending',
      );
      expect((await roomRows(roomId)).map((row) => row.text)).toEqual([
        '지금은 답변을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.',
      ]);

      const ok = await http()
        .post(heldUrl(roomId, id, 'revise'))
        .set(auth(a.token))
        .send({ text: '적당한 가격이면 좋아요, 연락은 010-0000-4321' })
        .expect(200);
      expect(ok.body).toMatchObject({
        author_kind: 'agent',
        text: `적당한 가격이면 좋아요, 연락은 ${REDACTION_PLACEHOLDER.phone}`,
        protection_labels: ['전화번호 가림'],
      });
      await settle();
      expect(eventsB.map((m) => m.text)).toEqual([
        '지금은 답변을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.',
        `적당한 가격이면 좋아요, 연락은 ${REDACTION_PLACEHOLDER.phone}`,
      ]);
      const row = await prisma.heldMessage.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ status: 'approved', text: null, findings: null });
    });

    it('clears the pending text at its deadline without an owner request', async () => {
      const { a, roomId } = await setup();
      const expiry = t.app.get(HoldExpiry);
      expiry.onModuleDestroy();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        await expiry.onModuleInit();
        const id = await holdOne(roomId, a.userId);
        now = new Date(now.getTime() + HOLD_TTL_MS);
        await vi.advanceTimersByTimeAsync(HOLD_TTL_MS);
        await vi.waitFor(async () =>
          expect(await prisma.heldMessage.findUniqueOrThrow({ where: { id } })).toMatchObject({
            status: 'expired',
            text: null,
            findings: null,
          }),
        );
      } finally {
        expiry.onModuleDestroy();
        vi.useRealTimers();
        await expiry.onModuleInit();
      }
    });

    it('US2.7 expires after one hour, clears the text, and refuses a later approval (D-14)', async () => {
      const { a, roomId } = await setup();
      const id = await holdOne(roomId, a.userId);
      now = new Date(now.getTime() + HOLD_TTL_MS - 1000);
      await t.app.get(HoldExpiry).expireDue();
      expect((await prisma.heldMessage.findUniqueOrThrow({ where: { id } })).status).toBe(
        'pending',
      );
      now = new Date(now.getTime() + 1000);
      await t.app.get(HoldExpiry).expireDue();
      const row = await prisma.heldMessage.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ status: 'expired', text: null, findings: null });
      const res = await http()
        .post(heldUrl(roomId, id, 'approve'))
        .set(auth(a.token))
        .expect(409);
      expect(res.body.reason).toBe('not_pending');
      expect(await roomRows(roomId)).toHaveLength(0);
    });

    it('US2.7 refuses an approval past the deadline even before the sweep runs', async () => {
      const { a, roomId } = await setup();
      const id = await holdOne(roomId, a.userId);
      vi.spyOn(t.app.get(HoldExpiry), 'expireDue').mockResolvedValue(0);
      now = new Date(now.getTime() + HOLD_TTL_MS);
      await http()
        .post(heldUrl(roomId, id, 'reject'))
        .set(auth(a.token))
        .expect(409);
      expect(await roomRows(roomId)).toHaveLength(0);
    });
  });

  describe('US3 check context', () => {
    it('refuses approving a held message when conversation order denies it (012 FR-006)', async () => {
      const { a, roomId } = await setup();
      const id = await holdOne(roomId, a.userId);
      await prisma.message.createMany({
        data: [0, 1, 2].map((i) => ({
          roomId,
          userId: a.userId,
          authorKind: 'agent',
          text: `합성 봇 ${i}`,
          createdAt: new Date(now.getTime() + i + 1),
        })),
      });
      const res = await http()
        .post(heldUrl(roomId, id, 'approve'))
        .set(auth(a.token))
        .expect(409);
      expect(res.body.reason).toBe('consecutive_bot');
      expect(await prisma.heldMessage.findUniqueOrThrow({ where: { id } })).toMatchObject({
        status: 'pending',
      });
      expect(await prisma.message.count({ where: { roomId } })).toBe(3);
    });

    it('does not miss an older bot run behind 50 neutral notices when approving', async () => {
      const { a, roomId } = await setup();
      const id = await holdOne(roomId, a.userId);
      await prisma.message.createMany({
        data: [0, 1, 2].map((i) => ({
          roomId,
          userId: a.userId,
          authorKind: 'agent',
          text: `합성 봇 ${i}`,
        })),
      });
      await prisma.message.createMany({
        data: Array.from({ length: 50 }, (_, i) => ({
          roomId,
          authorKind: 'system' as const,
          kind: 'system' as const,
          text: `합성 공지 ${i}`,
        })),
      });
      const res = await http()
        .post(heldUrl(roomId, id, 'approve'))
        .set(auth(a.token))
        .expect(409);
      expect(res.body.reason).toBe('consecutive_bot');
      expect(await prisma.heldMessage.findUniqueOrThrow({ where: { id } })).toMatchObject({
        status: 'pending',
      });
    });

    it('blocks agent approval and revision after the private card expires', async () => {
      const { a, roomId, eventsB } = await setup(10000);
      const id = await holdOne(roomId, a.userId);
      now = new Date(now.getTime() + 11000);
      await expect(held.approve(a.userId, roomId, id)).rejects.toThrow();
      await expect(held.revise(a.userId, roomId, id, '토요일 좋아요')).rejects.toThrow();
      await settle();
      expect(eventsB).toHaveLength(0);
      expect(await roomRows(roomId)).toHaveLength(0);
    });
    it('US3.2 refuses a proxy message while its card has expired (D-16)', async () => {
      const { a, roomId, eventsB } = await setup(60 * 1000);
      now = new Date(now.getTime() + 2 * 60 * 1000);
      expect(await bot(roomId, a.userId, '저는 4만 원까지 괜찮아요', 'proxy')).toEqual({
        status: 'denied',
        reason: 'card_expired',
      });
      expect(await bot(roomId, a.userId, '토요일 좋아요', 'proxy')).toEqual({
        status: 'denied',
        reason: 'card_expired',
      });
      await settle();
      expect(await roomRows(roomId)).toHaveLength(0);
      expect(await prisma.heldMessage.count({ where: { roomId } })).toBe(0);
      expect(eventsB).toHaveLength(0);
    });
  });

  describe('US4 audit log (spec 018)', () => {
    it.each(['one', 'room'])('rejects pending holds on audit deletion (%s)', async (mode) => {
      const { a, roomId, eventsB } = await setup();
      const id = await holdOne(roomId, a.userId);
      const entry = await prisma.agentAuditEntry.findFirstOrThrow({
        where: { roomId, kind: 'held' },
      });
      await http()
        .delete(mode === 'one' ? `/audit/entries/${entry.id}` : `/audit/rooms/${roomId}/entries`)
        .set(auth(a.token))
        .expect(204);
      await expect(held.revise(a.userId, roomId, id, '수정 완료')).rejects.toThrow();
      expect(await prisma.heldMessage.findUniqueOrThrow({ where: { id } })).toMatchObject({
        status: 'rejected',
        text: null,
        findings: null,
      });
      await settle();
      expect(eventsB).toHaveLength(0);
      expect(await roomRows(roomId)).toHaveLength(0);
    });
    it("US4.1 shows redacted and held decisions in the owner's audit log only", async () => {
      const { a, b, roomId } = await setup();
      await bot(roomId, a.userId, '연락은 010-0000-1111');
      await holdOne(roomId, a.userId);
      const mine = await http()
        .get(`/audit/rooms/${roomId}/entries`)
        .set(auth(a.token))
        .expect(200);
      expect(mine.body.map((e: { kind: string }) => e.kind).sort()).toEqual(['held', 'redacted']);
      for (const e of mine.body) expect(e.created_at).toEqual(expect.any(String));
      expect(mine.body.find((e: { kind: string }) => e.kind === 'held').findings).toEqual([
        { kind: 'other_room', label: '다른 방 내용' },
      ]);
      expect(JSON.stringify(mine.body)).not.toMatch(/0000-1111|송년회는/);
      const theirs = await http()
        .get(`/audit/rooms/${roomId}/entries`)
        .set(auth(b.token))
        .expect(200);
      expect(theirs.body).toEqual([]);
    });

    it('US4.2 leaves no text or findings once the hold is resolved and the entry deleted', async () => {
      const { a, roomId } = await setup();
      const id = await holdOne(roomId, a.userId);
      await http()
        .post(heldUrl(roomId, id, 'reject'))
        .set(auth(a.token))
        .expect(204);
      await http().delete(`/audit/rooms/${roomId}/entries`).set(auth(a.token)).expect(204);
      const stored = JSON.stringify([
        await prisma.heldMessage.findMany({ where: { roomId } }),
        await prisma.agentAuditEntry.findMany({ where: { roomId } }),
        await roomRows(roomId),
      ]);
      expect(stored).not.toMatch(/송년회는|다른 방 내용|other_room/);
    });

    it('rolls back a clean agent post if the audit insert fails', async () => {
      const { a, roomId, eventsB } = await setup();
      vi.spyOn(t.app.get(AuditService), 'record').mockRejectedValueOnce(
        new AuditWriteFailedError(),
      );
      await expect(bot(roomId, a.userId, '안녕', 'agent')).rejects.toBeInstanceOf(
        AuditWriteFailedError,
      );
      await settle();
      expect(eventsB).toHaveLength(0);
      expect(await roomRows(roomId)).toHaveLength(0);
    });

    it('posts nothing when the audit entry cannot be written', async () => {
      const { a, roomId } = await setup();
      await http().post(`/rooms/${roomId}/leave`).set(auth(a.token)).expect(204);
      // Spec 046: leaving also removes room access; no bot can post into a room it left.
      expect((await bot(roomId, a.userId, '안녕', 'agent')).status).toBe('denied');
      expect((await bot(roomId, a.userId, '연락은 010-0000-2222')).status).toBe('denied');
      expect((await bot(roomId, a.userId, '저는 4만 원까지 괜찮아요')).status).toBe('denied');
      expect(await roomRows(roomId)).toHaveLength(0);
      expect(await prisma.heldMessage.count({ where: { roomId } })).toBe(0);
    });
  });

  describe('edge cases', () => {
    it('fails closed when the check throws', async () => {
      const { a, roomId, eventsB } = await setup();
      vi.spyOn(t.app.get(OutputContextBuilder), 'build').mockRejectedValue(new Error('boom'));
      await expect(bot(roomId, a.userId, '토요일 좋아요')).rejects.toBeInstanceOf(
        OutputGateFailedError,
      );
      await settle();
      expect(await roomRows(roomId)).toHaveLength(0);
      expect(eventsB).toHaveLength(0);
    });

    it('posts nothing when the checked text is empty', async () => {
      const { a, roomId } = await setup();
      expect(await bot(roomId, a.userId, '   ', 'agent')).toEqual({
        status: 'denied',
        reason: 'empty',
      });
      expect(await roomRows(roomId)).toHaveLength(0);
    });

    it('posts once when the same hold is approved twice at the same time', async () => {
      const { a, roomId } = await setup();
      const id = await holdOne(roomId, a.userId);
      const results = await Promise.all([
        http()
          .post(heldUrl(roomId, id, 'approve'))
          .set(auth(a.token)),
        http()
          .post(heldUrl(roomId, id, 'approve'))
          .set(auth(a.token)),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await roomRows(roomId)).toHaveLength(1);
    });

    it('logs ids, decisions and counts only', async () => {
      const { a, roomId } = await setup();
      logs.lines = [];
      await bot(roomId, a.userId, '연락은 010-0000-3333');
      const id = await holdOne(roomId, a.userId);
      await http()
        .post(heldUrl(roomId, id, 'reject'))
        .set(auth(a.token))
        .expect(204);
      const joined = logs.lines.join('\n');
      expect(joined).toContain('output_gate.decision');
      expect(joined).not.toMatch(/0000-3333|4만|금액|budget/);
    });
  });
});
