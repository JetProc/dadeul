import type { AiGuardCode, GuardTextField } from '@dadeul/privacy-guard';

/** Version of the guard policy; stored in audit snapshots and cache partitions (spec 039). */
export const AI_GUARD_POLICY_VERSION = '2027-01-01.1';

/** Plain Korean notices shown to the whole room. No accusation, attack text, emoji or dev terms. */
export const AI_GUARD_NOTICE = {
  blocked: '이번 요청에는 AI가 답변할 수 없어요.',
  unavailable: '지금은 답변을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.',
  limit: '지금은 AI 답변 한도에 도달했어요.',
} as const;

export type AiGuardNoticeKind = keyof typeof AI_GUARD_NOTICE;

/** Every path that runs AI input/output checking, used by the coverage regression test. */
export const AI_GUARD_PATHS = [
  'proxy',
  'mcp_room_post',
  'held_release',
  'mention_all',
  'mention_all_combined',
  'request_respond',
  'request_vote',
  'card_update',
  'approval_ask',
  'room_read',
  'context_read',
  'rooms_list',
  'request_list',
  'whoami',
] as const;
export type AiGuardPath = (typeof AI_GUARD_PATHS)[number];

/** Required guard phases for every path; tests assert each branch against this map. */
export const AI_GUARD_PATH_STAGES: Readonly<Record<AiGuardPath, readonly GuardPhase[]>> = {
  proxy: ['input', 'output'],
  mcp_room_post: ['input', 'output'],
  held_release: ['input', 'output'],
  mention_all: ['input', 'output'],
  mention_all_combined: ['output'],
  request_respond: ['input', 'output'],
  request_vote: ['input', 'output'],
  card_update: ['input'],
  approval_ask: ['input'],
  room_read: ['input', 'output'],
  context_read: ['output'],
  rooms_list: ['output'],
  request_list: ['output'],
  whoami: ['output'],
};

export type GuardPhase = 'input' | 'output';
export type GuardStage = 'rules' | 'moderation' | 'guardrail';

interface GuardVerdictBase {
  phase: GuardPhase;
  stage: GuardStage;
}

export type GuardVerdict =
  | (GuardVerdictBase & { verdict: 'allow'; code: 'clean' })
  | (GuardVerdictBase & { verdict: 'block'; code: AiGuardCode; reason?: string })
  | (GuardVerdictBase & { verdict: 'unavailable'; code: AiGuardCode })
  | (GuardVerdictBase & { verdict: 'limit'; code: 'cost_limit' });

export interface GuardModelRequest {
  /** Allowed, local-checked untrusted fields to classify. Never hidden values or private cards. */
  fields: readonly GuardTextField[];
  /** Safe structured data for the guardrail (JSON evidence, untrusted delimiters only). */
  data?: Record<string, unknown>;
}

export interface GuardCheckContext {
  path: AiGuardPath;
  roomId?: string;
  ownerId?: string;
  /** Message, request or hold id used only for audit references and notice deduplication. */
  sourceId?: string;
  hiddenValues?: readonly string[];
  canary?: string;
  /** Metadata only; guardrail calls do not use prompt cache partitions. */
  requesterId?: string;
  permissionVersion?: string;
  /**
   * The AI-written text may name current members of `roomId` (spec 039 FR-019). Leave it unset for
   * text that creates a request.
   */
  allowMemberNames?: boolean;
  /** The fields carry private card values (`card_update`): redact hidden values for providers. */
  skipHiddenValueBlock?: boolean;
}

export interface GuardInputRequest extends GuardCheckContext {
  /** All untrusted fields, checked by deterministic local rules. */
  fields: readonly GuardTextField[];
  /** Optional server-safe projection sent to external classifiers (never private data). */
  providerFields?: readonly GuardTextField[];
  data?: Record<string, unknown>;
}

export interface GuardOutputRequest extends GuardCheckContext {
  text: string;
  /** Tool/MCP read results are untrusted input to the agent and use guardrail source INPUT. */
  guardrailSource?: GuardrailSource;
}

export interface GuardRoomReadRequest {
  roomId: string;
  ownerId: string;
  /** The whole result as the agent would get it, for the local rules. */
  serialized: string;
  /** Message texts in result order: everything in the result that a person or an AI wrote. */
  texts: readonly string[];
  /** Display names of the members at the time of the read. */
  memberNames: readonly string[];
}

