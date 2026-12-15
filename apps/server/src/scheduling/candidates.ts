import type { PublicCard } from '@dadeul/privacy-guard';
import {
  addDays,
  daysBetween,
  formatInZone,
  isValidTimeZone,
  localToEpoch,
  parseLocalDate,
} from './time-zone.js';

/**
 * Candidate meeting times from members' public card time fields.
 * Pure: no I/O, clock, logging or randomness. See specs/016-candidate-times.
 */

interface TimeRange {
  readonly start: string;
  readonly end: string;
}

/**
 * The time fields of a card's public part. Whole cards (public, private or raw delegation
 * cards) are rejected at compile time by the `never` fields, so callers must pick time fields
 * explicitly (FR-005). Busy titles are accepted but never read.
 */
export interface CandidateCard {
  readonly valid_until: string;
  readonly availability?: ReadonlyArray<TimeRange & { readonly status: 'free' | 'tentative' }>;
  readonly busy?: ReadonlyArray<TimeRange>;
  readonly busy_reasons?: ReadonlyArray<TimeRange>;
  readonly origin?: never;
  readonly food?: never;
  readonly budget?: never;
  readonly standing_rules?: never;
}

export interface CandidateMember {
  readonly member_id: string;
  /** Null when the member has no card. */
  readonly card: CandidateCard | null;
}

export interface CandidateRequest {
  /** `YYYY-MM-DD` in `time_zone`, inclusive. */
  readonly date_from: string;
  /** `YYYY-MM-DD` in `time_zone`, inclusive. */
  readonly date_to: string;
  /** Multiple of 30, from 30 to 1440. */
  readonly duration_minutes: number;
  /** `HH:mm` wall-clock window; `end` earlier than `start` crosses midnight. */
  readonly window?: { readonly start: string; readonly end: string };
  /** IANA time zone, e.g. `Asia/Seoul`. */
  readonly time_zone: string;
}

export interface Candidate {
  /** ISO 8601 with the request time zone's offset. */
  start: string;
  end: string;
  free: string[];
  tentative: string[];
  unavailable: string[];
  unknown: string[];
}

export interface CandidateOptions {
  now: Date;
  /** How many candidates to return, 1–3. Defaults to 3. */
  limit?: 1 | 2 | 3;
}

export const CandidateErrorCode = [
  'invalid_duration',
  'invalid_range',
  'range_too_long',
  'invalid_time_zone',
  'invalid_window',
  'duplicate_member',
] as const;
export type CandidateErrorCode = (typeof CandidateErrorCode)[number];

export class CandidateRequestError extends Error {
  constructor(readonly code: CandidateErrorCode) {
    super(code);
    this.name = 'CandidateRequestError';
  }
}

export const MAX_RANGE_DAYS = 31;
export const MAX_CANDIDATES = 3;
const STEP_MINUTES = 30;
const DAY_MINUTES = 1440;
const MINUTE_MS = 60_000;

/**
 * Pick the time fields of a public part. Busy titles are dropped. A private part is rejected
 * at compile time through its `standing_rules` field.
 */
export function toCandidateCard(card: PublicCard & { standing_rules?: never }): CandidateCard {
  const out: {
    valid_until: string;
    availability?: CandidateCard['availability'];
    busy?: TimeRange[];
    busy_reasons?: TimeRange[];
  } = { valid_until: card.valid_until };
  if (card.availability) {
    out.availability = card.availability.map(({ start, end, status }) => ({ start, end, status }));
  }
  if (card.busy) out.busy = card.busy.map(({ start, end }) => ({ start, end }));
  if (card.busy_reasons) {
    out.busy_reasons = card.busy_reasons.map(({ start, end }) => ({ start, end }));
  }
  return out;
}

type Interval = readonly [start: number, end: number];

/** Sort and merge overlapping or touching half-open intervals. */
function merge(ranges: Iterable<TimeRange>): Interval[] {
  const list: [number, number][] = [];
  for (const r of ranges) {
    const s = Date.parse(r.start);
    const e = Date.parse(r.end);
    if (Number.isFinite(s) && Number.isFinite(e) && s < e) list.push([s, e]);
  }
  list.sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [s, e] of list) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

