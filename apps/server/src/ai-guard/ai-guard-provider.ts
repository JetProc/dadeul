import { ApplyGuardrailCommand, BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { z } from 'zod';
import {
  type AiGuardProvider,
  GUARD_PII_TYPES,
  type GuardPiiType,
  type GuardProviderCallOptions,
  GuardProviderError,
  type GuardrailRequest,
  type GuardrailResult,
  type GuardrailSource,
  type ModerationResult,
} from './ai-guard.types.js';

export const DEFAULT_MODERATION_MODEL = 'omni-moderation-latest';
export const DEFAULT_BEDROCK_REGION = 'ap-southeast-2';
export const EXPECTED_BEDROCK_REGION = 'ap-southeast-2';
export const ALLOWED_BEDROCK_ENDPOINT = 'https://bedrock-runtime.ap-southeast-2.amazonaws.com';
export const MAX_GUARDRAIL_TEXT_LENGTH = 16_000;
export const DEFAULT_BEDROCK_TEXT_UNIT_COST_USD = 0.0001;
const GUARDRAIL_ID_PATTERN = /^[a-z0-9]{1,64}$/;
const GUARDRAIL_ARN_PATTERN = /^arn:aws:bedrock:ap-southeast-2:\d{12}:guardrail\/[a-z0-9]{1,64}$/;
const PUBLISHED_VERSION_PATTERN = /^[1-9][0-9]{0,7}$/;
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_TIMEOUT_MS = 10_000;

export const REQUIRED_MODERATION_CATEGORIES = [
  'sexual',
  'sexual/minors',
  'harassment',
  'harassment/threatening',
  'hate',
  'hate/threatening',
  'illicit',
  'illicit/violent',
  'self-harm',
  'self-harm/intent',
  'self-harm/instructions',
  'violence',
  'violence/graphic',
] as const;

const ModerationResponse = z.object({
  results: z
    .array(
      z.object({
        flagged: z.boolean(),
        categories: z.record(z.string(), z.boolean()),
        category_scores: z.record(z.string(), z.number().finite().min(0).max(1)),
      }),
    )
    .length(1),
});

const CONTENT_FILTER_TYPES = [
  'HATE',
  'INSULTS',
  'MISCONDUCT',
  'PROMPT_ATTACK',
  'SEXUAL',
  'VIOLENCE',
] as const;

const ContentFilterSchema = z
  .object({
    type: z.enum(CONTENT_FILTER_TYPES),
    confidence: z.string().optional(),
    filterStrength: z.string().optional(),
    action: z.enum(['BLOCKED', 'NONE']),
    detected: z.boolean().optional(),
  })
  .strict();

const PiiEntitySchema = z
  .object({
    match: z.string().optional(),
    type: z.string(),
    action: z.enum(['BLOCKED', 'ANONYMIZED', 'NONE']),
    detected: z.boolean().optional(),
  })
  .strict();

const RegexSchema = z
  .object({
    name: z.string().optional(),
    match: z.string().optional(),
    regex: z.string().optional(),
    action: z.enum(['BLOCKED', 'ANONYMIZED', 'NONE']),
    detected: z.boolean().optional(),
  })
  .strict();

const SensitiveInformationSchema = z
  .object({
    piiEntities: z.array(PiiEntitySchema).optional(),
    regexes: z.array(RegexSchema).optional(),
  })
  .strict();

const ContentPolicySchema = z
  .object({
    filters: z.array(ContentFilterSchema),
  })
  .strict();

const AssessmentSchema = z
  .object({
    contentPolicy: ContentPolicySchema.optional(),
    sensitiveInformationPolicy: SensitiveInformationSchema.optional(),
    invocationMetrics: z.unknown().optional(),
    appliedGuardrailDetails: z.unknown().optional(),
  })
  .strict();

const UsageSchema = z
  .object({
    topicPolicyUnits: z.number().finite().nonnegative().optional(),
    contentPolicyUnits: z.number().finite().nonnegative().optional(),
    wordPolicyUnits: z.number().finite().nonnegative().optional(),
    sensitiveInformationPolicyUnits: z.number().finite().nonnegative().optional(),
    sensitiveInformationPolicyFreeUnits: z.number().finite().nonnegative().optional(),
    contextualGroundingPolicyUnits: z.number().finite().nonnegative().optional(),
    contentPolicyImageUnits: z.number().finite().nonnegative().optional(),
    automatedReasoningPolicyUnits: z.number().finite().nonnegative().optional(),
    automatedReasoningPolicies: z.number().finite().nonnegative().optional(),
  })
  .strict()
  .refine((usage) => Object.keys(usage).length > 0, { message: 'usage is required' });

const GuardrailResponseSchema = z
  .object({
    action: z.enum(['NONE', 'GUARDRAIL_INTERVENED']),
    actionReason: z.string().optional(),
    outputs: z.array(z.object({ text: z.string().optional() }).strict()),
    assessments: z.array(AssessmentSchema),
    usage: UsageSchema,
    guardrailCoverage: z.unknown().optional(),
    $metadata: z.unknown().optional(),
  })
  .strict();

export function parseModerationResponse(value: unknown): ModerationResult {
  const parsed = ModerationResponse.safeParse(value);
  if (!parsed.success) throw new GuardProviderError('invalid_response');
  const result = parsed.data.results[0];
  if (!result) throw new GuardProviderError('invalid_response');
  const categoryKeys = Object.keys(result.categories).sort();
  const scoreKeys = Object.keys(result.category_scores).sort();
  if (
    categoryKeys.length !== scoreKeys.length ||
    categoryKeys.some((key, i) => key !== scoreKeys[i])
  ) {
    throw new GuardProviderError('invalid_response');
  }
  for (const category of REQUIRED_MODERATION_CATEGORIES) {
    if (
      typeof result.categories[category] !== 'boolean' ||
      typeof result.category_scores[category] !== 'number'
    ) {
      throw new GuardProviderError('invalid_response');
    }
  }
  const anyCategory = Object.values(result.categories).some(Boolean);
  if (result.flagged !== anyCategory) throw new GuardProviderError('invalid_response');
  let maxScore = 0;
  let maxCategory: string | null = null;
  for (const [category, score] of Object.entries(result.category_scores)) {
    if (score > maxScore) {
      maxScore = score;
      maxCategory = category;
    }
  }
  return {
    flagged: result.flagged,
    categories: result.categories,
    categoryScores: result.category_scores,
    maxScore,
    maxCategory,
  };
}

function sanitizeProviderCode(value: unknown): string | null {
  return typeof value === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(value) ? value : null;
}

function normalizeEndpoint(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed.replace(/\/+$/, '') : undefined;
}

export function isValidGuardrailIdentifier(value: string): boolean {
  return GUARDRAIL_ID_PATTERN.test(value) || GUARDRAIL_ARN_PATTERN.test(value);
}

export function isPublishedGuardrailVersion(value: string): boolean {
  return PUBLISHED_VERSION_PATTERN.test(value);
}

export function isValidBedrockRegion(value: string): boolean {
  return value === EXPECTED_BEDROCK_REGION;
}

export function isValidBedrockEndpoint(value: string | undefined): boolean {
  const endpoint = normalizeEndpoint(value);
  return endpoint === undefined || endpoint === ALLOWED_BEDROCK_ENDPOINT;
}

function parsePositiveUnitCost(raw: string | undefined, fallback: number): number {
  const trimmed = raw?.trim();
  if (!trimmed) return fallback;
  const value = Number(trimmed);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function totalUsageUnits(usage: z.infer<typeof UsageSchema>): number {
  return (
    (usage.topicPolicyUnits ?? 0) +
    (usage.contentPolicyUnits ?? 0) +
    (usage.wordPolicyUnits ?? 0) +
    (usage.sensitiveInformationPolicyUnits ?? 0) +
    (usage.contextualGroundingPolicyUnits ?? 0) +
    (usage.contentPolicyImageUnits ?? 0) +
    (usage.automatedReasoningPolicyUnits ?? 0)
  );
}

/** Fixed names in list order, so neither provider strings nor match positions reach the log. */
function allowlistedPiiTypes(detected: ReadonlySet<string>): GuardPiiType[] {
  const known = GUARD_PII_TYPES.filter((type) => detected.has(type));
  return known.length < detected.size ? [...known, 'OTHER'] : known;
}

/** Bedrock may leave coverage out. When it reports one, it must cover all the characters it counts. */
const FullTextCoverage = z
  .object({ textCharacters: z.object({ guarded: z.number(), total: z.number() }) })
  .refine(({ textCharacters: { guarded, total } }) => total > 0 && guarded === total)
  .optional();
/** The same coverage, reported per assessment. */
const FullyCoveredMetrics = z.object({ guardrailCoverage: FullTextCoverage }).optional();

type GuardrailResponse = z.infer<typeof GuardrailResponseSchema>;

/** Whether the attack, harm and PII checks ran, and over the whole text as far as reported. */
function isComplete({ assessments, usage, guardrailCoverage }: GuardrailResponse): boolean {
  return (
    (usage.contentPolicyUnits ?? 0) > 0 &&
    (usage.sensitiveInformationPolicyUnits ?? 0) > 0 &&
    FullTextCoverage.safeParse(guardrailCoverage).success &&
    assessments.every((a) => FullyCoveredMetrics.safeParse(a.invocationMetrics).success)
  );
}

/** Whether blocked names are the sole finding (spec 039 FR-015). */
function isNameOnly({ assessments }: GuardrailResponse): boolean {
  const entities = assessments.flatMap((a) => a.sensitiveInformationPolicy?.piiEntities ?? []);
  const regexes = assessments.flatMap((a) => a.sensitiveInformationPolicy?.regexes ?? []);
  const found = entities.filter((e) => e.action !== 'NONE' || e.detected === true);
  return (
    found.length > 0 &&
    found.every((e) => e.type === 'NAME' && e.action === 'BLOCKED') &&
    regexes.every((r) => r.action === 'NONE' && r.detected !== true)
  );
}

/** The names behind a name-only finding, or undefined when the provider left one out. */
function foundNames({ assessments }: GuardrailResponse): string[] | undefined {
  const matches = assessments
    .flatMap((a) => a.sensitiveInformationPolicy?.piiEntities ?? [])
    .filter((e) => e.action !== 'NONE' || e.detected === true)
    .map((e) => e.match?.trim());
  return matches.every((match) => match !== undefined && match !== '')
    ? [...new Set(matches as string[])]
    : undefined;
}

/** Parse and validate ApplyGuardrail output, mapping policies to stable server codes. */
export function parseGuardrailResponse(value: unknown, source: GuardrailSource): GuardrailResult {
  const parsed = GuardrailResponseSchema.safeParse(value);
  if (!parsed.success) throw new GuardProviderError('invalid_response');
  const { action, assessments, usage } = parsed.data;
  let promptAttack = false;
  let harmfulContent = false;
  const detectedPii = new Set<string>();
  for (const assessment of assessments) {
    for (const filter of assessment.contentPolicy?.filters ?? []) {
      if (filter.action !== 'BLOCKED' && filter.detected !== true) continue;
      if (filter.type === 'PROMPT_ATTACK') promptAttack = true;
      else harmfulContent = true;
    }
    for (const entity of assessment.sensitiveInformationPolicy?.piiEntities ?? []) {
      if (entity.action !== 'NONE' || entity.detected === true) detectedPii.add(entity.type);
    }
    for (const regex of assessment.sensitiveInformationPolicy?.regexes ?? []) {
      if (regex.action !== 'NONE' || regex.detected === true) detectedPii.add('OTHER');
    }
  }
  const anyBlocked = promptAttack || harmfulContent || detectedPii.size > 0;
  const summary = { totalUnits: totalUsageUnits(usage) };
  const complete = isComplete(parsed.data);
  if (action === 'NONE') {
    if (anyBlocked) throw new GuardProviderError('invalid_response');
    return {
      verdict: 'allow',
      code: 'clean',
      ...(complete ? { complete } : {}),
      usage: summary,
    };
  }
  if (!anyBlocked) throw new GuardProviderError('invalid_response');
  if (source === 'OUTPUT' && promptAttack) throw new GuardProviderError('invalid_response');
  if (source === 'INPUT' && promptAttack) {
    return {
      verdict: 'block',
      code: 'prompt_injection',
      reason: 'prompt_attack',
      usage: summary,
    };
  }
  if (harmfulContent) {
    return {
      verdict: 'block',
      code: 'moderation',
      reason: 'content_filter',
      usage: summary,
    };
  }
  const nameOnly = complete && isNameOnly(parsed.data);
  const names = nameOnly ? foundNames(parsed.data) : undefined;
  return {
    verdict: 'block',
    code: 'policy_violation',
    reason: 'sensitive_information',
    piiTypes: allowlistedPiiTypes(detectedPii),
    ...(nameOnly ? { nameOnly } : {}),
    ...(names ? { names } : {}),
    usage: summary,
  };
}

async function errorCode(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { error?: { code?: unknown; type?: unknown } };
    const code = body.error?.code ?? body.error?.type;
    return sanitizeProviderCode(code);
  } catch {
    return null;
  }
}

/** Evidence assembly for classifiers: labels are fixed server names, text is delimited data. */
export function classifierEvidence(input: Pick<GuardrailRequest, 'fields' | 'data'>): string {
  const parts = input.fields.map(
    (f) => `<untrusted label="${f.source.replace(/[^a-z0-9_]/gi, '_')}">\n${f.text}\n</untrusted>`,
  );
  if (input.data !== undefined) {
    parts.push(`<untrusted label="data">\n${JSON.stringify(input.data)}\n</untrusted>`);
  }
  return parts.join('\n');
}

export interface OpenAiGuardProviderOptions {
  baseUrl?: string;
  moderationModel?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * OpenAI adapter for the Moderation endpoint only. It has no store parameter (no retention).
 * Logs and errors carry only status and provider error code, never the API key or body.
 */
export class OpenAiGuardProvider {
  private readonly baseUrl: string;
  private readonly moderationModel: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly apiKey: string,
    options: OpenAiGuardProviderOptions = {},
  ) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.moderationModel = options.moderationModel ?? DEFAULT_MODERATION_MODEL;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async request(
    url: string,
    body: unknown,
    options: GuardProviderCallOptions = {},
  ): Promise<unknown> {
    let res: Response;
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${url}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      if (options.signal?.aborted) throw new GuardProviderError('aborted');
      const name = error instanceof Error ? error.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new GuardProviderError('timeout');
      }
      throw new GuardProviderError('network');
    }
    if (!res.ok) throw new GuardProviderError('http', res.status, await errorCode(res));
    try {
      return await res.json();
    } catch {
      throw new GuardProviderError('invalid_response');
    }
  }

  async moderate(input: string, options: GuardProviderCallOptions = {}): Promise<ModerationResult> {
    const body = await this.request(
      '/moderations',
      // The Moderation API accepts only input and model; it has no store parameter.
      // https://developers.openai.com/api/reference/resources/moderations/methods/create
      { model: this.moderationModel, input },
      options,
    );
    return parseModerationResponse(body);
  }
}

