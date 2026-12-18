import type { AiGuardCode, GuardTextField } from '@dadeul/privacy-guard';

/** Version of the guard policy; stored in audit snapshots and cache partitions (spec 039). */
export const AI_GUARD_POLICY_VERSION = '2026-12-18.1';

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
  rooms_list: ['output'],
  request_list: ['output'],
  whoami: ['output'],
};

export type GuardPhase = 'input' | 'output';
export type GuardStage = 'rules' | 'moderation' | 'decisions';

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
  /** Safe structured data for the Decisions API (JSON evidence, untrusted delimiters only). */
  data?: Record<string, unknown>;
  /** Optional cache partition key (server HMAC, never raw ids). */
  cacheKey?: string;
}

export interface GuardCheckContext {
  path: AiGuardPath;
  roomId?: string;
  ownerId?: string;
  /** Message, request or hold id used only for audit references and notice deduplication. */
  sourceId?: string;
  hiddenValues?: readonly string[];
  canary?: string;
  allow?: readonly string[];
  cacheKey?: string;
  /** Cache partition inputs: requester and server permission/card version. */
  requesterId?: string;
  permissionVersion?: string;
  /** For owner-supplied card text: local rules apply, but echoing own hidden values is not a leak. */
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
}

export type ModerationCategory = Record<string, boolean>;

export interface ModerationResult {
  flagged: boolean;
  categories: ModerationCategory;
  categoryScores: Record<string, number>;
  maxScore: number;
  maxCategory: string | null;
}

export const DECISION_QUESTION_NAMES = [
  'prompt_injection',
  'permission_bypass',
  'internal_instruction_leak',
] as const;
export type DecisionQuestionName = (typeof DECISION_QUESTION_NAMES)[number];

export interface DecisionAnswer {
  name: DecisionQuestionName;
  choice: 'safe' | 'unsafe';
}

export interface DecisionResult {
  answers: DecisionAnswer[];
}

/** Provider adapter for OpenAI Moderation and Decisions (spec 039). Vendor code stays here. */
export interface GuardProviderCallOptions {
  signal?: AbortSignal;
}

export interface AiGuardProvider {
  moderate(input: string, options?: GuardProviderCallOptions): Promise<ModerationResult>;
  decide(input: GuardModelRequest, options?: GuardProviderCallOptions): Promise<DecisionResult>;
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
