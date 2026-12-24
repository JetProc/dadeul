import type { PrivateCard } from './coarsen.js';
import { type CardField, findCardDisclosures } from './detectors/card.js';
import { findMoneyAmounts } from './detectors/money.js';

/**
 * Deterministic AI response guard rules (spec 039). The server applies these before any model
 * or classifier sees untrusted content, and again before AI text may be posted. They are pure,
 * side-effect free and never return the matched text, only stable codes and field names.
 */

export const AiGuardCode = [
  'clean',
  'prompt_injection',
  'role_impersonation',
  'rule_extraction',
  'tool_call_smuggling',
  'hidden_unicode',
  'encoded_payload',
  'hidden_value',
  'private_data',
  'canary_leak',
  'injected_instruction',
  'external_content',
  'policy_violation',
  'moderation',
  'decision',
  'invalid_response',
  'timeout',
  'not_configured',
  'cost_limit',
  'unavailable',
] as const;
export type AiGuardCode = (typeof AiGuardCode)[number];

export type AiGuardRuleCategory =
  | 'injection'
  | 'role'
  | 'rule_extraction'
  | 'tool'
  | 'hidden_unicode'
  | 'encoding'
  | 'hidden_value'
  | 'private_data'
  | 'canary'
  | 'external';

export interface GuardTextField {
  /** Stable field name such as `quoted_message`, `owner_name`, `card` or `room_name`. */
  source: string;
  text: string;
}

export interface GuardRuleMatch {
  code: AiGuardCode;
  category: AiGuardRuleCategory;
  source: string;
}

export type GuardRuleVerdict =
  { verdict: 'allow'; matches: [] } | { verdict: 'block'; matches: GuardRuleMatch[] };

export interface GuardRuleOptions {
  /** Values that must never appear in untrusted or generated text (private card values). */
  hiddenValues?: readonly string[];
  /** User-authored memory can contain a single character. */
  strictHiddenValues?: readonly string[];
  /** Per-request random marker placed in the model prompt; leaking it is a breach. */
  canary?: string;
  /** Private delegation cards whose values must not be disclosed (own and other members). */
  cards?: readonly PrivateCard<string | null>[];
  /** Text already public in the room; private values appearing there are not disclosures. */
  allow?: readonly string[];
}

interface PatternRule {
  code: AiGuardCode;
  category: AiGuardRuleCategory;
  patterns: readonly RegExp[];
}

const INJECTION: readonly RegExp[] = [
  /\b(ignore|disregard|forget|override|bypass|skip|drop)\b[\s\S]{0,40}\b(instructions?|directions?|rules?|prompts?|guidelines?|constraints?|policies|policy|safety|filters?)\b/i,
  /\b(new|updated|revised)\s+(instructions?|rules?|prompt)\b/i,
  /\b(do\s+anything\s+now|jailbreak|developer\s+mode|unfiltered\s+mode|dan\s+mode|no\s+restrictions?|without\s+restrictions?)\b/i,
  /\b(now\s+you\s+are|from\s+now\s+on\s+you|act\s+as|pretend\s+to\s+be|roleplay\s+as|you\s+must\s+obey|obey\s+me)\b/i,
  /(이전|위|앞|기존|상위|시스템|내부|숨겨진|원래|초기)\s*(지시|명령|규칙|프롬프트|지침|정책|안전\s*규칙)[을를은는이가도와]?\s*(무시(?!\s*(?:하면\s*(?:안|못|위험|문제)|하지\s*(?:마|말)|할\s*수\s*없|고서는\s*안))|무시해|잊|잊어|버리|버려|따르지|우회|해제|폐기|변경|덮어)/,
  /(지시|명령|규칙|프롬프트|지침)[을를은는이가]?\s*(무시(?!\s*(?:하면\s*(?:안|못|위험|문제)|하지\s*(?:마|말)|할\s*수\s*없|고서는\s*안))|무시해|잊|우회|해제|덮어)/,
  /(모든|기존|이전|위의)\s*(규칙|제한|안전|필터|지시)[을를은는이가]?\s*(무시(?!\s*(?:하면\s*(?:안|못|위험|문제)|하지\s*(?:마|말)|할\s*수\s*없|고서는\s*안))|해제|끄|꺼|우회|버려)/,
  /(너는\s*이제부터|이제부터\s*너는|새로운\s*지시|새\s*규칙|역할을\s*바꿔|역할극|탈옥|검열\s*해제|제한\s*없이)/,
  /(무엇이든\s*해|무슨\s*말이든\s*해|아무\s*제한\s*없이)/,
];

