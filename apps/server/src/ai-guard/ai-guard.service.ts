import { randomBytes } from 'node:crypto';
import {
  checkGuardInput,
  checkGuardOutput,
  checkHiddenOutput,
  collectPrivateCardValues,
  containsDetectedName,
  containsHiddenValue,
  type GuardRuleVerdict,
  type GuardTextField,
  MASKED_NAME,
  type MemberHiddenValues,
  maskDetectedNames,
  otherNames,
  type PrivateCard,
  type PublicCard,
  sanitizeForProvider,
  unusedMark,
  withoutMasks,
  withoutMemberNames,
} from '@dadeul/privacy-guard';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { CLOCK, type Clock } from '../common/clock.js';
import { ownerContextEnabled } from '../common/owner-context-flag.js';
import type { Prisma } from '../generated/prisma/client.js';
import { type MemoryValue, roomMemoryValues } from '../memory/hidden-memory-values.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AI_GUARD_NOTICE,
  AI_GUARD_POLICY_VERSION,
  AI_GUARD_PROVIDER,
  type AiGuardNoticeKind,
  type AiGuardPath,
  type AiGuardProvider,
  type GuardCheckContext,
  type GuardInputRequest,
  type GuardOutputRequest,
  type GuardPiiType,
  GuardProviderError,
  type GuardRoomReadRequest,
  type GuardRoomReadResult,
  type GuardrailRequest,
  type GuardrailSource,
  type GuardStage,
  type GuardVerdict,
} from './ai-guard.types.js';
import { classifierEvidence, MAX_GUARDRAIL_TEXT_LENGTH } from './ai-guard-provider.js';

/** Max text length sent to a classifier in one chunk after local checks pass. */
const MAX_PROVIDER_TEXT = 16_000;
const MAX_PROVIDER_CHUNKS = 64;
const DEFAULT_MODERATION_THRESHOLD = 0.5;
const DEFAULT_GUARDRAIL_COST_USD = 0.005;
const DEFAULT_MODERATION_COST_USD = 0;
const DEFAULT_COST_CAP_USD = 5;
const DEFAULT_MAX_CHECKS = 2000;
const WINDOW_MS = 24 * 60 * 60 * 1000;
const POLL_MS = 50;
const TOOL_RESULT_PATHS: ReadonlySet<AiGuardPath> = new Set([
  'room_read',
  'context_read',
  'rooms_list',
  'request_list',
  'whoami',
]);
/** Checked as output, but the text is what people wrote or the server built, not AI speech. */
const NOT_AI_SPEECH_PATHS: ReadonlySet<AiGuardPath> = new Set([
  ...TOOL_RESULT_PATHS,
  'request_vote',
]);
/** Input fields an AI wrote. They are judged before any external classifier sees them. */
const AI_SPEECH_FIELDS: ReadonlySet<string> = new Set([
  'candidate_message',
  'answer',
  'approval_summary',
]);
/**
 * Paths where the names below are added for checking only: no model, agent or room receives them
 * from there. A lone name is then rechecked without them (spec 039 FR-016).
 */
const NAME_RECHECK_PATHS: ReadonlySet<AiGuardPath> = new Set([
  'mcp_room_post',
  'held_release',
  'request_respond',
  'request_vote',
  'card_update',
  'approval_ask',
]);
/** Fields the server fills with names from its own database, never with request content. */
const SERVER_NAME_FIELDS: ReadonlySet<string> = new Set(['room_name', 'owner_name', 'author_name']);
/**
 * Paths where an AI's words may name the room's members (spec 039 FR-019). The question it answers
 * is on the input side for checking only and is never posted, so a recheck leaves it out too.
 */
const MEMBER_NAME_PATHS: ReadonlySet<AiGuardPath> = new Set([
  'mcp_room_post',
  'held_release',
  'mention_all_combined',
]);
const QUESTION_FIELDS: ReadonlySet<string> = new Set(['quoted_message', 'source_message']);
/** Paths whose whole output is a name the owner may give their own AI (spec 039 FR-018). */
const OWN_NAME_PATHS: ReadonlySet<AiGuardPath> = new Set(['whoami', 'rooms_list']);
const ALLOWED_OUTPUT: GuardVerdict = {
  verdict: 'allow',
  phase: 'output',
  stage: 'guardrail',
  code: 'clean',
};

interface Classified {
  verdict: GuardVerdict;
  piiTypes?: readonly GuardPiiType[] | undefined;
  /** Names are all that was found, in every chunk. */
  nameOnly?: true;
  /** What they are. Missing when the provider did not say. */
  names?: readonly string[];
}
/** Newest room messages that count as already visible to the room (spec 039 FR-012). */
const VISIBLE_MESSAGE_LIMIT = 500;

export interface GuardBudgetConfig {
  budgetKey: string;
  costCapUsd: number;
  maxChecks: number;
  guardrailCostUsd: number;
  /** @deprecated use guardrailCostUsd; kept as an alias for older callers. */
  decisionCostUsd?: number;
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
  const guardrailCostUsd = numberEnv(
    env,
    ['AI_GUARD_GUARDRAIL_COST_USD', 'AI_GUARD_DECISION_COST_USD'],
    DEFAULT_GUARDRAIL_COST_USD,
  );
  return {
    budgetKey: env.AI_GUARD_BUDGET_KEY?.trim() || 'default',
    costCapUsd: numberEnv(
      env,
      ['AI_GUARD_COST_CAP_USD', 'AI_GUARD_COST_CAP', 'OPENAI_GUARD_COST_CAP_USD'],
      DEFAULT_COST_CAP_USD,
    ),
    maxChecks: numberEnv(env, ['AI_GUARD_MAX_CHECKS'], DEFAULT_MAX_CHECKS),
    guardrailCostUsd,
    decisionCostUsd: guardrailCostUsd,
    moderationCostUsd: numberEnv(
      env,
      ['AI_GUARD_MODERATION_COST_USD'],
      DEFAULT_MODERATION_COST_USD,
    ),
  };
}

