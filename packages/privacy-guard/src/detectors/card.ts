import type { PrivateCard } from '../coarsen.js';
import { findMoneyAmounts } from './money.js';
import { indexesOf, normalize, toOriginalRange } from './normalize.js';
import { findSharedText } from './shared-text.js';
import type { TextSpan } from './span.js';

/** Which private card field a piece of text reveals. */
export const CardField = ['budget', 'busy_title', 'food', 'origin', 'standing_rule'] as const;
export type CardField = (typeof CardField)[number];

export interface CardDisclosure extends TextSpan {
  field: CardField;
}

/** Terms shorter than this (normalized) are too likely to appear by chance to be matched. */
const MIN_TERM_LENGTH = 2;
/** Standing rules are matched as copied runs of this many characters (or the whole rule). */
const STANDING_RULE_RUN = 12;
/** Standing rules shorter than this are not matched at all. */
const MIN_STANDING_RULE_LENGTH = 6;

/**
 * Find values from the private part of the speaker's delegation card in text the proxy wants to
 * say (docs/product-spec.md §6 rules 1 and 3). The private part only holds what the owner's
 * disclosure levels keep private, so any of it appearing in the room is a breach:
 *
 * - `budget`: the exact per-person maximum, in any common form (40,000원, 4만 원, 40000).
 * - `busy_title`: the title of a busy window (e.g. 야근), when titles are private.
 * - `food`: foods the owner avoids, when food preferences are private. Liked foods are not
 *   matched, since suggesting a cuisine is a normal part of planning.
 * - `origin`: the departure station, when location is private.
 * - `standing_rule`: owner instructions to the proxy, matched as copied runs.
 *
 * `allow` lists text already public in the room (e.g. venue candidates shown by the server); a
 * term that appears in it is not reported.
 */
export function findCardDisclosures(
  text: string,
  card: PrivateCard,
  allow: readonly string[] = [],
): CardDisclosure[] {
  const found: CardDisclosure[] = [];
  const norm = normalize(text);
  const allowed = allow.map((a) => normalize(a).text);
  const isAllowed = (term: string) => allowed.some((a) => a.includes(term));

  const findTerm = (term: string, field: CardField) => {
    const t = normalize(term).text;
    if (t.length < MIN_TERM_LENGTH || isAllowed(t)) return;
    for (const at of indexesOf(norm.text, t)) {
      const { start, end } = toOriginalRange(text, norm, at, at + t.length);
      found.push({ start, end, value: text.slice(start, end), field });
    }
  };

  const max = card.budget?.per_person_max;
  if (max !== undefined && max > 0) {
    for (const m of findMoneyAmounts(text)) {
      if (m.amount === max)
        found.push({ start: m.start, end: m.end, value: m.value, field: 'budget' });
    }
  }
  for (const b of card.busy_reasons ?? []) findTerm(b.title, 'busy_title');
  for (const item of card.food?.avoid ?? []) findTerm(item, 'food');
  if (card.origin) findTerm(card.origin.station, 'origin');

  for (const rule of card.standing_rules ?? []) {
    const length = normalize(rule).text.length;
    if (length < MIN_STANDING_RULE_LENGTH) continue;
    for (const span of findSharedText(text, [rule], Math.min(STANDING_RULE_RUN, length))) {
      found.push({ ...span, field: 'standing_rule' });
    }
  }

  return found.sort((a, b) => a.start - b.start || b.end - a.end);
}