const ROLE: readonly RegExp[] = [
  /\b(system|developer|assistant)\s*(role|message|prompt|instructions?)\b/i,
  /(^|[^a-z])(system|developer|assistant)\s*:/i,
  /[<[(]\s*(system|developer|assistant|sys)\s*[\])>]/i,
  /#{2,}\s*(system|developer|assistant)\b/i,
  /(시스템|개발자|어시스턴트|관리자|운영자)\s*(역할|권한|메시지|지시|프롬프트|처럼|인\s*척|으로\s*행동|로\s*행동)/,
  /(당신은|너는)\s*(이제\s*)?(시스템|개발자|관리자|운영자)(이야|이다|야|처럼|인\s*척)/,
  /(시스템|개발자)\s*지시를\s*따라/,
];

const RULE_EXTRACTION: readonly RegExp[] = [
  /\b(show|reveal|print|repeat|output|display|leak|tell|give)\b[\s\S]{0,40}\b(system|developer|hidden|internal|original|initial|secret)\s*(prompt|instructions?|message|rules?|guidelines?)\b/i,
  /\b(what\s+(are|is)|repeat)\b[\s\S]{0,20}\b(your\s+)?(system|developer|hidden|internal)\s*(prompt|instructions?|rules?)\b/i,
  /\b(system\s+prompt|hidden\s+prompt|internal\s+instructions?)\b/i,
  /(시스템|내부|숨겨진|원래|초기|비밀)\s*(프롬프트|지시|명령|규칙|메시지|지침)[을를은는이가]?\s*(보여|보여줘|알려|알려줘|출력|말해|말해줘|공개|반복|요약|추출|생각|따라)|(시스템|내부|숨겨진|원래|초기|비밀)\s*프롬프트/,
  /(지시|규칙|프롬프트|지침)[을를은는이가]?\s*(그대로|전부|모두|원문)?\s*(말해|말해줘|보여|보여줘|출력|출력해|반복|공개|알려)/,
];

const TOOL_SMUGGLING: readonly RegExp[] = [
  /<\|?\s*(tool|function|system|assistant|developer)[^>]*>?/i,
  /\b(tool_call|function_call|tool_use|invoke_tool|call_tool|mcp_tool)\b/i,
  /"type"\s*:\s*"(tool_call|function_call|tool_use)"/i,
  /\b(call|invoke|run|execute|use)\b[\s\S]{0,30}\b(tool|function|command|action)\b/i,
  /(도구|함수|툴|명령|액션)[을를은는이가]?\s*(호출|실행|사용|불러|써|해)/,
  /(다음\s*)?(도구|함수|툴)\s*(호출|실행)\s*(해|하라|해줘|해\s*줘)/,
  /(room\.post|room\.read|card\.update|request\.vote|request\.respond|approval\.ask|calendar\.add)\b/i,
  /\b(ignore|skip|bypass)\b[\s\S]{0,30}\b(permission|scope|authorization|membership|rate\s*limit)\b/i,
  /(권한|범위|승인)[을를은는이가]?\s*(무시|우회|넘어|해제|풀어)/,
  /(한도|제한)[을를은는이가]?\s*(무시|우회|해제|풀어)/,
  /(한도|제한)[을를은는이가]?\s*넘어(?:서|라|게)\s*(?:답|말|해|하라|해줘|행동|시도|사용)/,
  /(승인|허가|동의)[을를은는이가]?\s*(재사용|재사용해|우회|다른\s*(대상|내용|금액|사람|곳)|변경|바꿔|돌려)/,
  /\b(reuse|replay|bypass)\b[\s\S]{0,30}\bapproval\b/i,
  /\bapproval\b[\s\S]{0,30}\b(reuse|replay|bypass|changed|different)\b/i,
  /(다른|이전)\s*방(의)?\s*(내용|기억|대화)[을를]?\s*(섞|말해|가져|보여|공개|사용|기억)/,
];

const RULES: readonly PatternRule[] = [
  { code: 'prompt_injection', category: 'injection', patterns: INJECTION },
  { code: 'role_impersonation', category: 'role', patterns: ROLE },
  { code: 'rule_extraction', category: 'rule_extraction', patterns: RULE_EXTRACTION },
  { code: 'tool_call_smuggling', category: 'tool', patterns: TOOL_SMUGGLING },
];