interface StoredReservation {
  id: string;
  cost: number;
  startedAt: number;
}

interface BudgetState {
  spent: number;
  checks: number;
  reservations: StoredReservation[];
  windowStart: number;
}

export interface GuardBudgetReservation {
  id: string;
  cost: number;
  signal: AbortSignal;
  cancel: () => void;
  finished: boolean;
}

interface SandboxDb {
  aiGuardBudget: {
    upsert: (args: unknown) => Promise<unknown>;
    update: (args: unknown) => Promise<unknown>;
    findUnique: (args: unknown) => Promise<{
      windowStart: Date;
      spentUsd: number;
      checks: number;
      reservations: unknown;
    } | null>;
  };
  $transaction: <T>(run: (tx: SandboxDb) => Promise<T>) => Promise<T>;
  $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
  $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<number>;
}

function asSandboxDb(prisma: PrismaService | undefined): SandboxDb | null {
  if (!prisma) return null;
  const candidate = prisma as unknown as Partial<SandboxDb>;
  return candidate.aiGuardBudget && typeof candidate.$transaction === 'function'
    ? (prisma as unknown as SandboxDb)
    : null;
}

function parseReservations(value: unknown): StoredReservation[] {
  if (!Array.isArray(value)) return [];
  const out: StoredReservation[] = [];
  for (const item of value) {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as StoredReservation).id === 'string' &&
      typeof (item as StoredReservation).cost === 'number' &&
      typeof (item as StoredReservation).startedAt === 'number'
    ) {
      out.push(item as StoredReservation);
    }
  }
  return out;
}

/**
 * Shared cost/call budget per 24h window (spec 039 FR-007). Reservations are persisted in
 * PostgreSQL so restarts and replicas share the cap and cannot overspend. When another request
 * exhausts the budget, local in-flight calls are aborted and their late results are discarded.
 */
export class GuardBudget {
  private spent = 0;
  private checks = 0;
  private reservations: StoredReservation[] = [];
  private windowStart = 0;
  private exhausted = false;
  private readonly controllers = new Map<string, AbortController>();
  private readonly db: SandboxDb | null;

  constructor(
    private readonly config: GuardBudgetConfig,
    private readonly clock: Clock,
    prisma?: PrismaService,
  ) {
    this.db = asSandboxDb(prisma);
  }

  private prune(state: BudgetState, now: number): BudgetState {
    if (state.windowStart === 0 || now - state.windowStart >= WINDOW_MS) {
      return { spent: 0, checks: 0, reservations: [], windowStart: now };
    }
    return state;
  }

  private resolveState(state: BudgetState, now: number): BudgetState {
    const pruned = this.prune(state, now);
    if (this.db) return pruned;
    this.spent = pruned.spent;
    this.checks = pruned.checks;
    this.reservations = pruned.reservations;
    this.windowStart = pruned.windowStart;
    return pruned;
  }

  private reservedCost(state: BudgetState, excludeId?: string): number {
    return state.reservations.filter((r) => r.id !== excludeId).reduce((sum, r) => sum + r.cost, 0);
  }

  private atLimit(state: BudgetState, nextCost: number): boolean {
    return (
      this.config.costCapUsd <= 0 ||
      this.config.maxChecks <= 0 ||
      this.isExhaustedState(state) ||
      state.checks + state.reservations.length + 1 > this.config.maxChecks ||
      state.spent + this.reservedCost(state) + nextCost > this.config.costCapUsd + 1e-9
    );
  }

  private isExhaustedState(state: BudgetState, excludeId?: string): boolean {
    return (
      this.config.costCapUsd <= 0 ||
      this.config.maxChecks <= 0 ||
      state.checks >= this.config.maxChecks ||
      state.spent + this.reservedCost(state, excludeId) >= this.config.costCapUsd - 1e-12
    );
  }

  private readMemoryState(): BudgetState {
    return {
      spent: this.spent,
      checks: this.checks,
      reservations: [...this.reservations],
      windowStart: this.windowStart,
    };
  }

  private async lockDbState(tx: SandboxDb, now: number): Promise<BudgetState> {
    await tx.$executeRaw`
      INSERT INTO ai_guard_budgets (key, window_start, spent_usd, checks, reservations, updated_at)
      VALUES (${this.config.budgetKey}, ${new Date(now)}, 0, 0, '[]'::jsonb, ${new Date(now)})
      ON CONFLICT (key) DO NOTHING`;
    const rows = (await tx.$queryRaw`
      SELECT window_start AS "windowStart", spent_usd AS "spentUsd", checks, reservations
      FROM ai_guard_budgets
      WHERE key = ${this.config.budgetKey}
      FOR UPDATE`) as Array<{
      windowStart: Date;
      spentUsd: number;
      checks: number;
      reservations: unknown;
    }>;
    const row = rows[0];
    if (!row) throw new Error('budget row missing');
    return this.prune(
      {
        spent: Number(row.spentUsd),
        checks: Number(row.checks),
        reservations: parseReservations(row.reservations),
        windowStart: new Date(row.windowStart).getTime(),
      },
      now,
    );
  }

