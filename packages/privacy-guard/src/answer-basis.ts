import type { CoarsenedCard } from './coarsen.js';
import { DISCLOSURE_ITEMS, type DisclosureItem, disclosureItems } from './disclosure-preview.js';
import type { DisclosureLevels } from './policy.js';

/** Fixed names of things an answer left out. Names only: there is no place for a value. */
export const WITHHELD_NAMES = [
  'time',
  'busy_titles',
  'exact_times',
  'location',
  'budget',
  'food',
  'food_list',
  'food_like',
  'tastes',
  'routines',
  'routine_labels',
  'routine_times',
  'remember',
] as const;
export type WithheldName = (typeof WITHHELD_NAMES)[number];

/**
 * What the server used for one answer it made itself (spec 051 FR-005). Built from the rule that
 * ran or from the card part a model was given, never from answer text or an agent's claim.
 */
export interface AnswerBasis {
  made_by: 'rule' | 'model';
  used: { item: DisclosureItem; level: string }[];
  withheld: WithheldName[];
}

type Card = CoarsenedCard<string | null>;

const used = (items: DisclosureItem[], levels: DisclosureLevels) =>
  items.map((item) => ({ item, level: levels[item] ?? 'none' }));

/** A model got the whole public part, so every field in it counts as used. */
export function modelAnswerBasis(card: Card, levels: DisclosureLevels): AnswerBasis | null {
  const { public: pub, private: priv } = card;
  const given: Record<DisclosureItem, boolean> = {
    time: Boolean(pub.availability?.length || pub.busy?.length || pub.busy_reasons?.length),
    location: Boolean(pub.origin),
    budget: Boolean(pub.budget),
    food: Boolean(pub.food?.avoid.length || pub.food?.like.length),
    tastes: Boolean(pub.tastes?.like.length || pub.tastes?.dislike.length),
    routines: Boolean(pub.routines?.length),
    remember: Boolean(pub.remember?.length),
  };
  const items = disclosureItems.filter((item) => given[item]);
  if (items.length === 0) return null;
  const held: Record<WithheldName, boolean> = {
    time: !given.time && Boolean(priv.availability?.length || priv.busy_reasons?.length),
    busy_titles: given.time && Boolean(priv.busy_reasons?.length),
    exact_times: false,
    location: Boolean(priv.origin),
    budget: Boolean(priv.budget),
    food: Boolean(priv.food?.avoid.length || priv.food?.like.length),
    food_list: false,
    food_like: false,
    tastes: Boolean(priv.tastes?.like.length || priv.tastes?.dislike.length),
    // The private part always keeps the original routines, also when a summary is public.
    routines: !given.routines && Boolean(priv.routines?.length),
    routine_labels: given.routines && Boolean(priv.routines?.some(({ label }) => label)),
    routine_times: false,
    remember: Boolean(priv.remember?.length),
  };
  return {
    made_by: 'model',
    used: used(items, levels),
    withheld: WITHHELD_NAMES.filter((name) => held[name]),
  };
}

/** What rules R1–R3 (spec 041) used, and the parts of that item their sentence leaves out. */
export function ruleAnswerBasis(
  rule: string,
  card: Card,
  levels: DisclosureLevels,
): AnswerBasis | null {
  const { public: pub, private: priv } = card;
  const basis = (item: DisclosureItem, withheld: WithheldName[]): AnswerBasis => ({
    made_by: 'rule',
    used: used([item], levels),
    withheld,
  });
  switch (rule) {
    case 'R1': {
      const titled = Boolean(pub.busy_reasons?.length || priv.busy_reasons?.length);
      if (!titled && !pub.busy?.length && !pub.availability?.length && !priv.availability?.length)
        return null;
      return basis('time', titled ? ['busy_titles', 'exact_times'] : ['exact_times']);
    }
    case 'R2':
      return basis('food', ['food_list']);
    case 'R2_LIST': {
      const food = pub.food ?? priv.food;
      return basis('food', food?.like.length ? ['food_like'] : []);
    }
    case 'R3':
      return basis(
        'routines',
        priv.routines?.some(({ label }) => label)
          ? ['routine_labels', 'routine_times']
          : ['routine_times'],
      );
    default:
      return null;
  }
}

/** Read a stored basis. Anything unexpected means "unknown", so nothing is shown (FR-007). */
export function parseAnswerBasis(input: unknown): AnswerBasis | null {
  if (typeof input !== 'object' || input === null) return null;
  const { made_by, used: items, withheld } = input as Record<string, unknown>;
  if (made_by !== 'rule' && made_by !== 'model') return null;
  if (!Array.isArray(items) || items.length === 0 || !Array.isArray(withheld)) return null;
  const parsed: AnswerBasis['used'] = [];
  for (const entry of items as unknown[]) {
    const { item, level } = (entry ?? {}) as { item?: unknown; level?: unknown };
    if (typeof item !== 'string' || !Object.hasOwn(DISCLOSURE_ITEMS, item)) return null;
    const known = item as DisclosureItem;
    if (!(DISCLOSURE_ITEMS[known] as readonly unknown[]).includes(level)) return null;
    parsed.push({ item: known, level: level as string });
  }
  if (!withheld.every((name) => (WITHHELD_NAMES as readonly unknown[]).includes(name))) return null;
  return { made_by, used: parsed, withheld: withheld as WithheldName[] };
}
