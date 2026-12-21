/**
 * Policy types for the privacy guard. See docs/product-spec.md §6.
 *
 * Every level is ordered from "shares the least" to "shares the most".
 */

/** Time: `none` hides everything, `availability` shares free/busy only, `details` also shares busy titles. */
export const TimeDisclosure = ['none', 'availability', 'details'] as const;
export type TimeDisclosure = (typeof TimeDisclosure)[number];

/** Location: `none` hides the origin, `station` shares the departure station name. */
export const LocationDisclosure = ['none', 'station'] as const;
export type LocationDisclosure = (typeof LocationDisclosure)[number];

/**
 * Budget: `none` keeps the amount private (the server still uses it for in-range / out-of-range
 * checks), `amount` lets the proxy say the exact number.
 */
export const BudgetDisclosure = ['none', 'amount'] as const;
export type BudgetDisclosure = (typeof BudgetDisclosure)[number];

/** Food: `none` keeps preferences private (server-side filtering only), `preferences` shares them. */
export const FoodDisclosure = ['none', 'preferences'] as const;
export type FoodDisclosure = (typeof FoodDisclosure)[number];

export const TastesDisclosure = ['none', 'preferences'] as const;
export const RoutinesDisclosure = ['none', 'summary'] as const;
export const RememberDisclosure = ['none', 'shared'] as const;

export const MemorySharedFields = ['favorites', 'dates', 'errands', 'contact', 'health'] as const;
export type MemorySharedField = (typeof MemorySharedFields)[number];
type MemoryDisclosureLevels = Partial<Record<MemorySharedField, 'none' | 'shared'>>;

/** Per-item disclosure levels an owner sets for one room (rule 1). */
export interface DisclosureLevels extends MemoryDisclosureLevels {
  time: TimeDisclosure;
  location: LocationDisclosure;
  budget: BudgetDisclosure;
  food: FoodDisclosure;
  tastes?: (typeof TastesDisclosure)[number];
  routines?: (typeof RoutinesDisclosure)[number];
  remember?: (typeof RememberDisclosure)[number];
}

/**
 * Defaults from the spec: time = availability only, location = station name, budget = not shared.
 * The spec does not set a food default; we start private (server-side filtering only), since food
 * restrictions can reveal health or religion.
 */
export const DEFAULT_DISCLOSURE_LEVELS: Readonly<DisclosureLevels> = Object.freeze({
  time: 'availability',
  location: 'station',
  budget: 'none',
  food: 'none',
  tastes: 'none',
  routines: 'none',
  remember: 'none',
  favorites: 'none',
  dates: 'none',
  errands: 'none',
  contact: 'none',
  health: 'none',
});

/**
 * How much of the room an owner's agent may read (rule 2).
 * - `mentions`: only messages that mention the agent or its owner.
 * - `schedule_signals` (default): scheduling-related signals only.
 * - `full_room`: the whole room. Requires owner consent, notifies every member, and the room
 *   owner can forbid it.
 */
export const VisibilityScope = ['mentions', 'schedule_signals', 'full_room'] as const;
export type VisibilityScope = (typeof VisibilityScope)[number];

export const DEFAULT_VISIBILITY_SCOPE: VisibilityScope = 'schedule_signals';
