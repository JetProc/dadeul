/**
 * Wall-clock helpers for IANA time zones, built only on `Intl.DateTimeFormat`.
 * See specs/016-candidate-times/plan.md.
 */

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** True if the runtime knows this IANA time zone name. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClock(epochMs: number, timeZone: string): WallClock {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(epochMs))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year ?? 0,
    month: parts.month ?? 0,
    day: parts.day ?? 0,
    hour: parts.hour ?? 0,
    minute: parts.minute ?? 0,
    second: parts.second ?? 0,
  };
}

/** UTC offset of `timeZone` at the given instant, in minutes (e.g. 540 for +09:00). */
export function offsetMinutes(epochMs: number, timeZone: string): number {
  const wall = wallClock(epochMs, timeZone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  const truncated = Math.floor(epochMs / 1000) * 1000;
  return Math.round((asUtc - truncated) / MINUTE_MS);
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse `YYYY-MM-DD` into a UTC-midnight epoch, or null if it is not a real calendar date. */
export function parseLocalDate(date: string): number | null {
  const match = DATE_RE.exec(date);
  if (!match) return null;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const epoch = Date.UTC(y, m - 1, d);
  const check = new Date(epoch);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    return null;
  }
  return epoch;
}

/** `YYYY-MM-DD` shifted by `days`. The input must be a valid date. */
export function addDays(date: string, days: number): string {
  const epoch = parseLocalDate(date);
  if (epoch === null) throw new RangeError('invalid date');
  return new Date(epoch + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both `YYYY-MM-DD`). */
export function daysBetween(from: string, to: string): number {
  const a = parseLocalDate(from);
  const b = parseLocalDate(to);
  if (a === null || b === null) throw new RangeError('invalid date');
  return Math.round((b - a) / DAY_MS);
}

/**
 * The instant at which the wall clock in `timeZone` reads `date` + `minuteOfDay`.
 * Returns null when that wall time does not exist (a daylight-saving gap).
 */
export function localToEpoch(date: string, minuteOfDay: number, timeZone: string): number | null {
  const midnight = parseLocalDate(date);
  if (midnight === null) return null;
  const naive = midnight + minuteOfDay * MINUTE_MS;
  const first = naive - offsetMinutes(naive, timeZone) * MINUTE_MS;
  const second = naive - offsetMinutes(first, timeZone) * MINUTE_MS;
  for (const guess of [second, first]) {
    if (naive - guess === offsetMinutes(guess, timeZone) * MINUTE_MS) return guess;
  }
  return null;
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/** ISO 8601 with the zone's offset at that instant, e.g. `2026-12-21T18:00:00+09:00`. */
export function formatInZone(epochMs: number, timeZone: string): string {
  const wall = wallClock(epochMs, timeZone);
  const offset = offsetMinutes(epochMs, timeZone);
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  return (
    `${pad(wall.year, 4)}-${pad(wall.month)}-${pad(wall.day)}` +
    `T${pad(wall.hour)}:${pad(wall.minute)}:${pad(wall.second)}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}
