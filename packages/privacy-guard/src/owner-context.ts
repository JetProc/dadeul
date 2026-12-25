import type { PublicCard } from './coarsen.js';
import { checkOneTimeText } from './one-time-share.js';
import type { DisclosureLevels } from './policy.js';

/** Card items in the order they fill a response, except that food is filled in two steps. */
export const OWNER_CONTEXT_CARD_ITEMS = [
  'food',
  'time',
  'location',
  'budget',
  'tastes',
  'routines',
  'remember',
] as const;
export type OwnerContextCardItem = (typeof OWNER_CONTEXT_CARD_ITEMS)[number];

/** Items that are open by default, so their owner has to choose or confirm them (041 FR-022). */
export const CONFIRMABLE_ITEMS = ['time', 'location'] as const;
export type ConfirmableItem = (typeof CONFIRMABLE_ITEMS)[number];

/** Limits of one response (spec 041 FR-017). */
export const OWNER_CONTEXT_MAX_CHARS = 12_000;
export const OWNER_CONTEXT_MAX_WINDOWS = 50;
export const OWNER_CONTEXT_MAX_MEMORIES = 30;
const WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

type Card = PublicCard<string | null>;
type Strings = { avoid: string[]; like: string[] };

export interface OwnerContextCard {
  food?: Strings;
  time?: {
    available: { start: string; end: string; status: 'free' | 'tentative' }[];
    busy: { start: string; end: string; title?: string }[];
  };
  location?: { station: string };
  budget?: { per_person_max: number };
  tastes?: { like: string[]; dislike: string[] };
  routines?: { days?: number[]; start: string; end: string }[];
  remember?: { text: string; due?: string }[];
}

export interface OwnerContextMemory {
  id: string;
  topic: string;
  text: string;
}

export interface OwnerContextInput {
  levels: DisclosureLevels;
  /** Items the owner chose or confirmed, by name. Unknown names are ignored. */
  confirmed: readonly string[];
  /** Public parts only, `delegated` only while it is valid. There is no place for a private part. */
  cards: { manual: Card | null; delegated: Card | null };
  /** Memories already open to this room, most recently edited first. */
  memories: readonly OwnerContextMemory[];
  now: Date;
}

export interface OwnerContext {
  /** What the owner's AI receives. */
  context: {
    card: OwnerContextCard;
    memories: { topic: string; text: string }[];
    truncated: boolean;
  };
  /** Names, levels and ids of what is in `context`, for the owner's activity log. */
  used: { items: { item: OwnerContextCardItem; level: string }[]; memoryIds: string[] };
  /** Open values the local check left out. For the owner's screen only. */
  excluded: { item: OwnerContextCardItem | 'memory'; count: number }[];
  /** Items waiting for the owner's confirmation. For the owner's screen only. */
  unconfirmed: { item: ConfirmableItem; level: string }[];
}

/** Items open only by default: neither chosen nor confirmed. Every other level was chosen. */
export function unconfirmedItems(
  levels: DisclosureLevels,
  confirmed: readonly string[],
): OwnerContext['unconfirmed'] {
  return [
    ...(levels.time === 'availability' && !confirmed.includes('time')
      ? [{ item: 'time' as const, level: levels.time }]
      : []),
    ...(levels.location === 'station' && !confirmed.includes('location')
      ? [{ item: 'location' as const, level: levels.location }]
      : []),
  ];
}

/**
 * What an owner's own AI may read about its owner in one room (spec 041 US7). The tool and the
 * owner's screen both use this result. Unconfirmed items become `none` first, so nothing after
 * that can tell them from private or missing ones.
 */
