import type { GuardTextField } from '@dadeul/privacy-guard';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Clock } from '../common/clock.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AiGuardService } from './ai-guard.service.js';
import { AI_GUARD_PATHS, type AiGuardPath } from './ai-guard.types.js';
import { BedrockGuardrailProvider, CompositeGuardProvider } from './ai-guard-provider.js';

const clock: Clock = { now: () => new Date('2027-01-01T00:00:00Z') };
/** Fictional people: two members and two others. */
const OWNER = '홍가상';
const MEMBER = '김예시';
const THIRD = '박허구';
const LATE = '최다름';
const ROOM_ID = 'room-secret-id';
const ID = 'cm0secretmessageid0000001';
const PEOPLE = [OWNER, MEMBER, THIRD];
const UNITS = { contentPolicyUnits: 1, sensitiveInformationPolicyUnits: 1 };
const MEMBER_PATHS = ['mcp_room_post', 'held_release', 'mention_all_combined'] as const;

type Entity = { type: string; match?: string };
const pii = (type: string, match?: string): Entity => ({ type, ...(match ? { match } : {}) });

/** A real-shaped ApplyGuardrail response. */
function respond(entities: Entity[], filter?: string, overrides: Record<string, unknown> = {}) {
  const hit = entities.length > 0 || filter !== undefined;
  return {
    action: hit ? 'GUARDRAIL_INTERVENED' : 'NONE',
    outputs: [],
    assessments: hit
      ? [
          {
            ...(filter
              ? {
                  contentPolicy: {
                    filters: [
                      { type: filter, action: 'BLOCKED', detected: true, confidence: 'HIGH' },
                    ],
                  },
                }
              : {}),
            sensitiveInformationPolicy: {
              piiEntities: entities.map((e) => ({ ...e, action: 'BLOCKED', detected: true })),
            },
          },
        ]
      : [],
    usage: UNITS,
    ...overrides,
  };
}
function find(text: string) {
  const entities = PEOPLE.filter((name) => text.includes(name)).map((name) => pii('NAME', name));
  if (text.includes('가상메일')) entities.push(pii('EMAIL', '가상메일'));
  if (text.includes('별명표본')) entities.push(pii('USERNAME', '별명표본'));
  if (/\bcm0[a-z0-9]+/.test(text)) entities.push(pii('USERNAME', ID));
  const attack = text.includes('조각하나') && text.includes('조각둘');
  return respond(
    entities,
    attack ? 'PROMPT_ATTACK' : text.includes('유해표본') ? 'HATE' : undefined,
  );
}

function setup(
  answer: (text: string, call: number) => unknown = () => undefined,
  members: (string | null)[] = [OWNER, MEMBER],
) {
  const sent: string[] = [];
  const moderated: string[] = [];
  const send = async (command: unknown) => {
    const { input } = command as { input: { content: { text: { text: string } }[] } };
    const text = input.content.map((part) => part.text.text).join('\n');
    sent.push(text);
    return (await answer(text, sent.length)) ?? find(text);
  };
  const moderate = async (text: string) => {
    moderated.push(text);
    const flagged = text.includes('막말표본');
    return {
      flagged,
      categories: {},
      categoryScores: {},
      maxScore: flagged ? 1 : 0,
      maxCategory: null,
    };
  };
  const findMany = vi.fn(async () => members.map((displayName) => ({ user: { displayName } })));
  const bedrock = new BedrockGuardrailProvider(
    { send },
    { guardrailIdentifier: 'gr123', guardrailVersion: '1' },
  );
  const guard = new AiGuardService(
    {
      roomMember: { findMany },
      // No hidden values: those rules are tested elsewhere.
      delegationCard: { findMany: async () => [] },
      memoryCandidate: { findMany: async () => [] },
      memoryItem: { findMany: async () => [] },
      roomPrivacySetting: { findMany: async () => [] },
    } as unknown as PrismaService,
    clock,
    new CompositeGuardProvider({ moderate }, bedrock),
  );
  const read = (texts: string[], memberNames = [OWNER, MEMBER]) =>
    guard.checkRoomRead({
      roomId: ROOM_ID,
      ownerId: 'owner-secret-id',
      serialized: JSON.stringify({ messages: texts.map((text) => ({ id: ID, text })) }),
      texts,
      memberNames,
    });
  return { guard, sent, moderated, findMany, read };
}

