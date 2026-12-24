import { withKoreanParticle } from '@dadeul/room-protocol';
import { type CoarsenedCard, coarsenCard, type PublicCard, restoreCard } from './coarsen.js';
import {
  BudgetDisclosure,
  type DisclosureLevels,
  FoodDisclosure,
  LocationDisclosure,
  RememberDisclosure,
  RoutinesDisclosure,
  TastesDisclosure,
  TimeDisclosure,
} from './policy.js';
import { reprojectDelegatedCard, reprojectManualCard } from './reproject.js';

/** The items an owner sets on the room privacy screen, each with its levels in order. */
export const DISCLOSURE_ITEMS = {
  time: TimeDisclosure,
  location: LocationDisclosure,
  budget: BudgetDisclosure,
  food: FoodDisclosure,
  tastes: TastesDisclosure,
  routines: RoutinesDisclosure,
  remember: RememberDisclosure,
} as const;
export type DisclosureItem = keyof typeof DISCLOSURE_ITEMS;
export const disclosureItems = Object.keys(DISCLOSURE_ITEMS) as DisclosureItem[];

/** What the room would see at one level (spec 051 FR-001–FR-003). For the owner only. */
export interface PreviewCell {
  /** Null when nothing is visible. */
  text: string | null;
  /** `example` means the owner has no saved value and the text is made up. */
  source: 'saved' | 'example';
  /** What the owner has to do before the wider level fully applies. */
  pending: 'card_save' | 'agent_update' | null;
}
export type DisclosurePreview = Record<DisclosureItem, Record<string, PreviewCell>>;

type Card = CoarsenedCard<string | null>;

const HIDDEN: DisclosureLevels = {
  time: 'none',
  location: 'none',
  budget: 'none',
  food: 'none',
  tastes: 'none',
  routines: 'none',
  remember: 'none',
};
const SHOWN = 2;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'long',
  day: 'numeric',
  weekday: 'long',
});
const timeFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function limited(values: readonly string[]): string {
  const rest = values.length - SHOWN;
  return values.slice(0, SHOWN).join(', ') + (rest > 0 ? ` 외 ${rest}개` : '');
}

function span(start: string, end: string): string {
  const from = new Date(start);
  const until = new Date(end);
  const endDate = dateFormat.format(until);
  return `${dateFormat.format(from)} ${timeFormat.format(from)}~${
    endDate === dateFormat.format(from) ? '' : `${endDate} `
  }${timeFormat.format(until)}`;
}

function describeTime(pub: PublicCard<string | null>, now: Date): string | null {
  const windows = [
    ...(pub.busy_reasons ?? pub.busy ?? []).map((busy) => ({
      ...busy,
      note: 'title' in busy ? busy.title : '어려워요',
    })),
    ...(pub.availability ?? []).map((slot) => ({
      ...slot,
      note: slot.status === 'free' ? '가능해요' : '아직 확실하지 않아요',
    })),
  ].sort((a, b) => {
    const past = (window: { end: string }) => Number(Date.parse(window.end) <= now.getTime());
    return past(a) - past(b) || Date.parse(a.start) - Date.parse(b.start);
  });
  return limited(windows.map(({ start, end, note }) => `${span(start, end)} ${note}`)) || null;
}

function describeLikes(avoid: readonly string[], like: readonly string[]): string | null {
  return (
    [
      avoid.length ? `${withKoreanParticle(limited(avoid), '은/는')} 피해요` : '',
      like.length ? `${withKoreanParticle(limited(like), '을/를')} 좋아해요` : '',
    ]
      .filter(Boolean)
      .join(', ') || null
  );
}

/** One item of a card's public part as a sentence. Never give this function a private part. */
export function describePublicItem(
  pub: PublicCard<string | null>,
  item: DisclosureItem,
  now: Date,
): string | null {
  switch (item) {
    case 'time':
      return describeTime(pub, now);
    case 'location':
      return pub.origin ? `${pub.origin.station}에서 출발해요` : null;
    case 'budget':
      return pub.budget
        ? `한 사람에 ${pub.budget.per_person_max.toLocaleString('ko-KR')}원까지 괜찮아요`
        : null;
    case 'food':
      return pub.food ? describeLikes(pub.food.avoid, pub.food.like) : null;
    case 'tastes':
      return pub.tastes ? describeLikes(pub.tastes.dislike, pub.tastes.like) : null;
    case 'routines': {
      const routines = (pub.routines ?? []).map(({ days, start, end }) => {
        const names = [...new Set(days ?? [])].sort().map((day) => WEEKDAYS[day]);
        const when = names.length && names.length < 7 ? `${names.join(', ')}요일` : '매일';
        return `${when} ${start}~${end}`;
      });
      return routines.length ? `${limited(routines)}에는 평소 하는 일이 있어요` : null;
    }
    case 'remember':
      return (
        limited(
          (pub.remember ?? []).map(({ text, due }) =>
            due ? `${text} (${dateFormat.format(new Date(due))}까지)` : text,
          ),
        ) || null
      );
  }
}

/** Made-up values, clearly marked as an example by the caller. */
function exampleCard(now: Date) {
  const day = new Date(now.getTime() + 2 * DAY_MS + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return {
    room_id: 'example',
    valid_until: null,
    busy_reasons: [{ start: `${day}T19:00+09:00`, end: `${day}T21:00+09:00`, title: '치과 예약' }],
    origin: { station: '합정역' },
    budget: { per_person_max: 30_000 },
    food: { avoid: ['매운 음식'], like: [] },
    tastes: { like: ['산책'], dislike: [] },
    routines: [{ days: [2], start: '19:00', end: '21:00', label: '운동' }],
    remember: [{ text: '우유 사기' }],
  };
}

/**
 * Every item at every level, from the same split the server applies when settings are saved.
 * The agent card comes first because proxies answer from it while it is valid.
 */
export function previewDisclosure(
  cards: { delegated?: Card | null; manual?: Card | null },
  now: Date,
): DisclosurePreview {
  const saved = [
    { card: cards.delegated, reproject: reprojectDelegatedCard, pending: 'agent_update' as const },
    { card: cards.manual, reproject: reprojectManualCard, pending: 'card_save' as const },
  ].flatMap(({ card, ...rest }) =>
    card ? [{ ...rest, card, full: restoreCard(card.public, card.private) }] : [],
  );
  const example = exampleCard(now);
  const cell = (item: DisclosureItem, level: string): PreviewCell => {
    const levels: DisclosureLevels = { ...HIDDEN, [item]: level };
    const widest: DisclosureLevels = { ...HIDDEN, [item]: DISCLOSURE_ITEMS[item].at(-1) };
    const source = saved.find(
      ({ full }) => describePublicItem(coarsenCard(full, widest).public, item, now) !== null,
    );
    if (!source) {
      const text = describePublicItem(coarsenCard(example, levels).public, item, now);
      return { text, source: 'example', pending: null };
    }
    const text = describePublicItem(source.reproject(source.card, levels).public, item, now);
    const complete = describePublicItem(coarsenCard(source.full, levels).public, item, now);
    return { text, source: 'saved', pending: text === complete ? null : source.pending };
  };
  return Object.fromEntries(
    disclosureItems.map((item) => [
      item,
      Object.fromEntries(DISCLOSURE_ITEMS[item].map((level) => [level, cell(item, level)])),
    ]),
  ) as DisclosurePreview;
}
