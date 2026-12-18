import { createHmac, randomBytes } from 'node:crypto';
import { AI_GUARD_POLICY_VERSION } from './ai-guard.types.js';

/** Process-local fallback when no deployment secret is configured (never logged or sent raw). */
const PROCESS_SECRET = randomBytes(32).toString('base64url');

export interface PromptCacheContext {
  /** Deployment/environment label, e.g. production or staging. */
  environment: string;
  /** Answer or classifier model id. */
  model: string;
  /** Policy version; changing guard policy must not reuse old cache partitions. */
  policyVersion?: string;
  /** API purpose: model answers and classifier decisions never share a partition. */
  purpose: 'responses' | 'decisions';
  roomId: string;
  ownerId: string;
  requesterId: string;
  /** Server version of the relevant permissions/card/scope state. */
  permissionVersion: string;
}

export interface PromptCacheKeyOptions {
  secret?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Server-side HMAC partition for OpenAI prompt caching (spec 039 FR-006). Inputs are hashed so
 * raw room, owner or requester ids never appear in the key; changing any of environment, model,
 * policy, room, owner, requester or permission version yields a different partition and private
 * data is never shared between users. The key is only a routing hint, never an access control.
 */
/** Empty or whitespace values are unset, so Docker Compose empty defaults cannot act as keys. */
function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function promptCacheKey(
  context: PromptCacheContext,
  options: PromptCacheKeyOptions = {},
): string {
  const secret =
    nonEmpty(options.secret) ??
    nonEmpty(options.env?.AI_PROMPT_CACHE_SECRET) ??
    nonEmpty(process.env.AI_PROMPT_CACHE_SECRET) ??
    PROCESS_SECRET;
  const policyVersion = context.policyVersion ?? AI_GUARD_POLICY_VERSION;
  const material = JSON.stringify([
    'ai-guard-prompt-cache-v1',
    nonEmpty(context.environment) ?? 'unknown',
    context.model,
    policyVersion,
    context.purpose,
    context.roomId,
    context.ownerId,
    context.requesterId,
    context.permissionVersion,
  ]);
  const digest = createHmac('sha256', secret).update(material).digest('base64url');
  return `pc_${digest.slice(0, 32)}`;
}

/** Environment label used in cache partitions; explicit override keeps staging/prod separate. */
export function promptCacheEnvironment(env: NodeJS.ProcessEnv = process.env): string {
  return nonEmpty(env.AI_PROMPT_CACHE_ENV) ?? nonEmpty(env.NODE_ENV) ?? 'development';
}