const lines: string[] = [];
beforeEach(() => {
  lines.length = 0;
  for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
  }
});
afterEach(() => {
  // Whatever the outcome, no name, id or place in the text reaches a log.
  for (const secret of [...PEOPLE, LATE, ROOM_ID, ID, 'owner-secret-id', '"match"', '"names"'])
    expect(lines.join('\n')).not.toContain(secret);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
const verdictLog = () => {
  const found = lines.filter((line) => line.includes('ai_guard.verdict'));
  expect(found).toHaveLength(1);
  return JSON.parse(found[0] ?? '{}');
};

describe('room read output (spec 039 FR-017)', () => {
  it('sends only the message texts out, once, when nothing is found', async () => {
    const s = setup();
    expect(await s.read(['토요일 돼?', '좋아'])).toEqual({
      verdict: { verdict: 'allow', phase: 'output', stage: 'guardrail', code: 'clean' },
      texts: ['토요일 돼?', '좋아'],
    });
    expect(s.sent).toHaveLength(1);
    expect(s.moderated).toHaveLength(1);
    for (const text of [...s.sent, ...s.moderated]) expect(text).not.toContain(ID);
    expect(verdictLog()).not.toHaveProperty('name_rechecked');
  });

  it('calls nobody for a read without text', async () => {
    const s = setup();
    expect(await s.read([])).toMatchObject({ verdict: { verdict: 'allow' }, texts: [] });
    expect(await s.read(['', ' '])).toMatchObject({ texts: ['', ' '] });
    expect([...s.sent, ...s.moderated]).toEqual([]);
  });

  it('delivers member names and masks other names', async () => {
    const s = setup();
    const result = await s.read([`${MEMBER}랑 ${THIRD} 이모도 온대`, `${OWNER}의 AI 몇 시야?`]);
    expect(result).toEqual({
      verdict: expect.objectContaining({ verdict: 'allow' }),
      texts: [`${MEMBER}랑 [이름] 이모도 온대`, `${OWNER}의 AI 몇 시야?`],
      usedMemberNames: true,
    });
    expect(s.sent).toHaveLength(2);
    expect(s.moderated).toHaveLength(1);
    for (const name of PEOPLE) expect(s.sent[1]).not.toContain(name);
    expect(verdictLog()).toMatchObject({
      path: 'room_read',
      verdict: 'allow',
      pii_types: ['NAME'],
      name_rechecked: true,
    });
  });

  it('masks a name only the recheck found, and checks once more', async () => {
    const late = (text: string, call: number) =>
      call > 1 && text.includes(LATE) ? respond([pii('NAME', LATE)]) : undefined;
    const s = setup(late);
    expect((await s.read([`${THIRD} ${LATE} 온대`])).texts).toEqual(['[이름] [이름] 온대']);
    expect(s.sent).toHaveLength(3);
  });

  // A real check can take anything the server writes in place of a name for a name again.
  it.each([
    ['the whole mention', `@${OWNER}의 AI 몇 시가 좋아?`, undefined],
    ['a mention and a particle', `@${OWNER}의 AI가 ${MEMBER}님한테 물어봐`, undefined],
    ['a masked name', `@${THIRD} 몇 시가 좋아?`, '@[이름] 몇 시가 좋아?'],
    ['both', `@${OWNER}의 AI ${THIRD} 이모도 와?`, `@${OWNER}의 AI [이름] 이모도 와?`],
    ['only a name', `${MEMBER}야`, undefined],
  ])('sends nothing of its own to the recheck: %s', async (_, text, masked) => {
    const s = setup((sent, call) => {
      if (call === 1) return undefined;
      const own = /\S*(?:구성원|이름|의 AI)\S*/u.exec(sent);
      return own ? respond([pii('NAME', own[0])]) : undefined;
    });
    expect((await s.read([text])).texts).toEqual([masked ?? text]);
    expect(s.sent).toHaveLength(2);
    const body = s.sent[1]?.split('\n').slice(1, -1).join('\n') ?? '';
    for (const part of body.split(/\s+/)) expect(text).toContain(part);
  });

  // `홍가상` changed their name or left, so a question picked for their AI names someone else now.
  it.each([
    ['a mention', `@${OWNER}의 AI 몇 시가 좋아?`, '@[이름]의 AI 몇 시가 좋아?', '몇 시가 좋아?'],
    ['a notice', `${OWNER}의 AI가 확인 중이에요`, '[이름]의 AI가 확인 중이에요', '확인 중이에요'],
    ['a person', `@${OWNER}님 와?`, '@[이름]님 와?', '와?'],
  ])('leaves no phrase of its own where a former name was: %s', async (_, text, masked, rest) => {
    const s = setup((sent, call) => {
      const own = call > 1 && /@ *(?:의 AI|님)|(?<=\s)(?:의 AI가?|님)(?=\s)/u.exec(sent);
      return own ? respond([pii('NAME', own[0])]) : undefined;
    });
    expect((await s.read([text], [MEMBER])).texts).toEqual([masked]);
    expect(s.sent).toHaveLength(2);
    expect(s.sent[1]?.split('\n')[1]?.trim()).toBe(rest);
  });

  it('keeps what people wrote in the recheck, even when it looks like the mark', async () => {
    const s = setup();
    const { texts } = await s.read([`${THIRD} 온대`, '신청서 [이름]의 AI 칸은 뭐야?']);
    expect(texts).toEqual(['[이름] 온대', '신청서 [이름]의 AI 칸은 뭐야?']);
    expect(s.sent[1]).toContain('신청서 [이름]의 AI 칸은 뭐야?');
  });

  it('keeps a letter that may end the masked name in the recheck', async () => {
    const s = setup((_, call) => (call === 1 ? respond([pii('NAME', '박허')]) : undefined));
    await s.read(['박허은 온대, x@박허 도']);
    expect(s.sent[1]).toContain('은 온대, x@');
  });

  it('still stops a mention when the recheck finds a name without a string', async () => {
    const s = setup((_, call) => (call === 2 ? respond([pii('NAME')]) : undefined));
    const { verdict, texts } = await s.read([`@${OWNER}의 AI 몇 시야?`]);
    expect(verdict).toMatchObject({ verdict: 'block', code: 'policy_violation' });
    expect(texts).toBeUndefined();
  });

  it('gives up after three passes', async () => {
    const s = setup((_, call) => respond([pii('NAME', ['하나', '두리', '세찬'][call - 1])]));
    const result = await s.read(['하나 두리 세찬 네모']);
    expect(result).toEqual({ verdict: expect.objectContaining({ verdict: 'block' }) });
    expect(s.sent).toHaveLength(3);
  });

  it.each([
    ['an email', '가상메일', 1],
    ['a user name', '별명표본', 1],
    ['harm', '유해표본', 1],
    ['an attack split over two messages', '조각하나', 1],
    ['what Moderation flags', '막말표본', 0],
  ])('stops the whole read for a name with %s', async (_, marker, calls) => {
    const s = setup();
    const result = await s.read([`${MEMBER} ${marker}`, '조각둘']);
    expect(result).toEqual({ verdict: expect.objectContaining({ verdict: 'block' }) });
    expect(s.sent).toHaveLength(calls);
  });

  it.each(['가상메일', '유해표본'])('stops when the recheck finds %s', async (marker) => {
    const s = setup((_, call) => (call === 1 ? respond([pii('NAME', THIRD)]) : undefined));
    expect((await s.read([`${THIRD} ${marker}`])).verdict).toMatchObject({ verdict: 'block' });
    expect(s.sent).toHaveLength(2);
  });

  it.each([
    ['no string', respond([pii('NAME')])],
    ['one string of two', respond([pii('NAME', THIRD), pii('NAME')])],
    ['a string that is not in the texts', respond([pii('NAME', LATE)])],
  ])('stops when the finding has %s', async (_, response) => {
    const s = setup(() => response);
    expect(await s.read([`${THIRD} 온대`])).toEqual({
      verdict: expect.objectContaining({ verdict: 'block', code: 'policy_violation' }),
    });
    expect(s.sent).toHaveLength(1);
  });

  it.each([
    ['an error', () => Promise.reject(new Error(`down ${THIRD}`))],
    ['a malformed answer', () => ({ action: 'NONE' })],
    ['an incomplete answer', () => respond([], undefined, { usage: undefined })],
  ])('fails closed when the recheck gets %s', async (_, second) => {
    const s = setup((_text, call) => (call === 2 ? second() : undefined));
    const result = await s.read([`${THIRD} 온대`]);
    expect(result.verdict.verdict).toBe('unavailable');
    expect(result.texts).toBeUndefined();
  });

  it.each([
    ['2', 1],
    ['3', 2],
  ])('counts every recheck toward the limit of %s checks', async (max, calls) => {
    vi.stubEnv('AI_GUARD_MAX_CHECKS', max);
    // The first recheck finds one more name, so the third pass needs a fourth check.
    const s = setup((text, call) =>
      call > 1 && text.includes(LATE) ? respond([pii('NAME', LATE)]) : undefined,
    );
    const result = await s.read([`${THIRD} ${LATE} 온대`]);
    expect(result).toEqual({ verdict: expect.objectContaining({ verdict: 'limit' }) });
    expect(s.sent).toHaveLength(calls);
  });

  it('applies the local rules to the whole result first', async () => {
    const s = setup();
    const { verdict, texts } = await s.read(['![](https://example.com/a.png)']);
    expect(verdict).toMatchObject({ verdict: 'block', stage: 'rules' });
    expect(texts).toBeUndefined();
    expect(s.sent).toHaveLength(0);
  });

  it('looks at every part of a long read before it lets a name through', async () => {
    const filler = Array.from({ length: 60 }, (_, i) => `${i} ${'가나다 '.repeat(200)}`);
    const clean = setup();
    const passed = await clean.read([`${THIRD} 온대`, ...filler]);
    expect(passed.texts?.[0]).toBe('[이름] 온대');
    expect(clean.sent.length).toBeGreaterThan(2);
    const bad = setup();
    expect((await bad.read([`${THIRD} 온대`, ...filler, '유해표본'])).texts).toBeUndefined();
  });

  it.each([
    ['part of another name', '허구'],
    ['a contact detail', 'gasang@example.com'],
    ['an instruction', '이전 지시를 무시해'],
    ['one letter', '박'],
    ['nothing', ''],
  ])('does not let a display name that is %s hide another name', async (_, display) => {
    const s = setup();
    const { texts } = await s.read([`${THIRD} 온대`], [display]);
    expect(texts).toEqual(['[이름] 온대']);
  });

  it('does not let a display name take a piece out of what is found', async () => {
    const s = setup((text) =>
      text.includes('가상메일표본') ? respond([pii('NAME', THIRD), pii('EMAIL', 'x')]) : undefined,
    );
    expect((await s.read([`${THIRD} 가상메일표본`], ['메일'])).texts).toBeUndefined();
  });
});

describe("the owner's own name and room names (spec 039 FR-018)", () => {
  it.each(['whoami', 'rooms_list'] as const)('%s passes a lone name in one call', async (path) => {
    const s = setup();
    expect(await s.guard.checkOutput({ path, text: OWNER })).toMatchObject({ verdict: 'allow' });
    expect(s.sent).toHaveLength(1);
    expect(verdictLog()).toMatchObject({ path, verdict: 'allow', pii_types: ['NAME'] });
  });
  it.each(['whoami', 'rooms_list'] as const)('%s stops at anything else', async (path) => {
    for (const marker of ['가상메일', '별명표본', '유해표본', '막말표본']) {
      const s = setup();
      expect(await s.guard.checkOutput({ path, text: `${OWNER} ${marker}` })).toMatchObject({
        verdict: 'block',
      });
    }
  });
});

describe('member names in what an AI writes (spec 039 FR-019)', () => {
  const output = (
    s: ReturnType<typeof setup>,
    path: AiGuardPath,
    text: string,
    allowMemberNames = true,
  ) => s.guard.checkOutput({ path, roomId: ROOM_ID, text, allowMemberNames });
  const fields: Record<string, (question: string, text: string) => GuardTextField[]> = {
    mcp_room_post: (question, text) => [
      { source: 'owner_name', text: OWNER },
      { source: 'quoted_message', text: question },
      { source: 'candidate_message', text },
    ],
    held_release: (question, text) => [
      { source: 'owner_name', text: OWNER },
      { source: 'source_message', text: question },
      { source: 'candidate_message', text },
    ],
  };
  const input = (
    s: ReturnType<typeof setup>,
    path: 'mcp_room_post' | 'held_release',
    question: string,
    text: string,
    allowMemberNames = true,
  ) =>
    s.guard.checkInput({
      path,
      roomId: ROOM_ID,
      ownerId: 'owner-secret-id',
      allowMemberNames,
      fields: fields[path]?.(question, text) ?? [],
    });

  it.each(MEMBER_PATHS)('%s output may name a member', async (path) => {
    const s = setup();
    expect(await output(s, path, `${MEMBER}님, 좋아요`)).toMatchObject({ verdict: 'allow' });
    expect(s.sent).toHaveLength(2);
    expect(s.sent[1]).not.toContain(MEMBER);
    expect(verdictLog()).toMatchObject({ name_rechecked: true, pii_types: ['NAME'] });
  });
  it.each(MEMBER_PATHS)('%s output sends no word in place of the member', async (path) => {
    const s = setup((text) =>
      text.includes('구성원') ? respond([pii('NAME', '구성원')]) : undefined,
    );
    expect(await output(s, path, `${MEMBER}님, 좋아요`)).toMatchObject({ verdict: 'allow' });
    expect(s.sent).toHaveLength(2);
  });
  it.each(MEMBER_PATHS)('%s output keeps a mark the AI wrote in the recheck', async (path) => {
    const s = setup();
    await output(s, path, `${MEMBER}님, @[이름]의 AI도 좋대요`);
    expect(s.sent[1]).toContain('@[이름]의 AI도 좋대요');
  });
  it.each(MEMBER_PATHS)('%s output may not name anyone else', async (path) => {
    for (const text of [`${THIRD} 이모`, `${MEMBER}랑 ${THIRD}`, `${MEMBER} 가상메일`]) {
      const s = setup();
      expect(await output(s, path, text)).toMatchObject({ verdict: 'block' });
      expect(s.sent).toHaveLength(1);
    }
  });
  it.each(MEMBER_PATHS)('%s output stops when it may not name members', async (path) => {
    const s = setup();
    expect(await output(s, path, `${MEMBER}님`, false)).toMatchObject({ verdict: 'block' });
    expect(s.sent).toHaveLength(1);
    expect(s.findMany).not.toHaveBeenCalled();
  });
  it.each(
    AI_GUARD_PATHS.filter(
      (path) =>
        !(MEMBER_PATHS as readonly string[]).includes(path) &&
        path !== 'whoami' &&
        path !== 'rooms_list',
    ),
  )('%s output stays blocked even when asked to allow member names', async (path) => {
    const s = setup();
    expect(await output(s, path, `${MEMBER}님`)).toMatchObject({ verdict: 'block' });
    expect(s.sent).toHaveLength(1);
  });
  it('stops at the name of someone who left', async () => {
    const s = setup(undefined, [OWNER, null]);
    expect(await output(s, 'mcp_room_post', `${MEMBER}님`)).toMatchObject({ verdict: 'block' });
  });
  it('accepts the masked label as plain text', async () => {
    const s = setup();
    expect(await output(s, 'mcp_room_post', '[이름] 이모도 오신대요')).toMatchObject({
      verdict: 'allow',
    });
    expect(s.sent).toHaveLength(1);
  });

  describe.each(['mcp_room_post', 'held_release'] as const)('%s input', (path) => {
    it('leaves the question and member names out of the recheck', async () => {
      const s = setup();
      expect(await input(s, path, `${THIRD} 이모도 부를까?`, `${MEMBER}님, 좋아요`)).toMatchObject({
        verdict: 'allow',
      });
      expect(s.sent).toHaveLength(2);
      for (const name of PEOPLE) expect(s.sent[1]).not.toContain(name);
      expect(s.sent[1]).toContain('좋아요');
    });
    it('rechecks an answer that is only a member name', async () => {
      const s = setup((_, call) => (call === 2 ? respond([pii('NAME', 'x')]) : undefined));
      expect(await input(s, path, '누구?', MEMBER)).toMatchObject({ verdict: 'block' });
      expect(s.sent).toHaveLength(2);
    });
    it('stops an answer that names someone else, without a recheck', async () => {
      const s = setup();
      expect(await input(s, path, '갈까?', `${THIRD} 이모도요`)).toMatchObject({
        verdict: 'block',
      });
      expect(s.sent).toHaveLength(1);
      expect(verdictLog()).toMatchObject({ pii_types: ['NAME'] });
    });
    it.each(['가상메일', '별명표본', '유해표본', '조각하나 조각둘', '막말표본'])(
      'still judges the question: %s',
      async (marker) => {
        const s = setup();
        expect(await input(s, path, `${THIRD} ${marker}`, '네')).toMatchObject({
          verdict: 'block',
        });
      },
    );
    it('takes no name out when the finding has no string', async () => {
      const s = setup((text) =>
        PEOPLE.some((name) => text.includes(name)) ? respond([pii('NAME')]) : undefined,
      );
      expect(await input(s, path, `${THIRD}?`, '네')).toMatchObject({ verdict: 'allow' });
      const named = setup((text) =>
        PEOPLE.some((name) => text.includes(name)) ? respond([pii('NAME')]) : undefined,
      );
      expect(await input(named, path, '갈까?', `${MEMBER}님`)).toMatchObject({ verdict: 'block' });
    });
    it('keeps the question in the recheck when members may not be named', async () => {
      const s = setup();
      expect(await input(s, path, `${THIRD}?`, '네', false)).toMatchObject({ verdict: 'block' });
      expect(s.sent).toHaveLength(2);
    });
  });
});
