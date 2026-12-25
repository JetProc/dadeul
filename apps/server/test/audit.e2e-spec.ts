import { checkOutput } from '@dadeul/privacy-guard';
import type { LoggerService } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AI_GUARD_PROVIDER } from '../src/ai-guard/ai-guard.types.js';
import { AppModule } from '../src/app.module.js';
import {
  AUDIT_RETENTION_DAYS,
  AuditService,
  AuditWriteFailedError,
} from '../src/audit/audit.service.js';
import { DevOutboxMailer, MAILER } from '../src/auth/mailer.js';
import { CLOCK, type Clock } from '../src/common/clock.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  FakeGuardProvider,
  hasDatabase,
  listenOnLoopback,
  signIn,
  signInConnected,
  type TestApp,
} from './helpers.js';

/** Collects every log line so specs can check what reaches the operational log (US3.3). */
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

const DAY_MS = 24 * 60 * 60 * 1000;

describe.skipIf(!hasDatabase)('agent audit log (e2e, database, spec 018)', () => {
  let t: TestApp;
  let audit: AuditService;
  let prisma: PrismaService;
  const logs = new CaptureLogger();
  let now = new Date();
  const clock: Clock = { now: () => now };
  const http = () => request(t.app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  let previousBudgetKey: string | undefined;
  beforeAll(async () => {
    const outbox = new DevOutboxMailer();
    previousBudgetKey = process.env.AI_GUARD_BUDGET_KEY;
    process.env.AI_GUARD_BUDGET_KEY = `audit-${Math.random().toString(36).slice(2)}`;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AI_GUARD_PROVIDER)
      .useValue(new FakeGuardProvider())
      .overrideProvider(MAILER)
      .useValue(outbox)
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    const app = moduleRef.createNestApplication({ logger: logs });
    t = { app, url: await listenOnLoopback(app), outbox };
    audit = app.get(AuditService);
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await t.app.close();
    if (previousBudgetKey === undefined) delete process.env.AI_GUARD_BUDGET_KEY;
    else process.env.AI_GUARD_BUDGET_KEY = previousBudgetKey;
  });

  beforeEach(() => {
    now = new Date();
  });

  /** Owner A and member B in a fresh room, plus one synthetic message in it. */
  async function setup() {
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
      .send({ invite_code: room.body.inviteCode ?? room.body.invite_code })
      .expect(200);
    const roomId: string = room.body.id;
    const message = await prisma.message.create({
      data: {
        roomId,
        userId: a.userId,
        authorKind: 'agent',
        text: '합성 메시지: 금요일 7시 어때요',
      },
    });
    return { a, b, roomId, messageId: message.id };
  }

  const list = (token: string, roomId: string) =>
    http().get(`/audit/rooms/${roomId}/entries`).set(auth(token)).expect(200);

  it.each(['direct', 'expired', 'audit-deleted'])(
    'T025 records only direct owner rejection (%s)',
    async (mode) => {
      const { a, roomId } = await setup();
      const hold = await prisma.heldMessage.create({
        data: {
          roomId,
          ownerId: a.userId,
          authorKind: 'proxy',
          createdAt: now,
          expiresAt: new Date(now.getTime() + 3600000),
          text: '합성 비공개',
          findings: [{ kind: 'disclosure' }],
        },
      });
      if (mode === 'expired') now = hold.expiresAt;
      // Deleting a pending audit entry also resolves the hold without an explicit rejection.
      if (mode === 'audit-deleted') {
        await audit.record({
          kind: 'held',
          roomId,
          ownerId: a.userId,
          answerer: 'proxy',
          holdId: hold.id,
          findings: [],
        });
        await http().delete(`/audit/rooms/${roomId}/entries`).set(auth(a.token)).expect(204);
      }
      const reject = () =>
        http().post(`/rooms/${roomId}/held/${hold.id}/reject`).set(auth(a.token));
      if (mode === 'direct') {
        const failure = vi
          .spyOn(audit, 'record')
          .mockRejectedValueOnce(new AuditWriteFailedError());
        try {
          await reject().expect(500);
        } finally {
          failure.mockRestore();
        }
        expect(
          await prisma.heldMessage.findUniqueOrThrow({ where: { id: hold.id } }),
        ).toMatchObject({ status: 'pending', text: hold.text, findings: hold.findings });
      }
      const responses = await Promise.all([reject(), reject()]);
      expect(responses.map((r) => r.status).sort()).toEqual(
        mode === 'direct' ? [204, 409] : [409, 409],
      );
      expect(await prisma.message.count({ where: { roomId } })).toBe(1); // setup message only
      expect(await prisma.heldMessage.findUniqueOrThrow({ where: { id: hold.id } })).toMatchObject({
        status: mode === 'expired' ? 'expired' : 'rejected',
        text: null,
        findings: null,
      });
      const entries = await prisma.agentAuditEntry.findMany({ where: { roomId } });
      expect(entries).toHaveLength(mode === 'direct' ? 1 : 0);
      if (mode === 'direct')
        expect(entries[0]).toMatchObject({
          kind: 'owner_rejected',
          ownerId: a.userId,
          answerer: 'proxy',
          refs: { holdId: hold.id },
          snapshot: null,
        });
    },
  );

  it('shows the owner a read entry by reference, and marks deleted messages (A-01)', async () => {
    const { a, roomId, messageId } = await setup();
    await audit.record({
      kind: 'read',
      roomId,
      ownerId: a.userId,
      answerer: 'agent',
      messageIds: [messageId],
    });
    let res = await list(a.token, roomId);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({
      kind: 'read',
      answerer: 'agent',
      messages: [{ id: messageId, deleted: false, text: '합성 메시지: 금요일 7시 어때요' }],
    });
    const row = await prisma.agentAuditEntry.findUniqueOrThrow({ where: { id: res.body[0].id } });
    expect(JSON.stringify(row)).not.toContain('금요일');

    await prisma.message.delete({ where: { id: messageId } });
    res = await list(a.token, roomId);
    expect(res.body[0].messages).toEqual([{ id: messageId, deleted: true }]);
  });

  it('records a refused read as an attempt with nothing seen (A-05)', async () => {
    const { a, roomId } = await setup();
    await audit.record({
      kind: 'denied',
      action: 'read',
      roomId,
      ownerId: a.userId,
      answerer: 'agent',
    });
    const res = await list(a.token, roomId);
    expect(res.body).toEqual([
      expect.objectContaining({ kind: 'denied', action: 'read', messages: [] }),
    ]);
  });

  it('stores labels but not the redacted value or other-room text (A-02, FR-004)', async () => {
    const { a, roomId, messageId } = await setup();
    const copied = '다른 방의 합성 비밀 약속 장소는 가상역 9번 출구입니다';
    const redacted = checkOutput('연락은 010-0000-1234 로 주세요');
    const held = checkOutput(`그쪽 방에서 ${copied}`, { otherRoomTexts: [copied] });
    await audit.record({
      kind: 'redacted',
      roomId,
      ownerId: a.userId,
      answerer: 'agent',
      messageId,
      findings: redacted.findings,
    });
    await audit.record({
      kind: 'held',
      roomId,
      ownerId: a.userId,
      answerer: 'agent',
      holdId: 'hold-synthetic',
      findings: held.findings,
    });

    const res = await list(a.token, roomId);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain('1234');
    expect(body).not.toContain('가상역');
    expect(res.body.map((e: { kind: string }) => e.kind).sort()).toEqual(['held', 'redacted']);
    const rows = await prisma.agentAuditEntry.findMany({ where: { roomId } });
    expect(JSON.stringify(rows)).not.toMatch(/1234|가상역/);
  });

  it('hides entries from another member and answers unknown and foreign ids alike (US3.1)', async () => {
    const { a, b, roomId, messageId } = await setup();
    const id = await audit.record({
      kind: 'post',
      roomId,
      ownerId: a.userId,
      answerer: 'agent',
      messageId,
    });

    expect((await list(b.token, roomId)).body).toEqual([]);
    const foreign = await http().delete(`/audit/entries/${id}`).set(auth(b.token)).expect(404);
    const unknown = await http()
      .delete('/audit/entries/does-not-exist')
      .set(auth(b.token))
      .expect(404);
    expect(foreign.body).toEqual(unknown.body);
    await http().delete(`/audit/rooms/${roomId}/entries`).set(auth(b.token)).expect(204);
    expect(await prisma.agentAuditEntry.count({ where: { id } })).toBe(1);
  });

  it('accepts only a signed-in person (US3.2, A-06)', async () => {
    const { roomId } = await setup();
    await http().get(`/audit/rooms/${roomId}/entries`).expect(401);
    await http().get(`/audit/rooms/${roomId}/entries`).set(auth('not-a-session')).expect(401);
  });

  it('logs ids and kinds only (US3.3)', async () => {
    const { a, roomId, messageId } = await setup();
    const decision = checkOutput('연락은 010-0000-9876 로 주세요');
    logs.lines = [];
    const id = await audit.record({
      kind: 'redacted',
      roomId,
      ownerId: a.userId,
      answerer: 'agent',
      messageId,
      findings: decision.findings,
    });
    await list(a.token, roomId);
    await http().delete(`/audit/entries/${id}`).set(auth(a.token)).expect(204);
    const text = logs.lines.join('\n');
    expect(text).toContain(id);
    expect(text).not.toMatch(/9876|합성 메시지|금요일/);
    expect(text).not.toContain(a.token);
  });

  it('deletes one entry and leaves the room message (US4.1)', async () => {
    const { a, roomId, messageId } = await setup();
    const id = await audit.record({
      kind: 'post',
      roomId,
      ownerId: a.userId,
      answerer: 'agent',
      messageId,
    });
    await http().delete(`/audit/entries/${id}`).set(auth(a.token)).expect(204);
    expect(await prisma.agentAuditEntry.count({ where: { id } })).toBe(0);
    expect(await prisma.message.count({ where: { id: messageId } })).toBe(1);
  });

  it('bulk-deletes only that owner and that room (US4.2)', async () => {
    const one = await setup();
    const two = await setup();
    const rec = (ownerId: string, roomId: string, messageId: string) =>
      audit.record({ kind: 'read', roomId, ownerId, answerer: 'agent', messageIds: [messageId] });
    await rec(one.a.userId, one.roomId, one.messageId);
    await rec(one.b.userId, one.roomId, one.messageId);
    await rec(two.a.userId, two.roomId, two.messageId);

    await http().delete(`/audit/rooms/${one.roomId}/entries`).set(auth(one.a.token)).expect(204);
    expect(await prisma.agentAuditEntry.count({ where: { ownerId: one.a.userId } })).toBe(0);
    expect(await prisma.agentAuditEntry.count({ where: { ownerId: one.b.userId } })).toBe(1);
    expect(await prisma.agentAuditEntry.count({ where: { roomId: two.roomId } })).toBe(1);
  });

  it('removes entries when the room is deleted (US5.1)', async () => {
    const { a, roomId, messageId } = await setup();
    await audit.record({ kind: 'post', roomId, ownerId: a.userId, answerer: 'agent', messageId });
    await prisma.room.delete({ where: { id: roomId } });
    expect(await prisma.agentAuditEntry.count({ where: { roomId } })).toBe(0);
  });

  it("removes the leaver's entries for that room at once, and only theirs (US5.2, A-03)", async () => {
    const { a, b, roomId, messageId } = await setup();
    await audit.record({ kind: 'post', roomId, ownerId: a.userId, answerer: 'agent', messageId });
    await audit.record({ kind: 'post', roomId, ownerId: b.userId, answerer: 'proxy', messageId });
    await http().post(`/rooms/${roomId}/leave`).set(auth(a.token)).expect(204);
    expect(await prisma.agentAuditEntry.count({ where: { roomId, ownerId: a.userId } })).toBe(0);
    expect(await prisma.agentAuditEntry.count({ where: { roomId, ownerId: b.userId } })).toBe(1);
  });

  it(`keeps entries for at most ${AUDIT_RETENTION_DAYS} days (US5.3, A-04)`, async () => {
    const { a, roomId, messageId } = await setup();
    const start = new Date();
    now = start;
    const old = await audit.record({
      kind: 'post',
      roomId,
      ownerId: a.userId,
      answerer: 'agent',
      messageId,
    });
    now = new Date(start.getTime() + DAY_MS);
    const recent = await audit.record({
      kind: 'post',
      roomId,
      ownerId: a.userId,
      answerer: 'agent',
      messageId,
    });

    // Backdate the two rows instead of moving the purge clock far into the future: the test
    // database is shared across spec files, and a future cutoff would purge other tests' entries.
    await prisma.agentAuditEntry.update({
      where: { id: old },
      data: { createdAt: new Date(start.getTime() - (AUDIT_RETENTION_DAYS + 1) * DAY_MS) },
    });
    await prisma.agentAuditEntry.update({
      where: { id: recent },
      data: { createdAt: new Date(start.getTime() - DAY_MS) },
    });
    now = start;
    expect((await list(a.token, roomId)).body.map((e: { id: string }) => e.id)).toEqual([recent]);
    await audit.purgeExpired();
    expect(await prisma.agentAuditEntry.count({ where: { id: old } })).toBe(0);
    expect(await prisma.agentAuditEntry.count({ where: { id: recent } })).toBe(1);
  });

  it('fails closed with a fixed message when the entry cannot be stored (A-08)', async () => {
    const { a } = await setup();
    logs.lines = [];
    const missingRoom = 'synthetic-missing-room-id';
    const error = await audit
      .record({
        kind: 'read',
        roomId: missingRoom,
        ownerId: a.userId,
        answerer: 'agent',
        messageIds: [],
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuditWriteFailedError);
    expect((error as Error).message).toBe('Audit log unavailable');
    expect(logs.lines.join('\n')).not.toContain(missingRoom);
    expect(logs.lines.join('\n')).not.toContain(a.userId);
  });

  it('refuses to record for someone who left the room (A-03)', async () => {
    const { a, roomId, messageId } = await setup();
    await http().post(`/rooms/${roomId}/leave`).set(auth(a.token)).expect(204);
    await expect(
      audit.record({ kind: 'post', roomId, ownerId: a.userId, answerer: 'agent', messageId }),
    ).rejects.toBeInstanceOf(AuditWriteFailedError);
    expect(await prisma.agentAuditEntry.count({ where: { roomId, ownerId: a.userId } })).toBe(0);
  });

  it('answers non-members and unknown rooms with the same 403 (FR-003)', async () => {
    const { roomId } = await setup();
    const outsider = await signInConnected(t);
    for (const req of [
      (id: string) => http().get(`/audit/rooms/${id}/entries`),
      (id: string) => http().delete(`/audit/rooms/${id}/entries`),
    ]) {
      const foreign = await req(roomId).set(auth(outsider.token)).expect(403);
      const unknown = await req('synthetic-no-such-room').set(auth(outsider.token)).expect(403);
      expect(foreign.body).toEqual(unknown.body);
    }
  });

  it('hides and purges entries exactly 30 days old, and purges at start-up (A-04)', async () => {
    const { a, roomId, messageId } = await setup();
    const start = new Date();
    now = start;
    const id = await audit.record({
      kind: 'post',
      roomId,
      ownerId: a.userId,
      answerer: 'agent',
      messageId,
    });
    // Backdate the row instead of moving the purge clock into the future: the database is shared
    // with other spec files, and a future cutoff would purge their entries too.
    await prisma.agentAuditEntry.update({
      where: { id },
      data: { createdAt: new Date(start.getTime() - AUDIT_RETENTION_DAYS * DAY_MS) },
    });
    now = start;
    expect((await list(a.token, roomId)).body).toEqual([]);

    audit.onModuleInit();
    await vi.waitFor(async () => {
      expect(await prisma.agentAuditEntry.count({ where: { id } })).toBe(0);
    });
  });

  it('logs a room deletion only after the leave commits', async () => {
    const { a, roomId } = await setup();
    logs.lines = [];
    await prisma
      .$transaction(async (tx) => {
        await audit.deleteRoomIn(tx, a.userId, roomId);
        throw new Error('synthetic rollback');
      })
      .catch(() => undefined);
    expect(logs.lines.join('\n')).not.toContain('audit.room_deleted');

    await http().post(`/rooms/${roomId}/leave`).set(auth(a.token)).expect(204);
    expect(logs.lines.join('\n')).toContain('audit.room_deleted');
  });
});
