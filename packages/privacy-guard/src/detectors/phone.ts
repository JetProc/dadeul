import type { TextSpan } from './span.js';

/*
 * Phone number detector for the output filter (docs/product-spec.md §6 rule 3).
 *
 * Detected:
 * - Korean mobile numbers (010, 011, 016-019) and VoIP / safe numbers (070, 050x), with or
 *   without separators: 010-1234-5678, 01012345678, 010 1234 5678, 010.1234.5678.
 * - Korean landlines with an area code: 02-123-4567, 031-123-4567, (02) 123-4567, 0311234567.
 * - +82 forms: +82 10-1234-5678, +821012345678, +82 (0)10 1234 5678, +82 010-1234-5678.
 * - Other international numbers starting with `+` (E.164, 8-15 digits), with or without
 *   separators: +14155552671, +1 415-555-2671, +44 20 7946 0958.
 *
 * Not detected, on purpose: dates (2026-12-26), times (18:00-23:00), money (40,000원),
 * counts and durations (3명, 2시간), 4-digit business numbers (1588-1234, which also look like
 * ranges such as 1500-1800) and numbers written in words.
 *
 * Separators between groups may be a hyphen (or Unicode dash), a dot or a single space, optionally
 * surrounded by one space each ("010 - 1234 - 5678").
 */

const SPACE = '[ \\u00a0]';
const DASH = '[-.\\u2010-\\u2015\\u2212]';
const SEP = `(?:${SPACE}?${DASH}${SPACE}?|${SPACE})?`;

/** Korean prefixes without the trunk `0`: mobile, Seoul, other area codes, VoIP, safe numbers. */
const KR_PREFIX = '(?:1[016789]|2|[3-6][1-5]|70|50\\d)';
const KR_SUBSCRIBER = `${SEP}\\d{3,4}${SEP}\\d{4}`;

/** 010-1234-5678, (02) 123-4567 */
const KR_DOMESTIC = `(?:\\(0${KR_PREFIX}\\)|0${KR_PREFIX})${KR_SUBSCRIBER}`;
/** +82 10-1234-5678, +82 (0)10 1234 5678, +82 010-1234-5678 */
const KR_INTERNATIONAL = `\\+${SPACE}?82${SEP}(?:\\(0\\)${SEP}|0)?${KR_PREFIX}${KR_SUBSCRIBER}`;
/** +14155552671, +1 (415) 555-2671. Digit count is checked after matching. */
const INTERNATIONAL = `\\+${SPACE}?[1-9]\\d{0,2}(?:${SEP}\\(\\d{1,4}\\))?(?:${SEP}\\d{2,5}){1,5}`;

/** Not glued to a preceding letter or digit, or to a digit followed by a separator (dates, prices). */
const BEFORE = '(?<![0-9A-Za-z]|[0-9][-.:\\u2010-\\u2015\\u2212])';
/** Not followed by another digit, or by a separator and a digit (longer number). */
const AFTER = `(?![0-9]|${DASH}[0-9])`;

// A space can introduce a second contact, a schedule or a price, even when
// the international pattern consumed only the first group of that next token.
const NEXT_TOKEN = new RegExp(
  String.raw`^(?:${KR_DOMESTIC}${AFTER}|\d{1,4}[-./:]\d{1,2}(?!\d)|\d+(?:,\d{3})*(?:\.\d+)?(?:\s?원|[만천억년월일시분명]))`,
  'u',
);

const PHONE = new RegExp(
  `${BEFORE}(?:${KR_INTERNATIONAL}|${KR_DOMESTIC}|${INTERNATIONAL})${AFTER}`,
  'gu',
);

/** E.164 allows at most 15 digits; shorter than 8 is not a reachable international number. */
const MIN_INTERNATIONAL_DIGITS = 8;
const MAX_INTERNATIONAL_DIGITS = 15;

/**
 * Find phone numbers in free text. Returns non-overlapping spans in order of appearance.
 * Pure and synchronous; safe to call on every outgoing message.
 */
export function findPhoneNumbers(text: string): TextSpan[] {
  const found: TextSpan[] = [];
  const phone = new RegExp(PHONE);
  for (let match = phone.exec(text); match; match = phone.exec(text)) {
    // Commas and slashes between contacts are safe only after a complete match.
    if (
      /\d[,/]$/.test(text.slice(match.index - 2, match.index)) &&
      found.at(-1)?.end !== match.index - 1
    )
      continue;
    let value = match[0];
    if (value.startsWith('+')) {
      for (const space of value.matchAll(/\s/g)) {
        const prefix = value.slice(0, space.index);
        if (prefix.replace(/\D/g, '').length < MIN_INTERNATIONAL_DIGITS) continue;
        if (NEXT_TOKEN.test(text.slice(match.index + space.index + 1))) {
          value = prefix;
          phone.lastIndex = match.index + value.length;
          break;
        }
      }
      const digits = value.replace(/\D/g, '').length;
      if (digits < MIN_INTERNATIONAL_DIGITS || digits > MAX_INTERNATIONAL_DIGITS) continue;
    }
    found.push({ start: match.index, end: match.index + value.length, value });
  }
  return found;
}
