import { z } from 'zod';
import { startBeforeEnd, startBeforeEndError, Timestamp } from './time.js';

/**
 * Availability status the owner's agent reports for a time window.
 * - `free`: the owner can make it.
 * - `tentative`: possible, but the agent is not sure (ask before confirming).
 */
export const AvailabilityStatus = z.enum(['free', 'tentative']);
export type AvailabilityStatus = z.infer<typeof AvailabilityStatus>;

export const AvailabilitySlot = z
  .object({ start: Timestamp, end: Timestamp, status: AvailabilityStatus })
  .refine(startBeforeEnd, startBeforeEndError);
export type AvailabilitySlot = z.infer<typeof AvailabilitySlot>;

/** A busy window and the reason the owner is busy (e.g. a calendar event title). */
export const BusyReason = z
  .object({ start: Timestamp, end: Timestamp, title: z.string().min(1).max(200) })
  .refine(startBeforeEnd, startBeforeEndError);
export type BusyReason = z.infer<typeof BusyReason>;

export const FoodPreferences = z.object({
  avoid: z.array(z.string().min(1).max(100)).max(50).default([]),
  like: z.array(z.string().min(1).max(100)).max(50).default([]),
});
export type FoodPreferences = z.infer<typeof FoodPreferences>;

export const Origin = z.object({
  /** Nearest station the owner departs from, e.g. "강남역". */
  station: z.string().min(1).max(100),
});
export type Origin = z.infer<typeof Origin>;

export const Budget = z.object({
  /** Maximum spend per person, in KRW. */
  per_person_max: z.number().int().nonnegative(),
});
export type Budget = z.infer<typeof Budget>;

const TasteEntries = z.array(z.string().trim().min(1).max(100)).max(20);
const LocalTime = z.iso.time({ precision: -1 });

export const SituationCardFields = z.object({
  tastes: z.object({ like: TasteEntries, dislike: TasteEntries }).optional(),
  routines: z
    .array(
      z.object({
        days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
        start: LocalTime,
        end: LocalTime,
        label: z.string().trim().min(1).max(100).optional(),
      }),
    )
    .max(20)
    .optional(),
  remember: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(200),
        due: Timestamp.optional(),
      }),
    )
    .max(30)
    .optional(),
});
export type SituationCardFields = z.infer<typeof SituationCardFields>;

/**
 * Delegation card: what an owner's real agent (Dots, Duet, ...) tells the room
 * server about its owner for one room. See docs/product-spec.md §3.
 *
 * The server never stores this as-is. It coarsens it by the owner's disclosure
 * levels into a public part (what the proxy may say) and a private part (used
 * only for server-side computation, never output). See `@dadeul/privacy-guard`.
 */
export const DelegationCard = SituationCardFields.extend({
  room_id: z.string().min(1),
  /** The card is discarded after this time so the proxy never answers from stale data. */
  valid_until: Timestamp,
  availability: z.array(AvailabilitySlot).max(200).optional(),
  busy_reasons: z.array(BusyReason).max(200).optional(),
  food: FoodPreferences.optional(),
  origin: Origin.optional(),
  budget: Budget.optional(),
  /** Instructions from the owner to their proxy, e.g. "ask me before confirming". */
  standing_rules: z.array(z.string().min(1).max(500)).max(20).optional(),
});
export const ManualSituationCard = DelegationCard.pick({
  availability: true,
  busy_reasons: true,
  food: true,
  tastes: true,
  routines: true,
  remember: true,
})
  .strict()
  .refine((card) =>
    Boolean(
      card.availability?.length ||
        card.busy_reasons?.length ||
        card.food?.avoid.length ||
        card.food?.like.length ||
        card.tastes?.like.length ||
        card.tastes?.dislike.length ||
        card.routines?.length ||
        card.remember?.length,
    ),
  );
export type ManualSituationCard = z.infer<typeof ManualSituationCard>;

export type DelegationCard = z.infer<typeof DelegationCard>;
/** Input type (before defaults are applied), useful for agents building a card. */
export type DelegationCardInput = z.input<typeof DelegationCard>;