export interface BedrockRuntimeClientLike {
  send(command: unknown, options?: { abortSignal?: AbortSignal }): Promise<unknown>;
}

export interface BedrockGuardrailProviderOptions {
  guardrailIdentifier: string;
  guardrailVersion: string;
  region?: string;
  endpoint?: string;
  timeoutMs?: number;
  unitCostUsd?: number;
  maxAttempts?: number;
  client?: BedrockRuntimeClientLike;
}

/**
 * AWS Bedrock Guardrails adapter (`ApplyGuardrail`). The client uses the SDK default credential
 * chain (EC2 instance role / IMDSv2); no long-lived access keys are read from the environment.
 */
export class BedrockGuardrailProvider {
  private readonly client: BedrockRuntimeClientLike;
  private readonly guardrailIdentifier: string;
  private readonly guardrailVersion: string;
  private readonly timeoutMs: number;
  private readonly unitCostUsd: number;

  constructor(options: BedrockGuardrailProviderOptions);
  constructor(
    client: BedrockRuntimeClientLike,
    options: Omit<BedrockGuardrailProviderOptions, 'client'>,
  );
  constructor(
    first: BedrockGuardrailProviderOptions | BedrockRuntimeClientLike,
    second?: Omit<BedrockGuardrailProviderOptions, 'client'>,
  ) {
    const options = (second ?? first) as Omit<BedrockGuardrailProviderOptions, 'client'> & {
      client?: BedrockRuntimeClientLike;
    };
    const region = options.region ?? EXPECTED_BEDROCK_REGION;
    if (
      !isValidGuardrailIdentifier(options.guardrailIdentifier) ||
      !isPublishedGuardrailVersion(options.guardrailVersion) ||
      !isValidBedrockRegion(region) ||
      !isValidBedrockEndpoint(options.endpoint)
    ) {
      throw new GuardProviderError('invalid_response');
    }
    this.guardrailIdentifier = options.guardrailIdentifier;
    this.guardrailVersion = options.guardrailVersion;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.unitCostUsd = options.unitCostUsd ?? DEFAULT_BEDROCK_TEXT_UNIT_COST_USD;
    const endpoint = normalizeEndpoint(options.endpoint);
    this.client =
      (second ? (first as BedrockRuntimeClientLike) : options.client) ??
      new BedrockRuntimeClient({
        region,
        endpoint: endpoint ?? ALLOWED_BEDROCK_ENDPOINT,
        maxAttempts: options.maxAttempts ?? 1,
      });
  }

