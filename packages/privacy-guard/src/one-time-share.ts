import { checkGuardInput, checkGuardOutput } from './ai-guard.js';
import { ruleAnswerBasis, type WithheldName } from './answer-basis.js';
import type { CoarsenedCard, PublicCard } from './coarsen.js';
import { checkOutput } from './output-filter.js';
import { DEFAULT_DISCLOSURE_LEVELS, type DisclosureLevels } from './policy.js';
import { evaluateSituationCardRule, type SituationQuestion } from './situation-card-rules.js';

/** Questions the server understands without any AI (spec 055). */
export type FixedQuestion = Extract<
  SituationQuestion,
  { kind: 'availability' | 'food' | 'food_list' | 'routine' }
>;

/** Longest sentence an owner can confirm (spec 055 contract). */
export const ONE_TIME_TEXT_MAX_LENGTH = 500;

/** Schemes, `www.` and Markdown links. */
const PUBLIC_LINK = /(?:\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\]\s*\(|\b(?:javascript|data):)/iu;
/**
 * Addresses without a scheme, which also covers email. A name with a Latin letter counts with any
 * ending. Names in other scripts or digits count only with a common ending, so that a missing
 * space ("좋아요.MSG는") or a numbered list ("1.MSG") is not taken for an address.
 */
const BARE_ADDRESS = new RegExp(
  [
    String.raw`(?=[a-z0-9-]*[a-z])[a-z0-9-]+\.(?:[a-z]{2,}|xn--[a-z0-9-]+)(?![a-z0-9])`,
    String.raw`[\p{L}\p{N}-]\.(?:com|net|org|info|biz|io|co|kr|jp|cn|app|dev|me|shop|site|xyz|link|ly)(?![a-z0-9])`,
    String.raw`(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])`,
  ].join('|'),
  'iu',
);

function hasLink(text: string): boolean {
  // Full-width dots and invisible characters read as the plain address to people and apps.
  const plain = text
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/。/gu, '.');
  return PUBLIC_LINK.test(plain) || BARE_ADDRESS.test(plain);
}

/**
 * The fields the room may hear right now: in the public part and still at a public level. The
 * second half matters when a level was narrowed and the stored part has not caught up.
 */
export function publicFixedCard<Expiry extends string | null>(
  pub: PublicCard<Expiry>,
  levels: DisclosureLevels,
): PublicCard<Expiry> {
  const { availability, busy, busy_reasons, food, routines } = pub;
  return {
    room_id: pub.room_id,
    valid_until: pub.valid_until,
    ...(levels.time !== 'none' && availability?.length ? { availability } : {}),
    ...(levels.time !== 'none' && busy?.length ? { busy } : {}),
    ...(levels.time === 'details' && busy_reasons?.length ? { busy_reasons } : {}),
    ...(levels.food === 'preferences' && (food?.avoid.length || food?.like.length) ? { food } : {}),
    ...(levels.routines === 'summary' && routines?.length ? { routines } : {}),
  };
}

/** True when the public part holds the item the question is about. */
export function hasPublicItem(pub: PublicCard<string | null>, question: FixedQuestion): boolean {
  switch (question.kind) {
    case 'availability':
      return Boolean(pub.availability?.length || pub.busy?.length || pub.busy_reasons?.length);
    case 'food':
    case 'food_list':
      return Boolean(pub.food);
    case 'routine':
      return Boolean(pub.routines?.length);
  }
}

/**
 * Answer from the public part alone. There is no parameter for the private part, so whether
 * private information exists cannot change the result (spec 055 FR-002).
 */
export function publicSituationAnswer(
  pub: PublicCard<string | null>,
  question: FixedQuestion,
): { rule: string; text: string } | null {
  if (!hasPublicItem(pub, question)) return null;
  const result = evaluateSituationCardRule(
    { public: pub, private: { room_id: pub.room_id, valid_until: pub.valid_until } },
    question,
  );
  if (!result || !('text' in result) || !isPublishable(result.text)) return null;
  return result;
}

export interface OneTimeDraft {
  text: string;
  /** Names of what the sentence leaves out. No values. */
  withheld: WithheldName[];
}

/**
 * The sentence an owner may confirm, computed on the whole card. Only the owner may see it
 * (spec 055 FR-003). Null when the server cannot decide an answer.
 */
export function privateSituationDraft(
  card: CoarsenedCard<string | null>,
  question: FixedQuestion,
): OneTimeDraft | null {
  const result = evaluateSituationCardRule(card, question);
  if (!result || !('text' in result) || result.undecided) return null;
  if (checkOneTimeText(result.text) !== result.text) return null;
  const basis = ruleAnswerBasis(result.rule, card, DEFAULT_DISCLOSURE_LEVELS);
  return basis && { text: result.text, withheld: basis.withheld };
}

/**
 * The trimmed sentence when it may be sent exactly as written, otherwise null. It refuses and
 * never rewrites, so the owner always confirms the sentence that goes out (spec 055 FR-006).
 */
export function checkOneTimeText(input: string): string | null {
  const text = input.trim();
  if (text.length === 0 || text.length > ONE_TIME_TEXT_MAX_LENGTH) return null;
  return isPublishable(text) ? text : null;
}

/** Local checks only, without any member's private values: a refusal must not hint at them. */
function isPublishable(text: string): boolean {
  return (
    !hasLink(text) &&
    checkGuardInput([{ source: 'question', text }]).verdict === 'allow' &&
    checkGuardOutput(text).verdict === 'allow' &&
    checkOutput(text).action === 'allow'
  );
}