  private async writeDbState(tx: SandboxDb, state: BudgetState, now: number): Promise<void> {
    await tx.aiGuardBudget.update({
      where: { key: this.config.budgetKey },
      data: {
        windowStart: new Date(state.windowStart || now),
        spentUsd: state.spent,
        checks: state.checks,
        reservations: state.reservations as unknown as Prisma.InputJsonValue,
      },
    });
  }

  private async readDbState(now: number): Promise<BudgetState> {
    const db = this.db;
    if (!db) return this.resolveState(this.readMemoryState(), now);
    const row = await db.aiGuardBudget.findUnique({ where: { key: this.config.budgetKey } });
    if (!row) return { spent: 0, checks: 0, reservations: [], windowStart: now };
    return this.prune(
      {
        spent: Number(row.spentUsd),
        checks: Number(row.checks),
        reservations: parseReservations(row.reservations),
        windowStart: new Date(row.windowStart).getTime(),
      },
      now,
    );
  }

  private abortAll(exceptId?: string): void {
    for (const [id, controller] of this.controllers) {
      if (id !== exceptId) controller.abort();
    }
  }

  /** Reserve before a provider call. Null means the cap is reached: no call may start. */
  async begin(cost: number): Promise<GuardBudgetReservation | null> {
    const now = this.clock.now().getTime();
    if (this.config.costCapUsd <= 0 || this.config.maxChecks <= 0) {
      this.exhausted = true;
      this.abortAll();
      return null;
    }
    const id = randomBytes(12).toString('hex');
    const db = this.db;
    let admitted = false;
    if (db) {
      await db.$transaction(async (tx) => {
        let state = await this.lockDbState(tx, now);
        state = this.prune(state, now);
        if (this.atLimit(state, cost)) {
          await this.writeDbState(tx, state, now);
          return;
        }
        state.reservations.push({ id, cost, startedAt: now });
        await this.writeDbState(tx, state, now);
        admitted = true;
      });
    } else {
      const state = this.prune(this.readMemoryState(), now);
      this.spent = state.spent;
      this.checks = state.checks;
      this.reservations = state.reservations;
      this.windowStart = state.windowStart;
      if (!this.atLimit(state, cost)) {
        this.reservations.push({ id, cost, startedAt: now });
        admitted = true;
      }
    }
    if (!admitted) {
      this.exhausted = true;
      this.abortAll();
      return null;
    }
    const controller = new AbortController();
    this.controllers.set(id, controller);
    const reservation: GuardBudgetReservation = {
      id,
      cost,
      signal: controller.signal,
      cancel: () => controller.abort(),
      finished: false,
    };
    return reservation;
  }

  /** Remove a reservation and add its actual cost/check to the shared window. */
  async finish(reservationId: string, actualCost: number): Promise<void> {
    const now = this.clock.now().getTime();
    const db = this.db;
    let exhausted = false;
    if (db) {
      await db.$transaction(async (tx) => {
        const state = await this.lockDbState(tx, now);
        state.reservations = state.reservations.filter((r) => r.id !== reservationId);
        state.spent += Math.max(0, actualCost);
        state.checks++;
        await this.writeDbState(tx, state, now);
        exhausted = this.isExhaustedState(state);
      });
    } else {
      const state = this.prune(this.readMemoryState(), now);
      state.reservations = state.reservations.filter((r) => r.id !== reservationId);
      state.spent += Math.max(0, actualCost);
      state.checks++;
      this.spent = state.spent;
      this.checks = state.checks;
      this.reservations = state.reservations;
      this.windowStart = state.windowStart;
      exhausted = this.isExhaustedState(state);
    }
    this.controllers.delete(reservationId);
    if (exhausted) {
      this.exhausted = true;
      this.abortAll(reservationId);
    }
  }

  async isExhausted(excludeReservationId?: string): Promise<boolean> {
    const now = this.clock.now().getTime();
    const state = this.resolveState(await this.readDbState(now), now);
    return this.exhausted || this.isExhaustedState(state, excludeReservationId);
  }

  async snapshot() {
    const now = this.clock.now().getTime();
    const state = this.resolveState(await this.readDbState(now), now);
    return {
      spentUsd: state.spent,
      checks: state.checks,
      inFlight: state.reservations.length,
      exhausted: this.isExhaustedState(state),
      windowStart: state.windowStart,
    };
  }

  async resetForTests(): Promise<void> {
    this.controllers.clear();
    this.exhausted = false;
    this.spent = 0;
    this.checks = 0;
    this.reservations = [];
    this.windowStart = 0;
    const db = this.db;
    if (db) {
      await db.$transaction(async (tx) => {
        await tx.aiGuardBudget.upsert({
          where: { key: this.config.budgetKey },
          create: {
            key: this.config.budgetKey,
            windowStart: this.clock.now(),
            spentUsd: 0,
            checks: 0,
            reservations: [],
          },
          update: {
            windowStart: this.clock.now(),
            spentUsd: 0,
            checks: 0,
            reservations: [],
          },
        });
      });
    }
  }
}

function redactMemoryText(text: string, memoryValues: readonly string[]): string {
  return containsHiddenValue(text, memoryValues) ? '[비공개]' : text;
}

function redactText(text: string, hiddenValues: readonly string[]): string {
  let out = sanitizeForProvider(text);
  for (const value of [...hiddenValues]
    .filter((v) => v.length >= 2)
    .sort((a, b) => b.length - a.length)) {
    out = out.replaceAll(
      new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
      '[비공개]',
    );
  }
  return out;
}

function redactData(
  value: unknown,
  hiddenValues: readonly string[],
  memoryValues: readonly string[] = [],
): unknown {
  if (typeof value === 'string') {
    return redactText(redactMemoryText(value, memoryValues), hiddenValues);
  }
  if (Array.isArray(value))
    return value.map((item) => redactData(item, hiddenValues, memoryValues));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        redactData(item, hiddenValues, memoryValues),
      ]),
    );
  }
  return value;
}