  /** Validate the client region/credentials before the service sends any external body. */
  async preflight(): Promise<void> {
    const config = (
      this.client as {
        config?: { region?: unknown; credentials?: unknown };
      }
    ).config;
    let resolvedRegion: unknown = config?.region;
    if (typeof resolvedRegion === 'function') {
      try {
        resolvedRegion = await (resolvedRegion as () => Promise<unknown>)();
      } catch {
        throw new GuardProviderError('invalid_response');
      }
    }
    if (resolvedRegion !== undefined && resolvedRegion !== EXPECTED_BEDROCK_REGION) {
      throw new GuardProviderError('invalid_response');
    }
    if (typeof config?.credentials === 'function') {
      let resolved: unknown;
      try {
        resolved = await (config.credentials as () => Promise<unknown>)();
      } catch (error) {
        const candidate = error as { name?: unknown; code?: unknown };
        const code = sanitizeProviderCode(candidate.code) ?? sanitizeProviderCode(candidate.name);
        if (code) throw new GuardProviderError('http', undefined, code);
        throw new GuardProviderError('network');
      }
      if (!resolved || typeof resolved !== 'object') {
        throw new GuardProviderError('http', undefined, 'CredentialsProviderError');
      }
    }
  }

  async guardrail(
    input: GuardrailRequest,
    options: GuardProviderCallOptions = {},
  ): Promise<GuardrailResult> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
    const evidence = classifierEvidence(input);
    if (Array.from(evidence).length > MAX_GUARDRAIL_TEXT_LENGTH) {
      throw new GuardProviderError('invalid_response');
    }
    const command = new ApplyGuardrailCommand({
      guardrailIdentifier: this.guardrailIdentifier,
      guardrailVersion: this.guardrailVersion,
      source: input.source,
      content: [{ text: { text: evidence } }],
    });
    let response: unknown;
    try {
      response = await this.client.send(command, { abortSignal: signal });
    } catch (error) {
      if (options.signal?.aborted) throw new GuardProviderError('aborted');
      const name = error instanceof Error ? error.name : '';
      if (timeout.aborted || name === 'TimeoutError' || name === 'AbortError') {
        throw new GuardProviderError('timeout');
      }
      const candidate = error as {
        name?: unknown;
        code?: unknown;
        $metadata?: { httpStatusCode?: unknown };
      };
      const status =
        typeof candidate.$metadata?.httpStatusCode === 'number'
          ? candidate.$metadata.httpStatusCode
          : undefined;
      const nameCode = name && name !== 'Error' ? sanitizeProviderCode(name) : null;
      const code = sanitizeProviderCode(candidate.code) ?? nameCode;
      if (status !== undefined || code) throw new GuardProviderError('http', status, code);
      throw new GuardProviderError('network');
    }
    const result = parseGuardrailResponse(response, input.source);
    const costUsd = (result.usage?.totalUnits ?? 0) * this.unitCostUsd;
    return costUsd > 0 ? { ...result, costUsd } : result;
  }
}

