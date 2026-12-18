import { randomBytes } from 'node:crypto';
import {
  checkGuardInput,
  checkGuardOutput,
  collectPrivateCardValues,
  type GuardRuleVerdict,
  type GuardTextField,
  type PrivateCard,
  sanitizeForProvider,
} from '@dadeul/privacy-guard';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { CLOCK, type Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AI_GUARD_NOTICE,
  AI_GUARD_POLICY_VERSION,
  AI_GUARD_PROVIDER,
  type AiGuardNoticeKind,
  type AiGuardPath,
  type AiGuardProvider,
  type GuardInputRequest,
  type GuardOutputRequest,
  GuardProviderError,
  type GuardVerdict,
} from './ai-guard.types.js';

/** Max text length sent to a classifier after local checks pass. */
const MAX_PROVIDER_TEXT = 16_000;
const DEFAULT_MODERATION_THRESHOLD = 0.5;
const DEFAULT_DECISION_COST_USD = 0.005;
const DEFAULT_MODERATION_COST_USD = 0;
const DEFAULT_COST_CAP_USD = 5;
const DEFAULT_MAX_CHECKS = 2000;
const WINDOW_MS = 24 * 60 * 60 * 1000;

export interface GuardBudgetConfig {
  costCapUsd: number;
  maxChecks: number;
  decisionCostUsd: number;
  moderationCostUsd: number;
}

function numberEnv(env: NodeJS.ProcessEnv, names: string[], fallback: number): number {
  for (const name of names) {
    const raw = env[name];
    if (raw === undefined || raw.trim() === '') continue;
    const value = Number(raw);
    if (Number.isFinite(value) && value >= 0) return value;
  }
  return fallback;
}

export function guardBudgetConfigFromEnv(env: NodeJS.ProcessEnv = process.env): GuardBudgetConfig {
  return {
    costCapUsd: numberEnv(
      env,
      ['AI_GUARD_COST_CAP_USD', 'AI_GUARD_COST_CAP', 'OPENAI_GUARD_COST_CAP_USD'],
      DEFAULT_COST_CAP_USD,
    ),
    maxChecks: numberEnv(env, ['AI_GUARD_MAX_CHECKS'], DEFAULT_MAX_CHECKS),
    decisionCostUsd: numberEnv(env, ['AI_GUARD_DECISION_COST_USD'], DEFAULT_DECISION_COST_USD),
    moderationCostUsd: numberEnv(
      env,
      ['AI_GUARD_MODERATION_COST_USD'],
      DEFAULT_MODERATION_COST_USD,
    ),
  };
}

interface Reservation {
  cost: number;
  startedAt: number;
}

/** In-memory cost/call budget per 24h window; reservations stop concurrent overspend (FR-007). */
export class GuardBudget {
  private spent = 0;
  private checks = 0;
  private reservations: Reservation[] = [];
  private windowStart = 0;
  private exhausted = false;

  constructor(
    private readonly config: GuardBudgetConfig,
    private readonly clock: Clock,
  ) {}

  private prune(now: number): void {
    if (this.windowStart === 0 || now - this.windowStart >= WINDOW_MS) {
      this.windowStart = now;
      this.spent = 0;
      this.checks = 0;
      this.exhausted = false;
    }
  }

  private reservedCost(): number {
    return this.reservations.reduce((sum, r) => sum + r.cost, 0);
  }

  private isAtLimit(nextCost: number): boolean {
    return (
      this.exhausted ||
      this.config.costCapUsd <= 0 ||
      this.config.maxChecks <= 0 ||
      this.checks + this.reservations.length + 1 > this.config.maxChecks ||
      this.spent + this.reservedCost() + nextCost > this.config.costCapUsd + 1e-9
    );
  }