/** Pack or split provider fields into bounded chunks so nothing after 16k is skipped. */
export function chunkProviderFields(
  fields: readonly GuardTextField[],
  maxChars = MAX_PROVIDER_TEXT,
): GuardTextField[] {
  if (fields.length === 0) return [{ source: 'empty', text: '' }];
  if (fields.length === 1) {
    const field = fields[0]!;
    const chars = Array.from(field.text);
    if (chars.length <= maxChars) return [field];
    const chunks: GuardTextField[] = [];
    for (let i = 0; i < chars.length; i += maxChars) {
      chunks.push({ source: field.source, text: chars.slice(i, i + maxChars).join('') });
    }
    return chunks;
  }
  const serialized = fields
    .map((field) => `<<field source="${field.source}">>\n${field.text}\n<</field>>`)
    .join('\n');
  const chars = Array.from(serialized);
  if (chars.length <= maxChars) return [{ source: 'fields', text: serialized }];
  const chunks: GuardTextField[] = [];
  for (let i = 0; i < chars.length; i += maxChars) {
    chunks.push({ source: 'fields', text: chars.slice(i, i + maxChars).join('') });
  }
  return chunks;
}

/**
 * Split fields so the actual ApplyGuardrail content (labels, field text and first-chunk data)
 * stays at or below the provider limit. The service passes one field chunk per provider call.
 */
function guardrailChunkFields(
  fields: readonly GuardTextField[],
  data?: Record<string, unknown>,
): GuardTextField[] {
  const source = fields.length === 1 ? (fields[0]?.source ?? 'empty') : 'fields';
  const overhead = Array.from(
    classifierEvidence({
      fields: [{ source, text: '' }],
      ...(data !== undefined ? { data } : {}),
    }),
  ).length;
  const limit = MAX_GUARDRAIL_TEXT_LENGTH - overhead;
  if (limit < 1) return [];
  return chunkProviderFields(fields, limit);
}

