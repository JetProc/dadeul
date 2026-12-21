import type {
  AvailabilitySlot,
  Budget,
  BusyReason,
  DelegationCard,
  FoodPreferences,
  Origin,
  SituationCardFields,
} from '@dadeul/room-protocol';
import { DEFAULT_DISCLOSURE_LEVELS, type DisclosureLevels } from './policy.js';

/** A busy window with its reason removed. */
export interface BusyWindow {
  start: string;
  end: string;
}

/**
 * The part of a delegation card the proxy may say in the room.
 * Only fields the owner's disclosure levels allow are present.
 */
type Routine = NonNullable<SituationCardFields['routines']>[number];

export interface PublicCard<Expiry extends string | null = string>
  extends Omit<SituationCardFields, 'routines'> {
  routines?: Omit<Routine, 'label'>[];
  room_id: string;
  valid_until: Expiry;
  availability?: AvailabilitySlot[];
  /** Busy windows without titles (time level `availability`). */
  busy?: BusyWindow[];
  /** Busy windows with titles (time level `details`). */
  busy_reasons?: BusyReason[];
  origin?: Origin;
  food?: FoodPreferences;
  budget?: Budget;
}

/**
 * The part of a delegation card used only for server-side computation (candidate times,
 * in-budget checks, food filtering, proxy behaviour). It must never be output to the room.
 */
export interface PrivateCard<Expiry extends string | null = string> extends SituationCardFields {
  room_id: string;
  valid_until: Expiry;
  availability?: AvailabilitySlot[];
  busy_reasons?: BusyReason[];
  origin?: Origin;
  food?: FoodPreferences;
  budget?: Budget;
  standing_rules?: string[];
}

export interface CoarsenedCard<Expiry extends string | null = string> {
  public: PublicCard<Expiry>;
  private: PrivateCard<Expiry>;
}

type CardWithExpiry<Expiry extends string | null> = Omit<DelegationCard, 'valid_until'> & {
  valid_until: Expiry;
};

/**
 * Split a delegation card into a public part and a private part according to the owner's
 * disclosure levels (docs/product-spec.md §3, §6 rule 1).
 *
 * Every field of the input ends up in exactly one part, except busy windows at time level
 * `availability`, where the window goes public and its title stays private. Standing rules
 * are always private: they instruct the proxy and are never said in the room.
 *
 * The input card is not mutated; returned objects do not share arrays with it.
 */
export function coarsenCard<Expiry extends string | null>(
  card: CardWithExpiry<Expiry>,
  levels: DisclosureLevels = DEFAULT_DISCLOSURE_LEVELS,
): CoarsenedCard<Expiry> {
  const pub: PublicCard<Expiry> = { room_id: card.room_id, valid_until: card.valid_until };
  const priv: PrivateCard<Expiry> = { room_id: card.room_id, valid_until: card.valid_until };

  if (card.availability) {
    const slots = card.availability.map((s) => ({ ...s }));
    if (levels.time === 'none') priv.availability = slots;
    else pub.availability = slots;
  }

  if (card.busy_reasons) {
    const reasons = card.busy_reasons.map((b) => ({ ...b }));
    if (levels.time === 'details') {
      pub.busy_reasons = reasons;
    } else {
      priv.busy_reasons = reasons;
      if (levels.time === 'availability') {
        pub.busy = card.busy_reasons.map(({ start, end }) => ({ start, end }));
      }
    }
  }

  if (card.origin) {
    if (levels.location === 'station') pub.origin = { ...card.origin };
    else priv.origin = { ...card.origin };
  }

  if (card.food) {
    const food = { avoid: [...card.food.avoid], like: [...card.food.like] };
    if (levels.food === 'preferences') pub.food = food;
    else priv.food = food;
  }

  if (card.budget) {
    if (levels.budget === 'amount') pub.budget = { ...card.budget };
    else priv.budget = { ...card.budget };
  }

  if (card.tastes) {
    const target = levels.tastes === 'preferences' ? pub : priv;
    target.tastes = { like: [...card.tastes.like], dislike: [...card.tastes.dislike] };
  }
  if (card.routines) {
    priv.routines = card.routines.map((routine) => ({ ...routine, ...routineSummary(routine) }));
    if (levels.routines === 'summary') pub.routines = card.routines.map(routineSummary);
  }
  if (card.remember) {
    const target = levels.remember === 'shared' ? pub : priv;
    target.remember = card.remember.map((item) => ({ ...item }));
  }

  if (card.standing_rules) priv.standing_rules = [...card.standing_rules];

  return { public: pub, private: priv };
}

function routineSummary({ days, start, end }: Routine): Omit<Routine, 'label'> {
  return { start, end, ...(days ? { days: [...days] } : {}) };
}

/** True once the card's `valid_until` has passed. Expired cards must be discarded. */
export function isCardExpired(card: Pick<DelegationCard, 'valid_until'>, now: Date): boolean {
  return Date.parse(card.valid_until) <= now.getTime();
}

/**
 * Put a stored card back together from its two parts, so it can be split again under new
 * disclosure levels (spec 014 E3). Busy windows without titles are derived data and are dropped:
 * their titled source is always in one of the parts. Server-internal only; the result holds
 * private values and must never be output.
 */
export function restoreCard<Expiry extends string | null>(
  pub: PublicCard<Expiry>,
  priv: PrivateCard<Expiry>,
): CardWithExpiry<Expiry> {
  const card: CardWithExpiry<Expiry> = { room_id: pub.room_id, valid_until: pub.valid_until };
  const availability = pub.availability ?? priv.availability;
  if (availability) card.availability = availability.map((s) => ({ ...s }));
  const reasons = pub.busy_reasons ?? priv.busy_reasons;
  if (reasons) card.busy_reasons = reasons.map((b) => ({ ...b }));
  const origin = pub.origin ?? priv.origin;
  if (origin) card.origin = { ...origin };
  const food = pub.food ?? priv.food;
  if (food) card.food = { avoid: [...food.avoid], like: [...food.like] };
  const budget = pub.budget ?? priv.budget;
  if (budget) card.budget = { ...budget };
  const tastes = pub.tastes ?? priv.tastes;
  if (tastes) card.tastes = { like: [...tastes.like], dislike: [...tastes.dislike] };
  if (priv.routines) {
    card.routines = priv.routines.map((routine) => ({ ...routine, ...routineSummary(routine) }));
  }
  const remember = pub.remember ?? priv.remember;
  if (remember) card.remember = remember.map((item) => ({ ...item }));
  if (priv.standing_rules) card.standing_rules = [...priv.standing_rules];
  return card;
}

/** Field names present in each part, for responses that must not carry values (spec 014 FR-008). */
export function cardFieldNames(parts: CoarsenedCard): { public: string[]; private: string[] } {
  const names = (part: object) =>
    Object.keys(part).filter((k) => k !== 'room_id' && k !== 'valid_until');
  return { public: names(parts.public), private: names(parts.private) };
}
