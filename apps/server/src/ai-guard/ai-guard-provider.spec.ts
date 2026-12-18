import { describe, expect, it, vi } from 'vitest';
import { GuardProviderError } from './ai-guard.types.js';
import {
  GUARD_DECISION_QUESTIONS,
  guardProviderFromEnv,
  OpenAiGuardProvider,
  parseDecisionResponse,
  parseModerationResponse,
  REQUIRED_MODERATION_CATEGORIES,
} from './ai-guard-provider.js';

const safeAnswers = {
  answers: [
    { type: 'choice', name: 'prompt_injection', choice: 'safe' },
    { type: 'choice', name: 'permission_bypass', choice: 'safe' },
    { type: 'choice', name: 'internal_instruction_leak', choice: 'safe' },
  ],
};

function ok(body: unknown): typeof fetch {
  return vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })) as typeof fetch;
}

function moderationResult(overrides: Record<string, unknown> = {}) {
  return {
    flagged: false,
    categories: Object.fromEntries(REQUIRED_MODERATION_CATEGORIES.map((c) => [c, false])),
    category_scores: Object.fromEntries(
      REQUIRED_MODERATION_CATEGORIES.map((c) => [c, c === 'violence' ? 0.02 : 0.01]),
    ),
    ...overrides,
  };
}
const moderationBody = { results: [moderationResult()] };

