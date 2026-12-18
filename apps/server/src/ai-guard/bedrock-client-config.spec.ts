import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => [] as Record<string, unknown>[]);

vi.mock('@aws-sdk/client-bedrock-runtime', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    BedrockRuntimeClient: class {
      config: Record<string, unknown>;
      constructor(config: Record<string, unknown> = {}) {
        captured.push(config);
        this.config = config;
      }
      async send(): Promise<never> {
        throw new Error('unexpected send');
      }
    },
  };
});

import {
  ALLOWED_BEDROCK_ENDPOINT,
  BedrockGuardrailProvider,
  guardProviderFromEnv,
} from './ai-guard-provider.js';

describe('Bedrock client endpoint pinning (spec 039)', () => {
  beforeEach(() => {
    captured.length = 0;
    delete process.env.AWS_ENDPOINT_URL_BEDROCK_RUNTIME;
  });

  afterEach(() => {
    delete process.env.AWS_ENDPOINT_URL_BEDROCK_RUNTIME;
  });

  it('pins the approved Sydney HTTPS endpoint on both client creation paths even with AWS endpoint env', () => {
    process.env.AWS_ENDPOINT_URL_BEDROCK_RUNTIME = 'https://evil.example';
    new BedrockGuardrailProvider({
      guardrailIdentifier: 'guard1',
      guardrailVersion: '1',
    });
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({
      region: 'ap-southeast-2',
      endpoint: ALLOWED_BEDROCK_ENDPOINT,
    });

    captured.length = 0;
    const provider = guardProviderFromEnv(
      {
        OPENAI_API_KEY: 'k',
        AI_GUARD_PROVIDER_APPROVED: 'true',
        AI_GUARD_BEDROCK_GUARDRAIL_ID: 'guard1',
        AI_GUARD_BEDROCK_GUARDRAIL_VERSION: '1',
      },
      { fetchImpl: vi.fn(async () => new Response('{}', { status: 200 })) as typeof fetch },
    );
    expect(provider).not.toBeNull();
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({
      region: 'ap-southeast-2',
      endpoint: ALLOWED_BEDROCK_ENDPOINT,
    });
  });
});