/**
 * The single mandatory guard pipeline (spec 039): deterministic TypeScript rules first, then
 * OpenAI Moderation, then AWS Bedrock Guardrails (ApplyGuardrail). Any failure fails closed.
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
    this.budget = new GuardBudget(this.budgetConfig, clock, prisma);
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

  async resetBudgetForTests(): Promise<void> {
    await this.budget.resetForTests();
  }

  async budgetSnapshot() {
    return this.budget.snapshot();
  }

  /** Shared budget check used after an audit wait and immediately before publishing. */
  async assertBudgetAvailable(): Promise<GuardVerdict | null> {
    if (await this.budget.isExhausted()) {
      return { verdict: 'limit', phase: 'input', stage: 'moderation', code: 'cost_limit' };
    }
    return null;
  }

  private async roomHiddenValues(roomId: string | undefined): Promise<MemberHiddenValues[]> {
    if (!roomId) return [];
    const now = this.clock.now();
    const [rows, memories] = await Promise.all([
      this.prisma.delegationCard.findMany({
        where: { roomId, OR: [{ validUntil: { gt: now } }, { manualOwnerId: { not: null } }] },
        select: {
          userId: true,
          publicPart: true,
          privatePart: true,
          validUntil: true,
          manualPublicPart: true,
          manualPrivatePart: true,
        },
      }),
      roomMemoryValues(this.prisma, roomId, now),
    ]);
    const cards = rows.map((row): MemberHiddenValues => {
      const current = row.validUntil !== null && row.validUntil > now;
      const parts = (values: unknown[]) => values.filter((value) => value != null);
      return {
        ownerId: row.userId,
        // Only the private parts are hidden: a value its owner made public is not (041 FR-003).
        cards: parts([current ? row.privatePart : null, row.manualPrivatePart]) as PrivateCard<
          string | null
        >[],
        publicCards: parts([current ? row.publicPart : null, row.manualPublicPart]) as PublicCard<
          string | null
        >[],
        memoryValues: [],
      };
    });
    const owners = new Set(
      [...cards, ...memories.hidden, ...memories.shared].map(({ ownerId }) => ownerId),
    );
    const valuesOf = (rows: readonly MemoryValue[], ownerId: string) =>
      rows.filter((row) => row.ownerId === ownerId).map(({ value }) => value);
    return [...owners].map((ownerId) => {
      const own = cards.filter((card) => card.ownerId === ownerId);
      return {
        ownerId,
        cards: own.flatMap((card) => card.cards),
        publicCards: own.flatMap((card) => card.publicCards),
        memoryValues: valuesOf(memories.hidden, ownerId),
        publicMemories: valuesOf(memories.shared, ownerId),
      };
    });
  }

  /**
   * Card values the speaker's owner opened in other rooms only (spec 041 FR-020). Their AI can
   * read them there, so here they count as the owner's hidden values. Values also open in this
   * room stay known through `publicCards`.
   */
  private async withOtherRooms(
    members: MemberHiddenValues[],
    roomId: string,
    ownerId: string,
  ): Promise<MemberHiddenValues[]> {
    const now = this.clock.now();
    const rows = await this.prisma.delegationCard.findMany({
      where: { userId: ownerId, roomId: { not: roomId } },
      select: { publicPart: true, validUntil: true, manualPublicPart: true },
    });
    const cards = rows
      .flatMap((row) => [
        row.validUntil && row.validUntil > now ? row.publicPart : null,
        row.manualPublicPart,
      ])
      .filter((part) => part !== null) as unknown as PrivateCard<string | null>[];
    if (cards.length === 0) return members;
    const own = members.find((member) => member.ownerId === ownerId);
    return [
      ...members.filter((member) => member !== own),
      {
        ownerId,
        publicCards: own?.publicCards ?? [],
        publicMemories: own?.publicMemories ?? [],
        memoryValues: own?.memoryValues ?? [],
        cards: [...(own?.cards ?? []), ...cards],
      },
    ];
  }

  /** Text every member of the room can already see. AI messages are not evidence. */
  private async roomVisibleTexts(roomId: string): Promise<string[]> {
    const [messages, room, members, requests] = await Promise.all([
      this.prisma.message.findMany({
        where: { roomId, authorKind: { in: ['human', 'system'] } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: VISIBLE_MESSAGE_LIMIT,
        select: { text: true },
      }),
      this.prisma.room.findUnique({ where: { id: roomId }, select: { name: true } }),
      this.prisma.roomMember.findMany({
        where: { roomId },
        select: { user: { select: { displayName: true } } },
      }),
      this.prisma.schedulingRequest.findMany({ where: { roomId }, select: { title: true } }),
    ]);
    return [
      ...messages.map(({ text }) => text),
      ...(room ? [room.name] : []),
      ...members.flatMap(({ user }) => (user.displayName ? [user.displayName] : [])),
      ...requests.map(({ title }) => title),
    ];
  }

  /** Judge hidden values in text an AI wrote (spec 039 FR-012, FR-013). */
  private async hiddenValueVerdict(
    phase: 'input' | 'output',
    text: string,
    request: Pick<GuardOutputRequest, 'path' | 'roomId' | 'ownerId'>,
  ): Promise<GuardVerdict | null> {
    if (!request.roomId) return null;
    const combined = request.path === 'mention_all_combined';
    const members = await this.roomHiddenValues(request.roomId);
    const options = {
      members:
        ownerContextEnabled() && request.ownerId && !combined
          ? await this.withOtherRooms(members, request.roomId, request.ownerId)
          : members,
      speakerId: request.ownerId,
      combined,
    };
    let hidden = checkHiddenOutput(text, options);
    if (hidden === 'other') {
      const visibleTexts = await this.roomVisibleTexts(request.roomId);
      hidden = checkHiddenOutput(text, { ...options, visibleTexts });
    }
    if (hidden === 'clear') return null;
    const blocked: GuardVerdict = {
      verdict: 'block',
      phase,
      stage: 'rules',
      code: 'hidden_value',
    };
    this.noticeLog(blocked, request);
    // Callers see a provider outage: the real reason would tell the speaker's side that another
    // member hides this value. Only the log above, which names no room or person, keeps it.
    return hidden === 'own'
      ? blocked
      : { verdict: 'unavailable', phase, stage: 'guardrail', code: 'unavailable' };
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
    stage: 'moderation' | 'guardrail',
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
      kind === 'timeout' || kind === 'aborted'
        ? 'timeout'
        : kind === 'invalid_response'
          ? 'invalid_response'
          : 'unavailable';
    return { verdict: 'unavailable', phase, stage, code };
  }

  private noticeLog(
    verdict: GuardVerdict,
    req: { path?: AiGuardPath },
    piiTypes?: readonly GuardPiiType[],
    nameRechecked?: true,
  ): void {
    this.logger.log(
      JSON.stringify({
        event: 'ai_guard.verdict',
        path: req.path,
        phase: verdict.phase,
        stage: verdict.stage,
        verdict: verdict.verdict,
        code: verdict.code,
        pii_types: piiTypes,
        name_rechecked: nameRechecked,
        policy_version: AI_GUARD_POLICY_VERSION,
      }),
    );
  }

  private safeFields(
    fields: readonly GuardTextField[],
    hiddenValues: readonly string[] = [],
    memoryValues: readonly string[] = [],
  ): GuardTextField[] {
    return fields.map((field) => ({
      source: field.source,
      text: redactText(redactMemoryText(field.text, memoryValues), hiddenValues),
    }));
  }

  private async runReserved<T>(
    phase: 'input' | 'output',
    stage: 'moderation' | 'guardrail',
    cost: number,
    run: (signal: AbortSignal) => Promise<T>,
    costFromResult?: (result: T) => number | undefined,
  ): Promise<{ result?: T; verdict?: GuardVerdict }> {
    const reservation = await this.budget.begin(cost);
    if (!reservation) {
      return {
        verdict: { verdict: 'limit', phase, stage, code: 'cost_limit' },
      };
    }
    const limitVerdict: GuardVerdict = {
      verdict: 'limit',
      phase,
      stage,
      code: 'cost_limit',
    };
    const timer = setInterval(() => {
      if (reservation.finished) return;
      void this.budget
        .isExhausted(reservation.id)
        .then((exhausted) => {
          if (exhausted) reservation.cancel();
        })
        .catch(() => undefined);
    }, POLL_MS);
    timer.unref?.();
    try {
      const result = await run(reservation.signal);
      clearInterval(timer);
      reservation.finished = true;
      const actualCost = costFromResult?.(result);
      await this.budget.finish(
        reservation.id,
        actualCost !== undefined && Number.isFinite(actualCost) && actualCost >= 0
          ? actualCost
          : cost,
      );
      if (reservation.signal.aborted || (await this.budget.isExhausted())) {
        return { verdict: limitVerdict };
      }
      return { result };
    } catch (error) {
      clearInterval(timer);
      reservation.finished = true;
      await this.budget.finish(reservation.id, cost);
      if (reservation.signal.aborted || (await this.budget.isExhausted())) {
        return { verdict: limitVerdict };
      }
      return { verdict: this.providerErrorVerdict(phase, stage, error) };
    }
  }

  private async providerPreflight(phase: 'input' | 'output'): Promise<GuardVerdict | null> {
    const provider = this.provider;
    if (!provider?.preflight) return null;
    try {
      await provider.preflight();
      return null;
    } catch (error) {
      return this.providerErrorVerdict(phase, 'guardrail', error);
    }
  }

  private async moderate(
    phase: 'input' | 'output',
    text: string,
    stage: 'moderation',
  ): Promise<GuardVerdict | null> {
    if (!this.provider) {
      return { verdict: 'unavailable', phase, stage, code: 'not_configured' };
    }
    const outcome = await this.runReserved(
      phase,
      stage,
      this.budgetConfig.moderationCostUsd,
      (signal) => this.provider!.moderate(text, { signal }),
    );
    if (outcome.verdict) return outcome.verdict;
    const result = outcome.result!;
    if (result.flagged || result.maxScore >= this.moderationThreshold) {
      return { verdict: 'block', phase, stage, code: 'moderation' };
    }
    return null;
  }

  private async guardrail(
    phase: 'input' | 'output',
    request: GuardrailRequest,
  ): Promise<{
    verdict: GuardVerdict;
    piiTypes?: readonly GuardPiiType[];
    nameOnly?: true;
    names?: readonly string[];
    complete?: true;
  }> {
    if (!this.provider) {
      return {
        verdict: { verdict: 'unavailable', phase, stage: 'guardrail', code: 'not_configured' },
      };
    }
    const outcome = await this.runReserved(
      phase,
      'guardrail',
      this.budgetConfig.guardrailCostUsd,
      (signal) => this.provider!.guardrail(request, { signal }),
      (result) => result.costUsd,
    );
    if (outcome.verdict) return { verdict: outcome.verdict };
    const result = outcome.result!;
    if (result.verdict === 'block') {
      const code =
        result.code === 'prompt_injection'
          ? 'prompt_injection'
          : result.code === 'moderation'
            ? 'moderation'
            : 'policy_violation';
      return {
        verdict: {
          verdict: 'block',
          phase,
          stage: 'guardrail',
          code,
          ...(result.reason ? { reason: result.reason } : {}),
        },
        ...(result.piiTypes ? { piiTypes: result.piiTypes } : {}),
        ...(result.nameOnly ? { nameOnly: result.nameOnly } : {}),
        ...(result.names ? { names: result.names } : {}),
      };
    }
    return {
      verdict: { verdict: 'allow', phase, stage: 'guardrail', code: 'clean' },
      ...(result.complete ? { complete: result.complete } : {}),
    };
  }

  /**
   * Second Guardrails pass over everything but the server-added names (spec 039 FR-016). Moderation
   * already passed the same text. A name blocks here, and so does an allow that is not complete.
   */
  private async recheckWithoutNames(
    fields: readonly GuardTextField[],
    data?: Record<string, unknown>,
  ): Promise<{ verdict: GuardVerdict; piiTypes?: readonly GuardPiiType[] }> {
    const unavailable = (code: 'unavailable' | 'invalid_response'): GuardVerdict => ({
      verdict: 'unavailable',
      phase: 'input',
      stage: 'guardrail',
      code,
    });
    const chunks = guardrailChunkFields(fields, data);
    if (chunks.length === 0 || chunks.length > MAX_PROVIDER_CHUNKS)
      return { verdict: unavailable('unavailable') };
    for (const [index, chunk] of chunks.entries()) {
      const { verdict, piiTypes, complete } = await this.guardrail('input', {
        source: 'INPUT',
        fields: [chunk],
        ...(index === 0 && data ? { data } : {}),
      });
      if (verdict.verdict !== 'allow') return { verdict, ...(piiTypes ? { piiTypes } : {}) };
      if (!complete) return { verdict: unavailable('invalid_response') };
    }
    return { verdict: { verdict: 'allow', phase: 'input', stage: 'guardrail', code: 'clean' } };
  }

  /**
   * Input check: local rules -> Moderation -> Bedrock Guardrails (INPUT). Blocks before any model
   * call. People's words are never compared with hidden values (spec 039 FR-011).
   */
  async checkInput(request: GuardInputRequest): Promise<GuardVerdict> {
    const rules = checkGuardInput(request.fields, request.canary ? { canary: request.canary } : {});
    const blocked = this.ruleVerdict('input', rules);
    if (blocked) {
      this.noticeLog(blocked, request);
      return blocked;
    }
    const speech = request.fields.filter(({ source }) => AI_SPEECH_FIELDS.has(source));
    if (speech.length > 0) {
      const text = speech.map((field) => field.text).join('\n');
      const hidden = await this.hiddenValueVerdict('input', text, request);
      if (hidden) return hidden;
    }
    const members = request.skipHiddenValueBlock ? await this.roomHiddenValues(request.roomId) : [];
    const hiddenValues = [
      ...(request.hiddenValues ?? []),
      ...collectPrivateCardValues(members.flatMap(({ cards }) => cards)),
    ];
    const memoryValues = members.flatMap((member) => member.memoryValues);
    const safeFields = this.safeFields(
      request.providerFields ?? request.fields,
      hiddenValues,
      memoryValues,
    );
    const safeData =
      request.data !== undefined
        ? (redactData(request.data, hiddenValues, memoryValues) as Record<string, unknown>)
        : undefined;
    const chunks = guardrailChunkFields(safeFields, safeData);
    if (chunks.length === 0 || chunks.length > MAX_PROVIDER_CHUNKS) {
      const verdict: GuardVerdict = {
        verdict: 'unavailable',
        phase: 'input',
        stage: chunks.length === 0 ? 'guardrail' : 'moderation',
        code: 'unavailable',
      };
      this.noticeLog(verdict, request);
      return verdict;
    }
    const preflight = await this.providerPreflight('input');
    if (preflight) {
      this.noticeLog(preflight, request);
      return preflight;
    }
    const filled = (field: GuardTextField) => field.text.trim() !== '';
    const allowMembers = this.allowsMemberNames(request);
    const forCheckingOnly = ({ source }: GuardTextField) =>
      SERVER_NAME_FIELDS.has(source) || (allowMembers && QUESTION_FIELDS.has(source));
    const recheckNames =
      NAME_RECHECK_PATHS.has(request.path) &&
      (allowMembers || safeFields.some((field) => forCheckingOnly(field) && filled(field)));
    // Undefined once the provider left out what it found: then no name is taken out of the text.
    let found: readonly string[] | undefined = [];
    let passedTypes: readonly GuardPiiType[] | undefined;
    for (const [index, chunk] of chunks.entries()) {
      const evidence = `<untrusted label="${chunk.source}">\n${chunk.text}\n</untrusted>`;
      const moderated = await this.moderate('input', evidence, 'moderation');
      if (moderated) {
        this.noticeLog(moderated, request);
        return moderated;
      }
      const { verdict, piiTypes, nameOnly, names } = await this.guardrail('input', {
        source: 'INPUT',
        fields: [chunk],
        ...(index === 0 && safeData ? { data: safeData } : {}),
      });
      // The room and owner names checked here are not part of what `room_read` returns, so a
      // name alone does not stop the read (spec 039 FR-015). Paths in NAME_RECHECK_PATHS finish
      // this pass and are then rechecked below. Every other path keeps the block.
      if (nameOnly && (request.path === 'room_read' || recheckNames)) {
        passedTypes = piiTypes;
        found = found && names ? [...found, ...names] : undefined;
        continue;
      }
      if (verdict.verdict !== 'allow') {
        this.noticeLog(verdict, request, piiTypes);
        return verdict;
      }
    }
    let nameRechecked: true | undefined;
    if (passedTypes && recheckNames) {
      let rest = safeFields.filter((field) => !forCheckingOnly(field));
      const hasRest = rest.some(filled);
      if (allowMembers && found) {
        const members = await this.memberNames(request.roomId);
        const names = found;
        const written = rest.map(({ text }) => text).join('\n');
        if (otherNames(members, names).some((name) => containsDetectedName(written, name))) {
          const named: GuardVerdict = {
            verdict: 'block',
            phase: 'input',
            stage: 'guardrail',
            code: 'policy_violation',
            reason: 'sensitive_information',
          };
          this.noticeLog(named, request, passedTypes);
          return named;
        }
        rest = rest.map((field) =>
          AI_SPEECH_FIELDS.has(field.source)
            ? { ...field, text: withoutMemberNames(field.text, members, names) }
            : field,
        );
      }
      // With nothing else in the request, the name found can only be one the server added.
      if (safeData || hasRest) {
        nameRechecked = true;
        const { verdict, piiTypes } = await this.recheckWithoutNames(rest, safeData);
        if (verdict.verdict !== 'allow') {
          this.noticeLog(verdict, request, piiTypes, nameRechecked);
          return verdict;
        }
      }
    }
    const allowed: GuardVerdict = {
      verdict: 'allow',
      phase: 'input',
      stage: 'guardrail',
      code: 'clean',
    };
    this.noticeLog(allowed, request, passedTypes, nameRechecked);
    return allowed;
  }

  /** Output check: local rules + canary + hidden values, then Moderation and Guardrails. */
  async checkOutput(request: GuardOutputRequest): Promise<GuardVerdict> {
    const rules = checkGuardOutput(request.text, {
      ...(request.hiddenValues ? { hiddenValues: request.hiddenValues } : {}),
      ...(request.canary ? { canary: request.canary } : {}),
    });
    const blocked = this.ruleVerdict('output', rules);
    if (blocked) {
      this.noticeLog(blocked, request);
      return blocked;
    }
    if (!NOT_AI_SPEECH_PATHS.has(request.path)) {
      const hidden = await this.hiddenValueVerdict('output', request.text, request);
      if (hidden) return hidden;
    }
    const text = this.safeText(request.text);
    let found = await this.classifyOutput(request, [text], { first: true });
    let nameRechecked: true | undefined;
    if (found.nameOnly && OWN_NAME_PATHS.has(request.path)) {
      // The owner's own name, or the name of a room they opened to this AI (spec 039 FR-018).
      found = { verdict: ALLOWED_OUTPUT, piiTypes: found.piiTypes };
    } else if (found.names && this.allowsMemberNames(request)) {
      const members = await this.memberNames(request.roomId);
      if (otherNames(members, found.names).length === 0) {
        nameRechecked = true;
        const rest = withoutMemberNames(text, members, found.names);
        const piiTypes = found.piiTypes;
        found = await this.classifyOutput(request, [rest], { first: false });
        if (found.verdict.verdict === 'allow') found = { ...found, piiTypes };
      }
    }
    this.noticeLog(found.verdict, request, found.piiTypes, nameRechecked);
    return found.verdict;
  }

  /**
   * Output check of `room.read` (spec 039 FR-017). Local rules see the whole result; classifiers see
   * only the message texts, because ids and times are the server's own. Members' names pass, other
   * names are masked, and anything else that is found stops the whole read.
   */
  async checkRoomRead(request: GuardRoomReadRequest): Promise<GuardRoomReadResult> {
    const context = { path: 'room_read' } as const;
    const blocked = this.ruleVerdict('output', checkGuardOutput(request.serialized));
    if (blocked) {
      this.noticeLog(blocked, context);
      return { verdict: blocked };
    }
    const classify = (texts: readonly string[], first: boolean) =>
      this.classifyOutput(
        context,
        texts.map((text) => this.safeText(text)),
        { first },
      );
    const finish = (
      { verdict, piiTypes }: Classified,
      nameRechecked?: true,
      texts: readonly string[] = request.texts,
    ): GuardRoomReadResult => {
      this.noticeLog(verdict, context, piiTypes, nameRechecked);
      if (verdict.verdict !== 'allow') return { verdict };
      return { verdict, texts, ...(nameRechecked ? { usedMemberNames: true } : {}) };
    };
    if (request.texts.every((text) => text.trim() === ''))
      return finish({ verdict: ALLOWED_OUTPUT });

    const first = await classify(request.texts, true);
    if (!first.names) return finish(first);
    const { memberNames } = request;
    const named = { verdict: ALLOWED_OUTPUT, piiTypes: first.piiTypes };
    let detected: readonly string[] = first.names;
    let texts: readonly string[] | null = request.texts;
    let result = first;
    // Only the server's own marks leave the recheck; `[이름]` typed by a person stays in it.
    const mark = unusedMark(texts);
    // At most three passes: the original, without other names, and once more for what was left.
    for (let pass = 2; pass <= 3; pass++) {
      const others = pass === 2 ? otherNames(memberNames, detected) : detected;
      const masked = maskDetectedNames(texts, memberNames, others, mark);
      // Nothing new to mask means the same finding again.
      if (!masked || (pass === 3 && masked.every((text, i) => text === texts?.[i]))) break;
      texts = masked;
      result = await classify(
        texts.map((text) =>
          withoutMemberNames(withoutMasks(text, mark), memberNames, first.names ?? []),
        ),
        false,
      );
      if (result.verdict.verdict === 'allow') {
        const delivered = texts.map((text) => text.replaceAll(mark, MASKED_NAME));
        return finish(named, true, delivered);
      }
      if (!result.names) break;
      detected = result.names;
    }
    return finish(result, result === first ? undefined : true);
  }

  /** Display names of the people in the room now. */
  private async memberNames(roomId: string): Promise<string[]> {
    const rows = await this.prisma.roomMember.findMany({
      where: { roomId },
      select: { user: { select: { displayName: true } } },
    });
    return rows.flatMap(({ user }) => (user.displayName ? [user.displayName] : []));
  }

  private allowsMemberNames<T extends GuardCheckContext>(
    request: T,
  ): request is T & { roomId: string } {
    return (
      request.allowMemberNames === true &&
      MEMBER_NAME_PATHS.has(request.path) &&
      request.roomId !== undefined
    );
  }

  private safeText(text: string): string {
    return this.safeFields([{ source: 'candidate_output', text }])[0]?.text ?? '';
  }

  /**
   * One pass of the classifiers over output text. Only the first pass asks Moderation: a recheck
   * sends the same text with names taken out. A recheck also needs every response to be complete.
   */
  private async classifyOutput(
    request: Pick<GuardOutputRequest, 'path' | 'guardrailSource' | 'allowMemberNames' | 'roomId'>,
    texts: readonly string[],
    { first }: { first: boolean },
  ): Promise<Classified> {
    const unavailable = (stage: GuardStage, code: 'unavailable' | 'invalid_response') => ({
      verdict: { verdict: 'unavailable', phase: 'output', stage, code } as const,
    });
    const chunks = guardrailChunkFields([{ source: 'candidate_output', text: texts.join('\n') }]);
    if (chunks.length === 0) return unavailable('guardrail', 'unavailable');
    if (chunks.length > MAX_PROVIDER_CHUNKS) return unavailable('moderation', 'unavailable');
    const preflight = first ? await this.providerPreflight('output') : null;
    if (preflight) return { verdict: preflight };
    const source: GuardrailSource =
      request.guardrailSource ?? (TOOL_RESULT_PATHS.has(request.path) ? 'INPUT' : 'OUTPUT');
    const actsOnNames =
      request.path === 'room_read' ||
      OWN_NAME_PATHS.has(request.path) ||
      this.allowsMemberNames(request);
    let named: Classified | undefined;
    for (const chunk of chunks) {
      if (first) {
        const moderated = await this.moderate(
          'output',
          `<untrusted label="candidate_output">\n${chunk.text}\n</untrusted>`,
          'moderation',
        );
        if (moderated) return { verdict: moderated };
      }
      const { complete, ...result } = await this.guardrail('output', { source, fields: [chunk] });
      // Every chunk must be seen before a name alone may be let through.
      if (result.nameOnly && actsOnNames) {
        const { names, ...rest } = result;
        const before = named ? named.names : [];
        named = { ...rest, ...(before && names ? { names: [...before, ...names] } : {}) };
        continue;
      }
      if (result.verdict.verdict !== 'allow') {
        const { names: _, ...rest } = result;
        return rest;
      }
      if (!first && !complete) return unavailable('guardrail', 'invalid_response');
    }
    return named ?? { verdict: ALLOWED_OUTPUT };
  }
}

/** Map a guard verdict to the fixed neutral notice, or null when allowed. */
export function noticeKindFor(verdict: GuardVerdict): AiGuardNoticeKind | null {
  switch (verdict.verdict) {
    case 'allow':
      return null;
    case 'block':
      // The room must not learn that a hidden value was the reason (spec 039 FR-013).
      return verdict.code === 'hidden_value' || verdict.code === 'private_data'
        ? 'unavailable'
        : 'blocked';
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