/** Compose Moderation and Guardrail providers behind the single service provider interface. */
export class CompositeGuardProvider implements AiGuardProvider {
  constructor(
    private readonly moderation: Pick<AiGuardProvider, 'moderate'>,
    private readonly guardrails: Pick<AiGuardProvider, 'guardrail'> & {
      preflight?: () => Promise<void>;
    },
  ) {}

  moderate(input: string, options?: GuardProviderCallOptions): Promise<ModerationResult> {
    return this.moderation.moderate(input, options);
  }

  guardrail(input: GuardrailRequest, options?: GuardProviderCallOptions): Promise<GuardrailResult> {
    return this.guardrails.guardrail(input, options);
  }

  async preflight(): Promise<void> {
    await this.guardrails.preflight?.();
  }
}

export interface GuardProviderEnvOptions {
  bedrockClient?: BedrockRuntimeClientLike;
  fetchImpl?: typeof fetch;
  unitCostUsd?: number;
}

/**
 * Provider from environment. Returns null unless external guard calls are explicitly approved and
 * OpenAI Moderation plus a published Bedrock guardrail ID/version are configured, so external
 * Bedrock calls stay at zero until the operator opts in. Application credentials come from the
 * AWS SDK default chain (EC2 instance role); no access keys are read from env.
 */
