import { ToolName } from '@dadeul/room-protocol';
import { Logger } from '@nestjs/common';
import { AI_GUARD_POLICY_VERSION } from '../src/ai-guard/ai-guard.types.js';
import {
  BedrockGuardrailProvider,
  CompositeGuardProvider,
} from '../src/ai-guard/ai-guard-provider.js';
import { ROOM_ACCESS } from '../src/mcp/mcp.controller.js';
import { type RoomAccess, runAgentTool } from '../src/mcp/mcp-tools.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  bindRoomsForUser,
  createTestApp,
  FakeGuardProvider,
  grantIdOf,
  hasDatabase,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';

describe.skipIf(!hasDatabase)('PII types stay in the verdict log (spec 039 FR-014, FR-015)', () => {
  let t: TestApp;
  let world: Awaited<ReturnType<typeof twoUsersThreeRooms>>;
  let detected = '';
  let types = ['NAME'];
  const client = {
    send: async (command: unknown) => {
      const { input } = command as { input: { content: { text: { text: string } }[] } };
      const hit = detected !== '' && input.content.some(({ text }) => text.text.includes(detected));
      return {
        action: hit ? 'GUARDRAIL_INTERVENED' : 'NONE',
        outputs: [],
        assessments: hit
          ? [
              {
                sensitiveInformationPolicy: {
                  piiEntities: types.map((type) => ({ type, match: detected, action: 'BLOCKED' })),
                },
              },
            ]
          : [],
        usage: { contentPolicyUnits: 1, sensitiveInformationPolicyUnits: 1 },
      };
    },
  };

  beforeAll(async () => {
    const bedrock = new BedrockGuardrailProvider(client, {
      guardrailIdentifier: 'gr123',
      guardrailVersion: '1',
    });
    t = await createTestApp(undefined, {
      guardProvider: new CompositeGuardProvider(new FakeGuardProvider(), bedrock),
    });
    world = await twoUsersThreeRooms(t);
  });
  afterAll(async () => {
    await t.app.close();
  });
  afterEach(() => {
    detected = '';
    types = ['NAME'];
    vi.restoreAllMocks();
  });

  it.each([
    ['input', 'room name', '가상산책모임'],
    ['input', 'owner display name', '홍가상'],
    ['output', 'author name in a message', '김예시'],
  ] as const)(
    'lets a lone name through before the read and refuses other findings: %s (%s)',
    async (phase, field, match) => {
      const db = t.app.get(PrismaService);
      const { a, b } = world;
      await db.user.update({
        where: { id: a.userId },
        data: { displayName: field === 'owner display name' ? match : '가나' },
      });
      await db.user.update({
        where: { id: b.userId },
        data: { displayName: field === 'author name in a message' ? match : '다라' },
      });
      const room = await db.room.create({
        data: {
          name: field === 'room name' ? match : '보호 방',
          inviteCode: `pii-${Math.random().toString(36).slice(2)}`,
          ownerId: a.userId,
          members: { create: [{ userId: a.userId }, { userId: b.userId }] },
        },
      });
      await bindRoomsForUser(t, a.userId, [room.id]);
      await db.message.create({
        data: {
          roomId: room.id,
          userId: b.userId,
          authorKind: 'human',
          text: phase === 'output' ? `${match}예요. 토요일 좋아요` : '토요일 좋아요',
          mentions: [a.userId],
        },
      });
      const grant = await db.agentGrant.findUniqueOrThrow({ where: { userId: a.userId } });
      const read = () =>
        runAgentTool(
          {
            userId: a.userId,
            grantId: grant.id,
            clientRowId: 'c',
            provider: 'claude',
            providerVerified: true,
            scopes: ['rooms:read'],
            resource: '',
          },
          t.app.get(ROOM_ACCESS) as RoomAccess,
          ToolName.RoomRead,
          { room_id: room.id },
        );
      // Without a detection the same room is readable, so the refusal below is the guard's.
      expect(await read()).toMatchObject({ ok: true });

      const systemNotices = () =>
        db.message.findMany({ where: { roomId: room.id, authorKind: 'system' } });
      const deniedEntries = () =>
        db.agentAuditEntry.findMany({
          where: { roomId: room.id, ownerId: a.userId, kind: 'denied' },
        });
      const lines: string[] = [];
      vi.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
        lines.push(String(message));
      });
      detected = match;
      // A name alone passes: before the read it is in nothing the AI receives (FR-015), and in a
      // message it is a member's own name (FR-017).
      const passed = await read();
      expect(passed).toMatchObject({ ok: true });
      expect(JSON.stringify(passed).includes(match)).toBe(phase === 'output');
      expect(await systemNotices()).toEqual([]);
      expect(await deniedEntries()).toEqual([]);
      types = ['NAME', 'EMAIL'];
      expect(await read()).toEqual({ ok: false, code: 'blocked' });

      const verdicts = lines.filter((line) => line.includes('ai_guard.verdict'));
      expect(JSON.parse(verdicts.at(-1) ?? '{}')).toMatchObject({
        path: 'room_read',
        phase,
        code: 'policy_violation',
        pii_types: ['EMAIL', 'NAME'],
      });
      expect(lines.join('\n')).not.toContain(match);
      for (const id of [room.id, a.userId, b.userId]) expect(verdicts.join('\n')).not.toContain(id);

      expect(await systemNotices()).toEqual([]);
      expect((await deniedEntries()).map(({ snapshot }) => snapshot)).toEqual([
        {
          action: 'read',
          rule: 'ai_guard',
          stage: 'guardrail',
          code: 'policy_violation',
          verdict: 'block',
          policy_version: AI_GUARD_POLICY_VERSION,
        },
      ]);

      // The exception grants nothing: without the room's permission there is no read.
      types = ['NAME'];
      await db.agentRoomBinding.updateMany({
        where: { roomId: room.id, userId: a.userId },
        data: { revokedAt: new Date() },
      });
      expect(await read()).toEqual({ ok: false, code: 'not_found' });
    },
  );

  it('never sends author display names through the room.read output check', async () => {
    const db = t.app.get(PrismaService);
    const { a, b, rooms } = world;
    await db.user.update({ where: { id: b.userId }, data: { displayName: '김예시' } });
    await db.message.create({
      data: {
        roomId: rooms.shared,
        userId: b.userId,
        authorKind: 'human',
        text: '토요일 좋아요',
        mentions: [a.userId],
      },
    });
    detected = '김예시';
    const page = await (t.app.get(ROOM_ACCESS) as RoomAccess).readRoom(
      a.userId,
      rooms.shared,
      {},
      await grantIdOf(t, a.userId),
    );
    expect(page?.messages.at(-1)).toMatchObject({ user_id: b.userId, text: '토요일 좋아요' });
    expect(JSON.stringify(page)).not.toContain('김예시');
  });
});