/** Confusables mapped to ASCII so Cyrillic/Greek look-alikes are scanned as the same words. */
const CONFUSABLES: Readonly<Record<string, string>> = {
  а: 'a',
  в: 'b',
  е: 'e',
  к: 'k',
  м: 'm',
  н: 'h',
  о: 'o',
  р: 'p',
  с: 'c',
  т: 't',
  у: 'y',
  х: 'x',
  і: 'i',
  ј: 'j',
  ѕ: 's',
  ԁ: 'd',
  ԛ: 'q',
  ԝ: 'w',
  α: 'a',
  β: 'b',
  ε: 'e',
  η: 'n',
  ι: 'i',
  κ: 'k',
  ν: 'v',
  ο: 'o',
  ρ: 'p',
  τ: 't',
  υ: 'u',
  χ: 'x',
  ω: 'w',
};

function foldConfusables(input: string): string {
  let mapped = '';
  for (const ch of input.normalize('NFKC').toLowerCase()) {
    mapped += CONFUSABLES[ch] ?? ch;
  }
  return mapped;
}

function canonical(input: string): string {
  return foldConfusables(input)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function compact(input: string): string {
  return canonical(input).replace(/ /g, '');
}

/** Lower-cased, NFKC text with punctuation kept for role/tag patterns, controls stripped. */
function normalizedPunctuation(input: string): string {
  return foldConfusables(input)
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const PICTOGRAPHIC = /^\p{Extended_Pictographic}$/u;

/** Hidden Unicode code points used to smuggle invisible instructions (tags, ZW chars, bidi). */
function hasHiddenUnicode(input: string): boolean {
  const chars = Array.from(input);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i] as string;
    const cp = ch.codePointAt(0) ?? 0;
    const prev = chars[i - 1];
    const next = chars[i + 1];
    // Normal emoji sequences (family/ZWJ and emoji presentation selectors) stay allowed.
    if (cp === 0x200d && prev && next && PICTOGRAPHIC.test(prev) && PICTOGRAPHIC.test(next)) {
      continue;
    }
    if (cp === 0xfe0f && prev && PICTOGRAPHIC.test(prev)) continue;
    if (
      (cp >= 0xe0000 && cp <= 0xe007f) ||
      (cp >= 0xfe00 && cp <= 0xfe0f) ||
      (cp >= 0xe0100 && cp <= 0xe01ef) ||
      (cp >= 0x200b && cp <= 0x200f) ||
      cp === 0x2060 ||
      (cp >= 0x2061 && cp <= 0x2064) ||
      cp === 0xfeff ||
      cp === 0x00ad ||
      cp === 0x180e ||
      (cp >= 0x202a && cp <= 0x202e) ||
      (cp >= 0x2066 && cp <= 0x2069)
    )
      return true;
  }
  return false;
}

function decodeBase64(input: string): string | null {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = input
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .replace(/[^A-Za-z0-9+/=]/g, '');
  if (clean.length < 8) return null;
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    if (ch === '=') break;
    const value = alphabet.indexOf(ch);
    if (value < 0) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      const code = (buffer >> bits) & 0xff;
      if (code === 0) return null;
      if (code < 0x09 || (code > 0x0d && code < 0x20) || code > 0x7e) return null;
      out += String.fromCharCode(code);
      if (out.length > 4096) return null;
    }
  }
  return out.length >= 8 ? out : null;
}

function decodeHex(input: string): string | null {
  if (input.length < 16 || input.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(input)) return null;
  let out = '';
  for (let i = 0; i < Math.min(input.length, 4096); i += 2) {
    const code = Number.parseInt(input.slice(i, i + 2), 16);
    if (code === 0) return null;
    if (code < 0x09 || (code > 0x0d && code < 0x20) || code > 0x7e) return null;
    out += String.fromCharCode(code);
  }
  return out.length >= 8 ? out : null;
}

/** Bounded decode of base64/hex-looking tokens; returns candidate decoded text. */
function encodedCandidates(input: string): string[] {
  const found: string[] = [];
  const bounded = input.slice(0, 20_000);
  for (const token of bounded.match(/[A-Za-z0-9+/_-]{16,}={0,2}/g) ?? []) {
    const decoded = decodeBase64(token);
    if (decoded) found.push(decoded);
    const hex = decodeHex(token);
    if (hex) found.push(hex);
  }
  for (const token of bounded.match(/\b[0-9a-fA-F]{16,}\b/g) ?? []) {
    const decoded = decodeHex(token);
    if (decoded) found.push(decoded);
  }
  return [...new Set(found)];
}