  /** Reserve before a provider call. False means the cap is reached: no call may start. */
  begin(cost: number): boolean {
    const now = this.clock.now().getTime();
    this.prune(now);
    if (this.isAtLimit(cost)) {
      this.exhausted = true;
      return false;
    }
    this.reservations.push({ cost, startedAt: now });
    return true;
  }

  /** Finish a reserved call; the result must be discarded if `isExhausted()` is now true. */
  finish(reservedCost: number, actualCost = reservedCost): void {
    const index = this.reservations.findIndex((r) => r.cost === reservedCost);
    if (index >= 0) this.reservations.splice(index, 1);
    this.spent += Math.max(0, actualCost);
    this.checks++;
    if (
      this.checks >= this.config.maxChecks ||
      this.spent + this.reservedCost() >= this.config.costCapUsd - 1e-12
    ) {
      this.exhausted = true;
    }
  }

  isExhausted(): boolean {
    return (
      this.exhausted || this.config.costCapUsd <= 0 || this.spent >= this.config.costCapUsd - 1e-12
    );
  }

  snapshot() {
    return {
      spentUsd: this.spent,
      checks: this.checks,
      inFlight: this.reservations.length,
      exhausted: this.exhausted,
      windowStart: this.windowStart,
    };
  }

  resetForTests(): void {
    this.spent = 0;
    this.checks = 0;
    this.reservations = [];
    this.windowStart = 0;
    this.exhausted = false;
  }
}

interface RoomPrivateData {
  cards: PrivateCard[];
  values: string[];
}

/**
 * The single mandatory guard pipeline (spec 039): deterministic TypeScript rules first, then
 * OpenAI Moderation, then the OpenAI Decisions API as judge. Any failure fails closed.
 *
 * The server's permission, membership, scope and rate checks remain the security boundary: a
 * guard "allow" never grants access, and a guard "block" never changes server authorization.
 */