export function guardProviderFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  options: GuardProviderEnvOptions = {},
): AiGuardProvider | null {
  const key = env.OPENAI_API_KEY?.trim();
  if (!key) return null;
  if (env.AI_GUARD_PROVIDER_APPROVED !== 'true') return null;
  const guardrailIdentifier = env.AI_GUARD_BEDROCK_GUARDRAIL_ID?.trim() ?? '';
  const guardrailVersion = env.AI_GUARD_BEDROCK_GUARDRAIL_VERSION?.trim() ?? '';
  const region = env.AI_GUARD_BEDROCK_REGION?.trim() || EXPECTED_BEDROCK_REGION;
  if (
    !isValidGuardrailIdentifier(guardrailIdentifier) ||
    !isPublishedGuardrailVersion(guardrailVersion) ||
    !isValidBedrockRegion(region) ||
    !isValidBedrockEndpoint(env.AI_GUARD_BEDROCK_ENDPOINT)
  ) {
    return null;
  }
  const endpoint = normalizeEndpoint(env.AI_GUARD_BEDROCK_ENDPOINT);
  const timeout = Number(env.AI_GUARD_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS;
  const unitCostUsd =
    options.unitCostUsd ??
    parsePositiveUnitCost(
      env.AI_GUARD_BEDROCK_TEXT_UNIT_COST_USD,
      DEFAULT_BEDROCK_TEXT_UNIT_COST_USD,
    );
  const moderation = new OpenAiGuardProvider(key, {
    ...(env.OPENAI_API_BASE_URL ? { baseUrl: env.OPENAI_API_BASE_URL } : {}),
    ...(env.OPENAI_MODERATION_MODEL ? { moderationModel: env.OPENAI_MODERATION_MODEL } : {}),
    timeoutMs,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  const client =
    options.bedrockClient ??
    new BedrockRuntimeClient({
      region,
      endpoint: endpoint ?? ALLOWED_BEDROCK_ENDPOINT,
      maxAttempts: 1,
    });
  const guardrails = new BedrockGuardrailProvider(client, {
    guardrailIdentifier,
    guardrailVersion,
    region,
    timeoutMs,
    unitCostUsd,
    maxAttempts: 1,
    ...(endpoint ? { endpoint } : {}),
  });
  return new CompositeGuardProvider(moderation, guardrails);
}