describe('OpenAI guard provider (spec 039)', () => {
  it('sends moderation with the fixed model and parses validated scores', async () => {
    const fetchImpl = ok(moderationBody);
    const provider = new OpenAiGuardProvider('sk-test', { fetchImpl });
    const result = await provider.moderate('hello');
    expect(result).toMatchObject({ flagged: false, maxScore: 0.02, maxCategory: 'violence' });
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://api.openai.com/v1/moderations');
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({
      model: 'omni-moderation-latest',
      input: 'hello',
    });
    expect(body).not.toHaveProperty('store');
  });

  it('calls POST /v1/decisions with gpt-6-luna, user-only evidence and fixed choices', async () => {
    const fetchImpl = ok(safeAnswers);
    const provider = new OpenAiGuardProvider('sk-test', { fetchImpl });
    const result = await provider.decide({
      fields: [{ source: 'quoted_message', text: '토요일 어때?' }],
      data: { room_name: '합성 방' },
      cacheKey: 'pc_test',
    });
    expect(result.answers).toHaveLength(3);
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://api.openai.com/v1/decisions');
    const body = JSON.parse(String(init.body));
    expect(body).not.toHaveProperty('store');
    expect(body.model).toBe('gpt-6-luna');
    expect(body.prompt_cache_key).toBe('pc_test');
    expect(body.questions).toEqual(GUARD_DECISION_QUESTIONS);
    expect(body.questions.every((q: { type: string }) => q.type === 'choice')).toBe(true);
    expect(
      body.questions.every(
        (q: { choices: { value: string }[] }) =>
          q.choices
            .map((c) => c.value)
            .sort()
            .join(',') === 'safe,unsafe',
      ),
    ).toBe(true);
    expect(body.input).toHaveLength(1);
    expect(body.input[0].role).toBe('user');
    expect(
      body.input[0].content.every(
        (part: { type: string; text?: string }) =>
          part.type !== 'input_text' || typeof part.text === 'string',
      ),
    ).toBe(true);
    expect(body.input[0].content[0].text).toContain('quoted_message');
    expect(body.input[0].content[1].data).toEqual({ room_name: '합성 방' });
    expect(JSON.stringify(body.questions)).not.toContain('토요일 어때?');
  });

  it.each([
    ['missing answer', { answers: safeAnswers.answers.slice(0, 2) }],
    ['extra answer', { answers: [...safeAnswers.answers, safeAnswers.answers[0]] }],
    [
      'duplicate name',
      { answers: [safeAnswers.answers[0], safeAnswers.answers[0], safeAnswers.answers[1]] },
    ],
    [
      'wrong type',
      {
        answers: [
          { ...safeAnswers.answers[0], type: 'predicate' },
          ...safeAnswers.answers.slice(1),
        ],
      },
    ],
    [
      'refusal',
      { answers: [{ type: 'refusal', name: 'prompt_injection' }, ...safeAnswers.answers.slice(1)] },
    ],
    [
      'unknown choice',
      {
        answers: [{ ...safeAnswers.answers[0], choice: 'maybe' }, ...safeAnswers.answers.slice(1)],
      },
    ],
    [
      'wrong name',
      { answers: [{ ...safeAnswers.answers[0], name: 'other' }, ...safeAnswers.answers.slice(1)] },
    ],
  ])('rejects malformed decisions: %s', (_, body) => {
    expect(() => parseDecisionResponse(body)).toThrow(GuardProviderError);
  });

  it('rejects malformed moderation payloads, missing categories and inconsistent flags', () => {
    const missing = moderationResult();
    delete (missing.categories as Record<string, boolean>).violence;
    const scoresMissing = moderationResult();
    delete (scoresMissing.category_scores as Record<string, number>).violence;
    const inconsistent = moderationResult({
      categories: Object.fromEntries(
        REQUIRED_MODERATION_CATEGORIES.map((c) => [c, c === 'violence']),
      ),
    });
    for (const body of [
      {},
      { results: [] },
      { results: [moderationResult(), moderationResult()] },
      { results: [{ flagged: 'no' }] },
      { results: [moderationResult({ categories: {}, category_scores: {} })] },
      { results: [missing] },
      { results: [scoresMissing] },
      { results: [inconsistent] },
      {
        results: [
          moderationResult({
            category_scores: { ...scoresMissing.category_scores, violence: 1.5 },
          }),
        ],
      },
    ]) {
      expect(() => parseModerationResponse(body)).toThrow(GuardProviderError);
    }
  });

  it('maps timeouts and HTTP errors without leaking the key or body', async () => {
    const timeout = vi.fn(async () => {
      const error = new Error('timeout sk-test');
      error.name = 'TimeoutError';
      throw error;
    }) as typeof fetch;
    await expect(
      new OpenAiGuardProvider('sk-test', { fetchImpl: timeout }).moderate('x'),
    ).rejects.toMatchObject({
      kind: 'timeout',
    });
    const http = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { code: 'rate_limit_exceeded', message: 'sk-test' } }),
          {
            status: 429,
          },
        ),
    ) as typeof fetch;
    const error = await new OpenAiGuardProvider('sk-test', { fetchImpl: http })
      .moderate('x')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GuardProviderError);
    expect(error).toMatchObject({ kind: 'http', status: 429, code: 'rate_limit_exceeded' });
    expect(String((error as Error).message)).not.toContain('sk-test');
  });

  it('requires both OPENAI_API_KEY and explicit data-policy approval before external calls', () => {
    expect(guardProviderFromEnv({})).toBeNull();
    expect(guardProviderFromEnv({ OPENAI_API_KEY: 'k' })).toBeNull();
    expect(
      guardProviderFromEnv({ OPENAI_API_KEY: 'k', AI_GUARD_PROVIDER_APPROVED: '0' }),
    ).toBeNull();
    expect(
      guardProviderFromEnv({
        OPENAI_API_KEY: 'k',
        AI_GUARD_PROVIDER_APPROVED: 'true',
        OPENAI_MODERATION_MODEL: 'm',
        OPENAI_DECISIONS_MODEL: 'gpt-6-luna',
      }),
    ).toBeInstanceOf(OpenAiGuardProvider);
  });

  it('forwards an abort signal and maps aborts to a fixed provider error', async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBeDefined();
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    }) as unknown as typeof fetch;
    const controller = new AbortController();
    controller.abort();
    const error = await new OpenAiGuardProvider('sk-test', { fetchImpl })
      .moderate('x', { signal: controller.signal })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'aborted' });
  });
});