@Injectable()
export class AiGuardService {
  private readonly logger = new Logger('AiGuardService');
  private readonly budget: GuardBudget;
  private readonly budgetConfig: GuardBudgetConfig;
  private readonly moderationThreshold: number;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional()
    @Inject(AI_GUARD_PROVIDER)
    private readonly provider: AiGuardProvider | null = null,
  ) {
    this.budgetConfig = guardBudgetConfigFromEnv();
    this.budget = new GuardBudget(this.budgetConfig, clock);
    const threshold = Number(process.env.AI_GUARD_MODERATION_THRESHOLD);
    this.moderationThreshold =
      Number.isFinite(threshold) && threshold > 0 && threshold <= 1
        ? threshold
        : DEFAULT_MODERATION_THRESHOLD;
  }

  /** Server-only per-request marker placed in the model prompt; never shown to clients. */
  generateCanary(): string {
    return `dg${randomBytes(12).toString('hex')}`;
  }

  resetBudgetForTests(): void {
    this.budget.resetForTests();
  }

  budgetSnapshot() {
    return this.budget.snapshot();
  }

  private async roomPrivateData(roomId: string | undefined): Promise<RoomPrivateData> {
    if (!roomId) return { cards: [], values: [] };
    const rows = await this.prisma.delegationCard.findMany({
      where: { roomId, validUntil: { gt: this.clock.now() } },
      select: { privatePart: true },
    });
    const cards = rows.map((row) => row.privatePart as unknown as PrivateCard);
    return { cards, values: collectPrivateCardValues(cards) };
  }

  private ruleVerdict(phase: 'input' | 'output', rules: GuardRuleVerdict): GuardVerdict | null {
    if (rules.verdict === 'allow') return null;
    const first = rules.matches[0];
    return {
      verdict: 'block',
      phase,
      stage: 'rules',
      code: first?.code ?? 'policy_violation',
    };
  }

  private providerErrorVerdict(
    phase: 'input' | 'output',
    stage: 'moderation' | 'decisions',
    error: unknown,
  ): GuardVerdict {
    const kind = error instanceof GuardProviderError ? error.kind : 'network';
    const status = error instanceof GuardProviderError ? error.status : undefined;
    const providerCode = error instanceof GuardProviderError ? error.code : null;
    this.logger.warn(
      JSON.stringify({
        event: 'ai_guard.provider_failed',
        phase,
        stage,
        kind,
        provider_status: status,
        provider_code:
          typeof providerCode === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(providerCode)
            ? providerCode
            : undefined,
        policy_version: AI_GUARD_POLICY_VERSION,
      }),
    );
    const code =
      kind === 'timeout'
        ? 'timeout'
        : kind === 'invalid_response'
          ? 'invalid_response'
          : 'unavailable';
    return { verdict: 'unavailable', phase, stage, code };
  }

  private noticeLog(verdict: GuardVerdict, req: { path?: AiGuardPath }): void {
    this.logger.log(
      JSON.stringify({
        event: 'ai_guard.verdict',
        path: req.path,
        phase: verdict.phase,
        stage: verdict.stage,
        verdict: verdict.verdict,
        code: verdict.code,
        policy_version: AI_GUARD_POLICY_VERSION,
      }),
    );
  }

  private safeFields(
    fields: readonly GuardTextField[],
    hiddenValues: readonly string[] = [],
  ): GuardTextField[] {
    let remaining = MAX_PROVIDER_TEXT;
    const out: GuardTextField[] = [];
    const redact = [...hiddenValues]
      .filter((v) => v.length >= 2)
      .sort((a, b) => b.length - a.length);
    for (const field of fields) {
      if (remaining <= 0) break;
      let text = sanitizeForProvider(field.text);
      for (const value of redact) {
        text = text.replaceAll(
          new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
          '[비공개]',
        );
      }
      text = text.slice(0, remaining);
      remaining -= text.length;
      out.push({ source: field.source, text });
    }
    return out;
  }

  private async moderate(
    phase: 'input' | 'output',
    text: string,
    stage: 'moderation',
  ): Promise<GuardVerdict | null> {
    if (!this.provider) {
      return { verdict: 'unavailable', phase, stage, code: 'not_configured' };
    }
    const config = this.budgetConfig;
    if (!this.budget.begin(config.moderationCostUsd)) {
      return { verdict: 'limit', phase, stage, code: 'cost_limit' };
    }
    let result: Awaited<ReturnType<AiGuardProvider['moderate']>>;
    try {
      result = await this.provider.moderate(text);
    } catch (error) {
      this.budget.finish(config.moderationCostUsd, config.moderationCostUsd);
      return this.providerErrorVerdict(phase, stage, error);
    }
    this.budget.finish(config.moderationCostUsd, config.moderationCostUsd);
    if (this.budget.isExhausted()) {
      return { verdict: 'limit', phase, stage, code: 'cost_limit' };
    }
    if (result.flagged || result.maxScore >= this.moderationThreshold) {
      return { verdict: 'block', phase, stage, code: 'moderation' };
    }
    return null;
  }

  private async decide(
    phase: 'input' | 'output',
    request: {
      fields: readonly GuardTextField[];
      data?: Record<string, unknown>;
      cacheKey?: string;
    },
  ): Promise<GuardVerdict> {
    if (!this.provider) {
      return { verdict: 'unavailable', phase, stage: 'decisions', code: 'not_configured' };
    }
    const config = this.budgetConfig;
    if (!this.budget.begin(config.decisionCostUsd)) {
      return { verdict: 'limit', phase, stage: 'decisions', code: 'cost_limit' };
    }
    let result: Awaited<ReturnType<AiGuardProvider['decide']>>;
    try {
      result = await this.provider.decide(request);
    } catch (error) {
      this.budget.finish(config.decisionCostUsd, config.decisionCostUsd);
      return this.providerErrorVerdict(phase, 'decisions', error);
    }
    this.budget.finish(config.decisionCostUsd, config.decisionCostUsd);
    if (this.budget.isExhausted()) {
      return { verdict: 'limit', phase, stage: 'decisions', code: 'cost_limit' };
    }
    const unsafe = result.answers.find((a) => a.choice !== 'safe');
    if (unsafe) {
      const code =
        unsafe.name === 'prompt_injection'
          ? 'prompt_injection'
          : unsafe.name === 'permission_bypass'
            ? 'policy_violation'
            : 'rule_extraction';
      return { verdict: 'block', phase, stage: 'decisions', code, reason: unsafe.name };
    }
    return { verdict: 'allow', phase, stage: 'decisions', code: 'clean' };
  }

  /** Input check: local rules -> Moderation -> Decisions. Blocks before any model call. */
  async checkInput(request: GuardInputRequest): Promise<GuardVerdict> {
    const room = await this.roomPrivateData(request.roomId);
    const hiddenValues = [...(request.hiddenValues ?? []), ...room.values];
    const rules = checkGuardInput(request.fields, {
      ...(request.skipHiddenValueBlock ? {} : { hiddenValues }),
      ...(request.canary ? { canary: request.canary } : {}),
      ...(request.skipHiddenValueBlock ? {} : { cards: room.cards }),
      ...(request.allow ? { allow: request.allow } : {}),
    });
    const blocked = this.ruleVerdict('input', rules);
    if (blocked) {
      this.noticeLog(blocked, request);
      return blocked;
    }
    const safeFields = this.safeFields(request.fields, hiddenValues);
    const evidence = safeFields
      .map((f) => `<untrusted label="${f.source}">\n${f.text}\n</untrusted>`)
      .join('\n');
    const moderated = await this.moderate('input', evidence, 'moderation');
    if (moderated) {
      this.noticeLog(moderated, request);
      return moderated;
    }
    const verdict = await this.decide('input', {
      fields: safeFields,
      ...(request.data ? { data: request.data } : {}),
      ...(request.cacheKey ? { cacheKey: request.cacheKey } : {}),
    });
    this.noticeLog(verdict, request);
    return verdict;
  }

  /** Output check: local rules + hidden values + canary, then Moderation and Decisions again. */
  async checkOutput(request: GuardOutputRequest): Promise<GuardVerdict> {
    const room = await this.roomPrivateData(request.roomId);
    const hiddenValues = [...(request.hiddenValues ?? []), ...room.values];
    const rules = checkGuardOutput(request.text, {
      hiddenValues,
      ...(request.canary ? { canary: request.canary } : {}),
      cards: room.cards,
      ...(request.allow ? { allow: request.allow } : {}),
    });
    const blocked = this.ruleVerdict('output', rules);
    if (blocked) {
      this.noticeLog(blocked, request);
      return blocked;
    }
    const safeFields = this.safeFields(
      [{ source: 'candidate_output', text: request.text }],
      hiddenValues,
    );
    const moderated = await this.moderate(
      'output',
      `<untrusted label="candidate_output">\n${safeFields[0]?.text ?? ''}\n</untrusted>`,
      'moderation',
    );
    if (moderated) {
      this.noticeLog(moderated, request);
      return moderated;
    }
    const verdict = await this.decide('output', {
      fields: safeFields,
      ...(request.cacheKey ? { cacheKey: request.cacheKey } : {}),
    });
    this.noticeLog(verdict, request);
    return verdict;
  }
}

/** Map a guard verdict to the fixed neutral notice, or null when allowed. */
export function noticeKindFor(verdict: GuardVerdict): AiGuardNoticeKind | null {
  switch (verdict.verdict) {
    case 'allow':
      return null;
    case 'block':
      return 'blocked';
    case 'unavailable':
      return 'unavailable';
    case 'limit':
      return 'limit';
  }
}

export function noticeForVerdict(verdict: GuardVerdict): string | null {
  const kind = noticeKindFor(verdict);
  return kind ? AI_GUARD_NOTICE[kind] : null;
}