/** True if [s, e) lies inside one merged interval. */
function contains(list: Interval[], s: number, e: number): boolean {
  let lo = 0;
  let hi = list.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((list[mid] as Interval)[0] <= s) {
      idx = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return idx >= 0 && (list[idx] as Interval)[1] >= e;
}

/** True if [s, e) overlaps any merged interval. */
function overlaps(list: Interval[], s: number, e: number): boolean {
  let lo = 0;
  let hi = list.length - 1;
  let idx = list.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((list[mid] as Interval)[1] > s) {
      idx = mid;
      hi = mid - 1;
    } else lo = mid + 1;
  }
  return idx < list.length && (list[idx] as Interval)[0] < e;
}

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parseHhmm(value: string): number | null {
  const match = HHMM_RE.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

interface Slot {
  start: number;
  end: number;
}

function validate(request: CandidateRequest, members: readonly CandidateMember[]): void {
  const d = request.duration_minutes;
  if (!Number.isInteger(d) || d % STEP_MINUTES !== 0 || d < STEP_MINUTES || d > DAY_MINUTES) {
    throw new CandidateRequestError('invalid_duration');
  }
  if (parseLocalDate(request.date_from) === null || parseLocalDate(request.date_to) === null) {
    throw new CandidateRequestError('invalid_range');
  }
  const span = daysBetween(request.date_from, request.date_to);
  if (span < 0) throw new CandidateRequestError('invalid_range');
  if (span + 1 > MAX_RANGE_DAYS) throw new CandidateRequestError('range_too_long');
  if (!isValidTimeZone(request.time_zone)) throw new CandidateRequestError('invalid_time_zone');
  if (request.window) {
    const ws = parseHhmm(request.window.start);
    const we = parseHhmm(request.window.end);
    if (ws === null || we === null || ws === we) throw new CandidateRequestError('invalid_window');
    const length = we > ws ? we - ws : we + DAY_MINUTES - ws;
    if (length < d) throw new CandidateRequestError('invalid_window');
  }
  const seen = new Set<string>();
  for (const m of members) {
    if (seen.has(m.member_id)) throw new CandidateRequestError('duplicate_member');
    seen.add(m.member_id);
  }
}

/**
 * Every slot the request allows, in start order: starts on the request zone's :00 or :30, start
 * date within the range, fully inside the window if any, not before `now`.
 * Exported for tests; the request must already be valid.
 */
export function enumerateSlots(request: CandidateRequest, now: Date): Slot[] {
  const tz = request.time_zone;
  const duration = request.duration_minutes;
  const durationMs = duration * MINUTE_MS;
  const nowMs = now.getTime();
  const span = daysBetween(request.date_from, request.date_to);
  const starts = new Set<number>();

  const push = (anchorDate: string, minute: number) => {
    const date = addDays(anchorDate, Math.floor(minute / DAY_MINUTES));
    const offsetFromFrom = daysBetween(request.date_from, date);
    if (offsetFromFrom < 0 || offsetFromFrom > span) return;
    const start = localToEpoch(date, minute % DAY_MINUTES, tz);
    if (start === null || start < nowMs) return;
    starts.add(start);
  };

  if (request.window) {
    const ws = parseHhmm(request.window.start) as number;
    const we = parseHhmm(request.window.end) as number;
    const windowEnd = we > ws ? we : we + DAY_MINUTES;
    const first = Math.ceil(ws / STEP_MINUTES) * STEP_MINUTES;
    // A window that crosses midnight can start on the day before the range.
    for (let day = -1; day <= span; day++) {
      const anchor = addDays(request.date_from, day);
      for (let m = first; m + duration <= windowEnd; m += STEP_MINUTES) push(anchor, m);
    }
  } else {
    for (let day = 0; day <= span; day++) {
      const anchor = addDays(request.date_from, day);
      for (let m = 0; m < DAY_MINUTES; m += STEP_MINUTES) push(anchor, m);
    }
  }

  return [...starts].sort((a, b) => a - b).map((start) => ({ start, end: start + durationMs }));
}

interface PreparedMember {
  id: string;
  known: boolean;
  free: Interval[];
  freeOrTentative: Interval[];
  busy: Interval[];
}

function prepare(member: CandidateMember, nowMs: number): PreparedMember {
  const card = member.card;
  const valid = card !== null && Date.parse(card.valid_until) > nowMs;
  const hasTime =
    valid &&
    (card.availability !== undefined || card.busy !== undefined || card.busy_reasons !== undefined);
  if (!valid || !hasTime) {
    return { id: member.member_id, known: false, free: [], freeOrTentative: [], busy: [] };
  }
  const availability = card.availability ?? [];
  return {
    id: member.member_id,
    known: true,
    free: merge(availability.filter((a) => a.status === 'free')),
    freeOrTentative: merge(availability),
    busy: merge([...(card.busy ?? []), ...(card.busy_reasons ?? [])]),
  };
}

/**
 * Up to three non-overlapping candidate slots, ranked by free count, then tentative count,
 * then earliest start (specs/016-candidate-times FR-001–FR-006).
 *
 * @throws CandidateRequestError for an invalid request (FR-007).
 */
export function computeCandidates(
  request: CandidateRequest,
  members: readonly CandidateMember[],
  options: CandidateOptions,
): Candidate[] {
  validate(request, members);
  const nowMs = options.now.getTime();
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? MAX_CANDIDATES), 1), MAX_CANDIDATES);
  const prepared = members.map((m) => prepare(m, nowMs));

  const scored: { slot: Slot; free: string[]; tentative: string[]; unavailable: string[] }[] = [];
  for (const slot of enumerateSlots(request, options.now)) {
    const free: string[] = [];
    const tentative: string[] = [];
    const unavailable: string[] = [];
    for (const m of prepared) {
      if (!m.known) continue;
      if (overlaps(m.busy, slot.start, slot.end)) unavailable.push(m.id);
      else if (contains(m.free, slot.start, slot.end)) free.push(m.id);
      else if (contains(m.freeOrTentative, slot.start, slot.end)) tentative.push(m.id);
      else unavailable.push(m.id);
    }
    if (free.length + tentative.length > 0) scored.push({ slot, free, tentative, unavailable });
  }

  scored.sort(
    (a, b) =>
      b.free.length - a.free.length ||
      b.tentative.length - a.tentative.length ||
      a.slot.start - b.slot.start,
  );

  const unknown = prepared.filter((m) => !m.known).map((m) => m.id);
  const picked: Candidate[] = [];
  const taken: Slot[] = [];
  for (const s of scored) {
    if (picked.length >= limit) break;
    if (taken.some((t) => s.slot.start < t.end && t.start < s.slot.end)) continue;
    taken.push(s.slot);
    picked.push({
      start: formatInZone(s.slot.start, request.time_zone),
      end: formatInZone(s.slot.end, request.time_zone),
      free: s.free,
      tentative: s.tentative,
      unavailable: s.unavailable,
      unknown: [...unknown],
    });
  }
  return picked;
}
