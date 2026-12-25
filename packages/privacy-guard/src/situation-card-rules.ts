import type { Interval } from '@dadeul/room-protocol';
import type { CoarsenedCard, PublicCard } from './coarsen.js';

export type SituationQuestion =
  | { kind: 'availability'; window: Interval }
  | { kind: 'food'; name: string }
  | { kind: 'food_list' }
  | { kind: 'routine'; day: number; start: string; end: string }
  | { kind: 'remember'; text: string }
  | { kind: 'public_field'; field: 'tastes' | 'food' | 'remember' }
  | { kind: 'unavailable' };

const possible = '가능해요.';
const difficult = '어려워요.';
const needsConfirmation = '확인이 필요해요.';

type RuleResult =
  /** `undecided`: the card does not say, so there is nothing for an owner to confirm. */
  | { rule: 'R1' | 'R2' | 'R2_LIST' | 'R3' | 'R5'; text: string; undecided?: boolean }
  | { rule: 'R4' | 'R6'; field: 'remember'; indices: number[] }
  | { rule: 'R6'; field: 'tastes' | 'food' };

function overlaps(start: number, end: number, otherStart: number, otherEnd: number) {
  return start < otherEnd && otherStart < end;
}

function availability(
  { public: pub, private: priv }: CoarsenedCard<string | null>,
  window: Interval,
): string {
  const start = Date.parse(window.start);
  const end = Date.parse(window.end);
  const busy = pub.busy_reasons ?? priv.busy_reasons ?? pub.busy ?? [];
  if (busy.some((item) => overlaps(start, end, Date.parse(item.start), Date.parse(item.end)))) {
    return difficult;
  }
  const slots = pub.availability ?? priv.availability ?? [];
  return slots.some(
    (slot) =>
      slot.status === 'free' && Date.parse(slot.start) <= start && Date.parse(slot.end) >= end,
  )
    ? possible
    : needsConfirmation;
}

/** The private part keeps the originals; a public-only card has just the summary. */
const routinesOf = (card: CoarsenedCard<string | null>) =>
  card.private.routines ?? card.public.routines;

function routineConflict(
  card: CoarsenedCard<string | null>,
  question: Extract<SituationQuestion, { kind: 'routine' }>,
) {
  // Times are normalized HH:mm. Extend yesterday/today overnight windows into the next day.
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const start = minutes(question.start);
  const end = minutes(question.end);
  return (
    routinesOf(card)?.some((routine) =>
      [-1, 0, 1].some((offset) => {
        const day = (question.day + offset + 7) % 7;
        if (routine.days && !routine.days.includes(day)) return false;
        const from = minutes(routine.start);
        const until = minutes(routine.end);
        return overlaps(
          start,
          end + (end < start ? 1440 : 0),
          from + offset * 1440,
          until + (offset + (until < from ? 1 : 0)) * 1440,
        );
      }),
    ) ?? false
  );
}

/** 은 after a final consonant, 는 after a vowel; both when the last letter is not Hangul. */
function topicParticle(text: string): string {
  const code = (text.codePointAt(text.length - 1) ?? 0) - 0xac00;
  if (code < 0 || code > 11171) return '은(는)';
  return code % 28 === 0 ? '는' : '은';
}

const normalize = (value: string) => value.trim().normalize('NFC').toLowerCase();

/** Only an already classified question reaches this function. Responses using public values return
 * selectors so callers can resolve and validate those values in the protected output path. */
export function evaluateSituationCardRule(
  card: CoarsenedCard<string | null>,
  question: SituationQuestion,
): RuleResult | null {
  switch (question.kind) {
    case 'availability': {
      const text = availability(card, question.window);
      return { rule: 'R1', text, ...(text === needsConfirmation ? { undecided: true } : {}) };
    }
    case 'food': {
      const food = card.public.food ?? card.private.food;
      if (!food) return null;
      const requested = normalize(question.name);
      if (food.avoid.some((item) => normalize(item) === requested)) {
        return { rule: 'R2', text: difficult };
      }
      return food.like.some((item) => normalize(item) === requested)
        ? { rule: 'R2', text: possible }
        : null;
    }
    case 'food_list': {
      const avoid = (card.public.food ?? card.private.food)?.avoid;
      if (!avoid?.length) return null;
      const list = avoid.join(', ');
      return { rule: 'R2_LIST', text: `${list}${topicParticle(list)} 못 먹어요.` };
    }
    case 'routine':
      if (!routinesOf(card)?.length) return null;
      return { rule: 'R3', text: routineConflict(card, question) ? difficult : possible };
    case 'remember':
    case 'public_field': {
      const field = question.kind === 'remember' ? 'remember' : question.field;
      if (field !== 'remember') {
        return card.public[field] ? { rule: 'R6', field } : null;
      }
      return selectRemember(card.public, question.kind === 'remember' ? question.text : null);
    }
    case 'unavailable':
      return { rule: 'R5', text: '지금은 바로 답할 수 없어요.' };
  }
}

function selectRemember(card: PublicCard<string | null>, text: string | null): RuleResult | null {
  const query = text === null ? null : normalize(text);
  if (query === '') return null;
  const indices = (card.remember ?? []).flatMap((item, index) =>
    query === null || normalize(item.text).includes(query) ? [index] : [],
  );
  if (indices.length === 0) return null;
  return { rule: query === null ? 'R6' : 'R4', field: 'remember', indices };
}