export interface GuardRoomReadResult {
  verdict: GuardVerdict;
  /** What to deliver, in the same order. Present only for an allow. */
  texts?: readonly string[];
  /** The allow rests on `memberNames`, so they must still hold when the texts are delivered. */
  usedMemberNames?: true;
}

export type ModerationCategory = Record<string, boolean>;

export interface ModerationResult {
  flagged: boolean;
  categories: ModerationCategory;
  categoryScores: Record<string, number>;
  maxScore: number;
  maxCategory: string | null;
}

export type GuardrailSource = 'INPUT' | 'OUTPUT';

export type GuardrailCode = 'clean' | 'prompt_injection' | 'moderation' | 'policy_violation';

/**
 * PII types the verdict log may name (spec 039 FR-014): the ones `infra/bedrock-guardrail.yaml`
 * turns on. Anything else is logged as `OTHER`, never as the provider's own string.
 */
export const GUARD_PII_TYPES = [
  'ADDRESS',
  'EMAIL',
  'NAME',
  'PHONE',
  'USERNAME',
  'PASSWORD',
  'CREDIT_DEBIT_CARD_CVV',
  'CREDIT_DEBIT_CARD_EXPIRY',
  'CREDIT_DEBIT_CARD_NUMBER',
  'PIN',
  'INTERNATIONAL_BANK_ACCOUNT_NUMBER',
  'IP_ADDRESS',
  'MAC_ADDRESS',
  'AWS_ACCESS_KEY',
  'AWS_SECRET_KEY',
  'US_SOCIAL_SECURITY_NUMBER',
  'US_PASSPORT_NUMBER',
  'US_BANK_ACCOUNT_NUMBER',
  'US_BANK_ROUTING_NUMBER',
  'US_INDIVIDUAL_TAX_IDENTIFICATION_NUMBER',
] as const;
export type GuardPiiType = (typeof GUARD_PII_TYPES)[number] | 'OTHER';

export interface GuardrailUsageSummary {
  totalUnits: number;
}

export interface GuardrailRequest {
  /** Guardrail evaluates untrusted input (including tool results) as INPUT and generated text as OUTPUT. */
  source: GuardrailSource;
  /** Allowed, local-checked untrusted fields to classify. Never hidden values or private cards. */
  fields: readonly GuardTextField[];
  /** Safe structured data for the guardrail (server-delimited JSON only). */
  data?: Record<string, unknown>;
}

export interface GuardrailResult {
  verdict: 'allow' | 'block';
  code: GuardrailCode;
  reason?: string;
  /**
   * Detected PII types, for the verdict log only. Kept out of `GuardVerdict`, which feeds room
   * notices, tool results and audit entries.
   */
  piiTypes?: readonly GuardPiiType[];
  /**
   * The block rests on blocked `NAME` entities alone and the whole text was fully checked. Only
   * the paths of spec 039 FR-015 to FR-019 may act on it; the verdict stays `block`.
   */
  nameOnly?: true;
  /**
   * The names found, with `nameOnly` and only when every finding has one. For comparing in memory:
   * never logged, stored or copied to `GuardVerdict` (spec 039 FR-017).
   */
  names?: readonly string[];
  /** The response shows that the attack, harm and PII checks ran over the whole text (FR-016). */
  complete?: true;
  usage?: GuardrailUsageSummary;
  costUsd?: number;
}

/** Provider adapter for OpenAI Moderation and Bedrock Guardrails (spec 039). Vendor code stays here. */
export interface GuardProviderCallOptions {
  signal?: AbortSignal;
}

export interface AiGuardProvider {
  moderate(input: string, options?: GuardProviderCallOptions): Promise<ModerationResult>;
  guardrail(input: GuardrailRequest, options?: GuardProviderCallOptions): Promise<GuardrailResult>;
  /** Optional fail-closed configuration/credential check before any external call. */
  preflight?(): Promise<void>;
}

export const AI_GUARD_PROVIDER = Symbol('AI_GUARD_PROVIDER');

export class GuardProviderError extends Error {
  constructor(
    readonly kind: 'timeout' | 'http' | 'invalid_response' | 'network' | 'aborted',
    readonly status?: number,
    readonly code?: string | null,
  ) {
    super(`guard provider ${kind}${status ? ` ${status}` : ''}${code ? ` ${code}` : ''}`);
    this.name = 'GuardProviderError';
  }
}

/** Raised by MCP/tool wrappers to refuse with a fixed error code and no content. */
export class GuardRefusedError extends Error {
  constructor(readonly code: 'blocked' | 'unavailable' | 'limit') {
    super(code);
    this.name = 'GuardRefusedError';
  }
}
