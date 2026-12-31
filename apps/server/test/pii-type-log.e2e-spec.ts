import { ToolName } from '@dadeul/room-protocol';
import { Logger } from '@nestjs/common';
import { AI_GUARD_NOTICE, AI_GUARD_POLICY_VERSION } from '../src/ai-guard/ai-guard.types.js';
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
  hasDatabase,
  type TestApp,
  twoUsersThreeRooms,
} from './helpers.js';

describe.skipIf(!hasDatabase)('PII types stay in the verdict log (spec 039 FR-014)', () => {
  let t: TestApp;
  let world: Awaited<ReturnType<typeof twoUsersThreeRooms>>;
  let detected = '';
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
                  piiEntities: [{ type: 'NAME', match: detected, action: 'BLOCKED' }],
                },
              },
            ]
          : [],
        usage: { sensitiveInformationPolicyUnits: 1 },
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
    vi.restoreAllMocks();
  });

  it.each([
    ['input', 'room name', '가상산책모임'],
    ['input', 'owner display name', '홍가상'],
    ['output', 'author name in a message', '김예시'],
  ] as const)(
    'refuses room.read on %s (%s) with the usual result, notice and audit',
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

      const lines: string[] = [];
      vi.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
        lines.push(String(message));
      });
      detected = match;
      expect(await read()).toEqual({ ok: false, code: 'blocked' });

      const verdicts = lines.filter((line) => line.includes('ai_guard.verdict'));
      expect(JSON.parse(verdicts.at(-1) ?? '{}')).toMatchObject({
        path: 'room_read',
        phase,
        code: 'policy_violation',
        pii_types: ['NAME'],
      });
      expect(lines.join('\n')).not.toContain(match);
      for (const id of [room.id, a.userId, b.userId]) expect(verdicts.join('\n')).not.toContain(id);

      const notices = await db.message.findMany({
        where: { roomId: room.id, authorKind: 'system' },
      });
      expect(notices.map(({ text }) => text)).toEqual([AI_GUARD_NOTICE.blocked]);
      const denied = await db.agentAuditEntry.findMany({
        where: { roomId: room.id, ownerId: a.userId, kind: 'denied' },
      });
      expect(denied.map(({ snapshot }) => snapshot)).toEqual([
        {
          action: 'guard',
          rule: 'ai_guard',
          stage: 'guardrail',
          code: 'policy_violation',
          verdict: 'block',
          policy_version: AI_GUARD_POLICY_VERSION,
        },
      ]);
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
    const page = await (t.app.get(ROOM_ACCESS) as RoomAccess).readRoom(a.userId, rooms.shared, {});
    expect(page?.messages.at(-1)).toMatchObject({ user_id: b.userId, text: '토요일 좋아요' });
    expect(JSON.stringify(page)).not.toContain('김예시');
  });
});
