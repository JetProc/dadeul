import type {
  AvailabilitySlot,
  Budget,
  BusyReason,
  DelegationCard,
  FoodPreferences,
  Origin,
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
export interface PublicCard {
  room_id: string;
  valid_until: string;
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
export interface PrivateCard {
  room_id: string;
  valid_until: string;
  availability?: AvailabilitySlot[];
  busy_reasons?: BusyReason[];
  origin?: Origin;
  food?: FoodPreferences;
  budget?: Budget;
  standing_rules?: string[];
}

export interface CoarsenedCard {
  public: PublicCard;
  private: PrivateCard;
}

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
export function coarsenCard(
  card: DelegationCard,
  levels: DisclosureLevels = DEFAULT_DISCLOSURE_LEVELS,
): CoarsenedCard {
  const pub: PublicCard = { room_id: card.room_id, valid_until: card.valid_until };
  const priv: PrivateCard = { room_id: card.room_id, valid_until: card.valid_until };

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

  if (card.standing_rules) priv.standing_rules = [...card.standing_rules];

  return { public: pub, private: priv };
}

/** True once the card's `valid_until` has passed. Expired cards must be discarded. */
export function isCardExpired(card: Pick<DelegationCard, 'valid_until'>, now: Date): boolean {
  return Date.parse(card.valid_until) <= now.getTime();
}