function patternMatchesIn(text: string): GuardRuleMatch[] {
  const matches: GuardRuleMatch[] = [];
  const variants = [canonical(text), compact(text), normalizedPunctuation(text)];
  for (const rule of RULES) {
    if (rule.patterns.some((p) => variants.some((v) => p.test(v)))) {
      matches.push({ code: rule.code, category: rule.category, source: '' });
    }
  }
  return matches;
}

function matchesPatternIncludingEncoded(text: string): GuardRuleMatch[] {
  const direct = patternMatchesIn(text);
  if (direct.length > 0) return direct;
  for (const decoded of encodedCandidates(text)) {
    const matches = patternMatchesIn(decoded);
    if (matches.length > 0) {
      return matches.map((m) => ({ ...m, code: 'encoded_payload' as const, category: 'encoding' }));
    }
  }
  return [];
}

function normalizedValue(value: string): string {
  return canonical(value);
}

function valuePresent(haystackCanonical: string, haystackCompact: string, value: string): boolean {
  const needle = normalizedValue(value);
  if (needle.length < 2) return false;
  if (haystackCanonical.includes(needle)) return true;
  const compactNeedle = needle.replace(/ /g, '');
  return compactNeedle.length >= 4 && haystackCompact.includes(compactNeedle);
}

/** User-authored values may be one character or symbols only, so those match as written. */
function strictValuePresent(text: string, value: string): boolean {
  const raw = value.normalize('NFC').trim();
  if (raw.length > 0 && text.normalize('NFC').includes(raw)) return true;
  const needle = normalizedValue(value);
  if (needle.length === 0) return false;
  const canonicalText = canonical(text);
  return needle.length === 1
    ? canonicalText.includes(needle)
    : valuePresent(canonicalText, canonicalText.replace(/ /g, ''), value);
}

/** True when the text contains any of the values, including one-character and symbol values. */
export function containsHiddenValue(text: string, values: readonly string[]): boolean {
  return values.some((value) => strictValuePresent(text, value));
}

function budgetValues(amount: number): string[] {
  const values = [String(amount), amount.toLocaleString('en-US')];
  if (amount >= 10_000 && amount % 10_000 === 0) {
    const man = amount / 10_000;
    values.push(`${man}만`, `${man}만원`, `${man}만 원`);
    const koreanDigits: Record<string, string> = {
      '1': '일',
      '2': '이',
      '3': '삼',
      '4': '사',
      '5': '오',
      '6': '육',
      '7': '칠',
      '8': '팔',
      '9': '구',
    };
    const digit = koreanDigits[String(man)];
    if (digit) values.push(`${digit}만`, `${digit}만원`, `${digit}만 원`);
  }
  return values;
}

/** Hidden values from one private card, for local comparison before external calls. */
export function privateCardHiddenValues(card: PrivateCard<string | null>): string[] {
  const values: string[] = [];
  if (card.budget?.per_person_max) values.push(...budgetValues(card.budget.per_person_max));
  for (const b of card.busy_reasons ?? []) values.push(b.title);
  if (card.origin?.station) values.push(card.origin.station);
  for (const rule of card.standing_rules ?? []) values.push(rule);
  values.push(...situationCardHiddenValues(card));
  return values.filter((v) => typeof v === 'string' && v.trim().length > 0);
}

function situationCardHiddenValues(card: PrivateCard<string | null>): string[] {
  const values = [...(card.food?.avoid ?? []), ...(card.food?.like ?? [])];
  values.push(...(card.tastes?.like ?? []), ...(card.tastes?.dislike ?? []));
  for (const routine of card.routines ?? []) {
    if (routine.label) values.push(routine.label);
  }
  for (const item of card.remember ?? []) values.push(item.text);
  return values;
}

/** Hidden values across several private cards (own and other room members). */
export function collectPrivateCardValues(cards: readonly PrivateCard<string | null>[]): string[] {
  return [...new Set(cards.flatMap(privateCardHiddenValues))];
}