export function ownerContext(input: OwnerContextInput): OwnerContext {
  const unconfirmed = unconfirmedItems(input.levels, input.confirmed);
  const levels = { ...input.levels };
  for (const { item } of unconfirmed) levels[item] = 'none';

  const excluded = new Map<OwnerContextCardItem | 'memory', number>();
  const safe = (item: OwnerContextCardItem | 'memory', text: string): boolean => {
    if (checkOneTimeText(text) !== null) return true;
    excluded.set(item, (excluded.get(item) ?? 0) + 1);
    return false;
  };
  const pick = <T>(read: (card: Card) => T | undefined): T | undefined =>
    (input.cards.manual ? read(input.cards.manual) : undefined) ??
    (input.cards.delegated ? read(input.cards.delegated) : undefined);

  const food = levels.food === 'preferences' ? pick(foodOf) : undefined;
  const windows = levels.time === 'none' ? undefined : pick(windowsIn(levels.time, input.now));
  const station =
    levels.location === 'station' ? pick((card) => card.origin?.station || undefined) : undefined;
  const budget = levels.budget === 'amount' ? pick((c) => c.budget?.per_person_max) : undefined;
  const tastes = levels.tastes === 'preferences' ? pick(tastesOf) : undefined;
  const routines = levels.routines === 'summary' ? pick((c) => some(c.routines)) : undefined;
  const remember = levels.remember === 'shared' ? pick((c) => some(c.remember)) : undefined;

  const avoid = (food?.avoid ?? []).filter((text) => safe('food', text));
  const like = (food?.like ?? []).filter((text) => safe('food', text));
  const times = (windows ?? []).map((window) =>
    window.title !== undefined && !safe('time', window.title)
      ? { ...window, title: undefined }
      : window,
  );
  const stations = station !== undefined && safe('location', station) ? [station] : [];
  const tasteLike = (tastes?.like ?? []).filter((text) => safe('tastes', text));
  const tasteDislike = (tastes?.dislike ?? []).filter((text) => safe('tastes', text));
  const reminders = (remember ?? []).filter(({ text }) => safe('remember', text));
  const memories = input.memories.filter(({ text }) => safe('memory', text));

  let left = OWNER_CONTEXT_MAX_CHARS;
  let full = false;
  /** Take whole values in order until one does not fit; nothing after it is taken either. */
  const take = <T>(values: readonly T[], size: (value: T) => number): T[] => {
    const taken: T[] = [];
    for (const value of values) {
      if (full || size(value) > left) {
        full = true;
        break;
      }
      left -= size(value);
      taken.push(value);
    }
    return taken;
  };
  const length = (...texts: (string | number | undefined)[]) =>
    texts.reduce<number>((sum, text) => sum + (text === undefined ? 0 : `${text}`.length), 0);

  const card: OwnerContextCard = {};
  const takenFood = {
    avoid: take(avoid, (text) => length(text)),
    like: take(like, (text) => length(text)),
  };
  if (takenFood.avoid.length || takenFood.like.length) card.food = takenFood;
  const takenTimes = take(times.slice(0, OWNER_CONTEXT_MAX_WINDOWS), (w) =>
    length(w.start, w.end, w.status, w.title),
  );
  if (takenTimes.length) {
    card.time = {
      available: takenTimes.flatMap(({ start, end, status }) =>
        status ? [{ start, end, status }] : [],
      ),
      busy: takenTimes.flatMap(({ start, end, status, title }) =>
        status ? [] : [{ start, end, ...(title !== undefined ? { title } : {}) }],
      ),
    };
  }
  for (const value of take(stations, (text) => length(text))) card.location = { station: value };
  for (const value of take(budget === undefined ? [] : [budget], (amount) => length(amount)))
    card.budget = { per_person_max: value };
  const takenTastes = {
    like: take(tasteLike, (text) => length(text)),
    dislike: take(tasteDislike, (text) => length(text)),
  };
  if (takenTastes.like.length || takenTastes.dislike.length) card.tastes = takenTastes;
  const takenRoutines = take(routines ?? [], (r) => length(...(r.days ?? []), r.start, r.end));
  if (takenRoutines.length)
    card.routines = takenRoutines.map(({ days, start, end }) => ({
      ...(days ? { days: [...days] } : {}),
      start,
      end,
    }));
  const takenRemember = take(reminders, ({ text, due }) => length(text, due));
  if (takenRemember.length)
    card.remember = takenRemember.map(({ text, due }) => ({ text, ...(due ? { due } : {}) }));
  const takenMemories = take(memories.slice(0, OWNER_CONTEXT_MAX_MEMORIES), ({ topic, text }) =>
    length(topic, text),
  );

  return {
    context: {
      card,
      memories: takenMemories.map(({ topic, text }) => ({ topic, text })),
      truncated:
        full ||
        times.length > OWNER_CONTEXT_MAX_WINDOWS ||
        memories.length > OWNER_CONTEXT_MAX_MEMORIES,
    },
    used: {
      items: OWNER_CONTEXT_CARD_ITEMS.flatMap((item) =>
        card[item] === undefined ? [] : [{ item, level: String(levels[item]) }],
      ),
      memoryIds: takenMemories.map(({ id }) => id),
    },
    excluded: [...excluded].map(([item, count]) => ({ item, count })),
    unconfirmed,
  };
}

function some<T>(values: readonly T[] | undefined): readonly T[] | undefined {
  return values?.length ? values : undefined;
}

function foodOf({ food }: Card): Strings | undefined {
  return food && (food.avoid.length || food.like.length) ? food : undefined;
}

function tastesOf({ tastes }: Card) {
  return tastes && (tastes.like.length || tastes.dislike.length) ? tastes : undefined;
}

interface Window {
  start: string;
  end: string;
  status?: 'free' | 'tentative';
  title?: string | undefined;
}

/** Free and busy windows that overlap the next 14 days, earliest first. */
function windowsIn(level: string, now: Date) {
  const from = now.getTime();
  return (card: Card): Window[] | undefined => {
    const all: Window[] = [
      ...(card.availability ?? []).map(({ start, end, status }) => ({ start, end, status })),
      ...(card.busy ?? []).map(({ start, end }) => ({ start, end })),
      ...(level === 'details'
        ? (card.busy_reasons ?? []).map(({ start, end, title }) => ({ start, end, title }))
        : []),
    ];
    const near = all.filter(
      ({ start, end }) => Date.parse(end) > from && Date.parse(start) < from + WINDOW_MS,
    );
    near.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    return near.length ? near : undefined;
  };
}
