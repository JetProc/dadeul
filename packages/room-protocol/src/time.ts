import { z } from 'zod';

/**
 * ISO 8601 timestamp with an explicit UTC offset, e.g. `2026-12-26T18:00+09:00`
 * or `2026-12-22T00:00:00+09:00`. Seconds are optional; a time zone is required
 * because room members may live in different zones.
 */
export const Timestamp = z.union([
  z.iso.datetime({ offset: true }),
  z.iso.datetime({ offset: true, precision: -1 }),
]);
export type Timestamp = z.infer<typeof Timestamp>;

/** `start` must be before `end`. Shared by every interval-like schema. */
export const startBeforeEnd = (v: { start: string; end: string }): boolean =>
  Date.parse(v.start) < Date.parse(v.end);

export const startBeforeEndError: { message: string; path: PropertyKey[] } = {
  message: 'start must be before end',
  path: ['end'],
};

/** A half-open time range `[start, end)`. */
export const Interval = z
  .object({ start: Timestamp, end: Timestamp })
  .refine(startBeforeEnd, startBeforeEndError);
export type Interval = z.infer<typeof Interval>;
