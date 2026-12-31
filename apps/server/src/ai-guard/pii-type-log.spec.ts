import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Clock } from '../common/clock.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AiGuardService } from './ai-guard.service.js';
import { AI_GUARD_POLICY_VERSION, type GuardVerdict } from './ai-guard.types.js';
import { BedrockGuardrailProvider, CompositeGuardProvider } from './ai-guard-provider.js';

const clock: Clock = { now: () => new Date('2026-12-31T00:00:00Z') };
const ROOM_ID = 'room-secret-id';
const OWNER_ID = 'owner-secret-id';
const ROOM_NAME = '가상산책모임';
const OWNER_NAME = '홍가상';
const AUTHOR_NAME = '김예시';

type Entity = { type: string; match: string; action: 'BLOCKED' };

/** Fake ApplyGuardrail: reports each entity whose text is in the request, as Bedrock would. */
function guardFor(entities: Entity[], extra: Record<string, unknown> = {}) {
  const send = vi.fn(async (command: unknown) => {
    const { input } = command as { input: { content: { text: { text: string } }[] } };
    const text = input.content.map((part) => part.text.text).join('\n');
    const found = entities.filter(({ match }) => text.includes(match));
    const blocked = found.length > 0 || Object.keys(extra).length > 0;
    return {
      action: blocked ? 'GUARDRAIL_INTERVENED' : 'NONE',
      outputs: blocked ? [{ text: 'Request could not be checked.' }] : [],
      assessments: [
        {
          ...extra,
          sensitiveInformationPolicy: {
            piiEntities: found.map((entity) => ({ ...entity, detected: true })),
          },
        },
      ],
      usage: { sensitiveInformationPolicyUnits: 1 },
    };
  });
  const moderate = async () => ({
    flagged: false,
    categories: {},
    categoryScores: {},
    maxScore: 0,
    maxCategory: null,
  });
  const bedrock = new BedrockGuardrailProvider(
    { send },
    { guardrailIdentifier: 'gr123', guardrailVersion: '1' },
  );
  return new AiGuardService(
    {} as PrismaService,
    clock,
    new CompositeGuardProvider({ moderate }, bedrock),
  );
}

const readInput = (guard: AiGuardService) =>
  guard.checkInput({
    path: 'room_read',
    roomId: ROOM_ID,
    ownerId: OWNER_ID,
    fields: [
      { source: 'room_name', text: ROOM_NAME },
      { source: 'owner_name', text: OWNER_NAME },
      { source: 'cursor', text: '{}' },
    ],
  });
const readOutput = (guard: AiGuardService) =>
  guard.checkOutput({
    path: 'room_read',
    roomId: ROOM_ID,
    ownerId: OWNER_ID,
    // Read results carry user ids, so an author's name appears only inside message text.
    text: JSON.stringify({
      messages: [{ user_id: 'u1', text: `${AUTHOR_NAME}예요. 토요일 좋아요` }],
    }),
  });

describe('detected PII types in the verdict log (spec 039 FR-014)', () => {
  const lines: string[] = [];
  beforeEach(() => {
    lines.length = 0;
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '));
      });
    }
  });
  afterEach(() => vi.restoreAllMocks());

  const name = (match: string): Entity => ({ type: 'NAME', match, action: 'BLOCKED' });

  it.each([
    ['input', 'room name', 'EMAIL', ROOM_NAME, readInput],
    ['input', 'owner display name', 'EMAIL', OWNER_NAME, readInput],
    ['output', 'author name in a message', 'NAME', AUTHOR_NAME, readOutput],
  ] as const)(
    'blocks room_read %s on a finding in the %s and logs only the type %s',
    async (phase, _field, type, match, run) => {
      const verdict = await run(guardFor([{ type, match, action: 'BLOCKED' }]));
      // The whole returned verdict: callers build notices, tool results and audit rows from it.
      expect(verdict).toEqual<GuardVerdict>({
        verdict: 'block',
        phase,
        stage: 'guardrail',
        code: 'policy_violation',
        reason: 'sensitive_information',
      });
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0] ?? '{}')).toEqual({
        event: 'ai_guard.verdict',
        path: 'room_read',
        phase,
        stage: 'guardrail',
        verdict: 'block',
        code: 'policy_violation',
        pii_types: [type],
        policy_version: AI_GUARD_POLICY_VERSION,
      });
      for (const secret of [ROOM_NAME, OWNER_NAME, AUTHOR_NAME, ROOM_ID, OWNER_ID])
        expect(lines.join('\n')).not.toContain(secret);
    },
  );

  it('logs a fixed value for an unknown type, never the provider string', async () => {
    const verdict = await readInput(
      guardFor([{ type: `NEW_${OWNER_NAME}`, match: OWNER_NAME, action: 'BLOCKED' }]),
    );
    expect(verdict).toMatchObject({ verdict: 'block', code: 'policy_violation' });
    expect(JSON.parse(lines[0] ?? '{}').pii_types).toEqual(['OTHER']);
    expect(lines.join('\n')).not.toContain(OWNER_NAME);
  });

  it('adds no types to an allowed check or to a block for another reason', async () => {
    expect((await readInput(guardFor([]))).verdict).toBe('allow');
    const attack = {
      contentPolicy: {
        filters: [{ type: 'PROMPT_ATTACK', action: 'BLOCKED', confidence: 'HIGH' }],
      },
    };
    expect(await readInput(guardFor([name(OWNER_NAME)], attack))).toMatchObject({
      verdict: 'block',
      code: 'prompt_injection',
    });
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).not.toContain('pii_types');
  });
});