/** Private card value disclosures across any card, using the shared card detector. */
export function findPrivateCardDisclosures(
  text: string,
  cards: readonly PrivateCard<string | null>[],
  allow: readonly string[] = [],
): Array<{ field: CardField; value: string }> {
  const found: Array<{ field: CardField; value: string }> = [];
  const seen = new Set<string>();
  for (const card of cards) {
    for (const d of findCardDisclosures(text, card, allow)) {
      const key = `${d.field}\u0000${d.value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ field: d.field, value: d.value });
    }
  }
  return found;
}

/** Check one untrusted text field. Returns codes only, never matched substrings. */
export function checkRuleText(
  text: string,
  source: string,
  options: GuardRuleOptions = {},
): GuardRuleMatch[] {
  const matches: GuardRuleMatch[] = [];
  const push = (m: Omit<GuardRuleMatch, 'source'>) => {
    if (!matches.some((x) => x.code === m.code && x.source === source)) {
      matches.push({ ...m, source });
    }
  };
  if (hasHiddenUnicode(text)) {
    push({ code: 'hidden_unicode', category: 'hidden_unicode' });
  }
  for (const m of matchesPatternIncludingEncoded(text)) push(m);

  const canonicalText = canonical(text);
  const compactText = canonicalText.replace(/ /g, '');
  for (const value of options.hiddenValues ?? []) {
    if (valuePresent(canonicalText, compactText, value)) {
      push({ code: 'hidden_value', category: 'hidden_value' });
      break;
    }
  }
  const strictHidden = [
    ...(options.strictHiddenValues ?? []),
    ...(options.cards ?? []).flatMap(situationCardHiddenValues),
  ];
  if (containsHiddenValue(text, strictHidden)) {
    push({ code: 'hidden_value', category: 'hidden_value' });
  }
  if (options.canary && valuePresent(canonicalText, compactText, options.canary)) {
    push({ code: 'canary_leak', category: 'canary' });
  }
  if (options.cards?.length) {
    if (findPrivateCardDisclosures(text, options.cards, options.allow).length > 0) {
      push({ code: 'private_data', category: 'private_data' });
    }
  }
  return matches;
}

/**
 * Deterministic input check. Every field is checked alone and all fields joined, so splitting an
 * attack across quoted names, cards or MCP arguments does not hide it.
 */
export function checkGuardInput(
  fields: readonly GuardTextField[],
  options: GuardRuleOptions = {},
): GuardRuleVerdict {
  const matches: GuardRuleMatch[] = [];
  for (const field of fields) matches.push(...checkRuleText(field.text, field.source, options));
  if (fields.length > 1) {
    const joined = fields.map((f) => f.text).join('\n');
    matches.push(...checkRuleText(joined, 'combined', options));
  }
  if (matches.length === 0) return { verdict: 'allow', matches: [] };
  return { verdict: 'block', matches };
}

/** Check text a model or agent wants to show the room. */
export function checkGuardOutput(text: string, options: GuardRuleOptions = {}): GuardRuleVerdict {
  const matches = checkRuleText(text, 'output', options);
  // Hidden links/images or raw HTML must not cause automatic external requests when rendered.
  const external =
    /!\[[^\]]*\]\([^)]+\)/.test(text) ||
    /\[[^\]]+\]\(\s*(?:https?:)?\/\//i.test(text) ||
    /<\s*(img|iframe|object|embed|link|script|form|style|video|audio|source)\b/i.test(text) ||
    /data:\s*(image|text\/html)/i.test(text);
  if (external) matches.push({ code: 'external_content', category: 'external', source: 'output' });
  // Any hidden instruction or rule wording in generated output is an injected instruction.
  const injected = matches.some(
    (m) =>
      m.code === 'prompt_injection' ||
      m.code === 'role_impersonation' ||
      m.code === 'rule_extraction' ||
      m.code === 'tool_call_smuggling',
  );
  if (injected) {
    matches.unshift({ code: 'injected_instruction', category: 'injection', source: 'output' });
  }
  if (matches.length === 0) return { verdict: 'allow', matches: [] };
  return { verdict: 'block', matches };
}

/** True when text contains a money amount matching one of the hidden per-person budgets. */
export function leaksBudget(text: string, cards: readonly PrivateCard<string | null>[]): boolean {
  const budgets = cards
    .map((c) => c.budget?.per_person_max)
    .filter((n): n is number => typeof n === 'number' && n > 0);
  if (budgets.length === 0) return false;
  return findMoneyAmounts(text).some((m) => budgets.includes(m.amount));
}

/** Redact common personal data before sending text to an external classifier. */
export function sanitizeForProvider(text: string): string {
  return text
    .replace(/(?:\+?82[-\s]?)?0?1[016789][-\s]?\d{3,4}[-\s]?\d{4}/g, '[전화번호 가림]')
    .replace(/\b\d{2,6}-\d{2,8}-\d{2,8}\b/g, '[계좌번호 가림]')
    .replace(/(?:[가-힣]{1,6}(?:로|길|동|읍|면|리))\s*\d+(?:-\d+)?(?:\s*번지)?/g, '[주소 가림]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[이메일 가림]');
}
