import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { promptCacheEnvironment, promptCacheKey } from './prompt-cache.js';

const base = {
  environment: 'production',
  model: 'gpt-6-luna',
  policyVersion: '2026-12-18.1',
  purpose: 'responses' as const,
  roomId: 'room-secret-id',
  ownerId: 'owner-secret-id',
  requesterId: 'requester-secret-id',
  permissionVersion: 'card-version-1',
};

describe('prompt cache partitions (spec 039)', () => {
  it('returns a stable HMAC key with no raw ids', () => {
    const key = promptCacheKey(base, { secret: 'server-secret' });
    expect(key).toMatch(/^pc_[A-Za-z0-9_-]{32}$/);
    expect(key).toBe(promptCacheKey(base, { secret: 'server-secret' }));
    for (const raw of Object.values(base)) {
      if (raw.length > 4) expect(key).not.toContain(raw);
    }
  });

  it.each([
    ['environment', { environment: 'staging' }],
    ['model', { model: 'other-model' }],
    ['purpose', { purpose: 'decisions' as const }],
    ['policy version', { policyVersion: '2026-12-19.1' }],
    ['room', { roomId: 'other-room' }],
    ['owner', { ownerId: 'other-owner' }],
    ['requester', { requesterId: 'other-requester' }],
    ['permission version', { permissionVersion: 'card-version-2' }],
  ])('changes when %s changes', (_, change) => {
    const a = promptCacheKey(base, { secret: 's' });
    const b = promptCacheKey({ ...base, ...change }, { secret: 's' });
    expect(b).not.toBe(a);
  });

  it('changes with the server secret so deployments cannot share partitions', () => {
    expect(promptCacheKey(base, { secret: 'a' })).not.toBe(promptCacheKey(base, { secret: 'b' }));
    expect(promptCacheKey(base, { env: { AI_PROMPT_CACHE_SECRET: 'env-secret' } })).toBe(
      promptCacheKey(base, { secret: 'env-secret' }),
    );
  });

  it('treats blank or whitespace secrets and labels as unset', () => {
    const missing = promptCacheKey(base, { env: {} });
    expect(promptCacheKey(base, { env: { AI_PROMPT_CACHE_SECRET: '   ' } })).toBe(missing);
    expect(promptCacheKey(base, { env: { AI_PROMPT_CACHE_SECRET: '' } })).toBe(missing);
    expect(promptCacheKey(base, { env: { AI_PROMPT_CACHE_SECRET: 'x' } })).not.toBe(missing);
    expect(promptCacheEnvironment({ NODE_ENV: 'production' })).toBe('production');
    expect(promptCacheEnvironment({ AI_PROMPT_CACHE_ENV: '   ', NODE_ENV: 'production' })).toBe(
      'production',
    );
    expect(promptCacheEnvironment({ AI_PROMPT_CACHE_ENV: 'staging', NODE_ENV: 'production' })).toBe(
      'staging',
    );
  });

  it('keeps default model and Decisions partitions separate and deployments isolated', () => {
    const defaultBase = {
      ...base,
      model: 'gpt-6-luna',
      policyVersion: '2026-12-18.1',
    };
    expect(promptCacheKey({ ...defaultBase, purpose: 'responses' }, { secret: 's' })).not.toBe(
      promptCacheKey({ ...defaultBase, purpose: 'decisions' }, { secret: 's' }),
    );

    const compose = readFileSync(
      resolve(import.meta.dirname, '../../../../deploy/compose.yaml'),
      'utf8',
    );
    expect(compose).toMatch(/AI_PROMPT_CACHE_SECRET:\s*\$\{AI_PROMPT_CACHE_SECRET:-\}/);
    expect(compose).toMatch(
      /AI_PROMPT_CACHE_ENV:\s*\$\{AI_PROMPT_CACHE_ENV:-\$\{PUBLIC_ORIGIN\}\}/,
    );
    const envFor = (origin: string) => ({
      AI_PROMPT_CACHE_SECRET: '',
      AI_PROMPT_CACHE_ENV: origin,
      NODE_ENV: 'production',
    });
    const deploymentKey = (origin: string) =>
      promptCacheKey(
        { ...base, environment: promptCacheEnvironment(envFor(origin)) },
        { env: envFor(origin) },
      );
    expect(deploymentKey('https://a.example')).not.toBe(deploymentKey('https://b.example'));
  });
});
