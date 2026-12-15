import { findPhoneNumbers } from './phone.js';
import type { TextSpan } from './span.js';

/*
 * Bank account number detector for the output filter (docs/product-spec.md §6 rule 3).
 *
 * Detected:
 * - Hyphenated numbers with 3 or 4 groups and 10-14 digits in total, the shape Korean banks
 *   print: 110-123-456789, 1002-123-456789, 3333-01-1234567, 123-45-678901.
 * - Unbroken runs of 10-14 digits, only when a bank or transfer word
 *   (은행, 계좌, 입금, 송금, a bank name, ...) appears shortly before: "국민 123456789012".
 *
 * Anything that is also a phone number is left to the phone detector. Dates, times and prices
 * have fewer digits or other separators, so they never reach 10 digits in one hyphenated run.
 */

const MIN_DIGITS = 10;
const MAX_DIGITS = 14;

const BEFORE = '(?<![0-9A-Za-z]|[0-9][-.,:/])';
const AFTER = '(?![0-9]|[-.][0-9])';

const HYPHENATED = new RegExp(`${BEFORE}\\d{2,6}(?:-\\d{2,8}){2,3}${AFTER}`, 'g');
const PLAIN = new RegExp(`${BEFORE}\\d{10,14}${AFTER}`, 'g');

/** Words that make a long digit run an account number. Checked in the 20 characters before it. */
const BANK_WORDS =
  /(?:은행|뱅크|계좌|입금|송금|이체|예금주|국민|신한|우리|하나|농협|기업|카카오|토스|케이|새마을|우체국|수협|신협|씨티|SC|부산|대구|경남|광주|전북|제주)/;
const BANK_WINDOW = 20;

const digitCount = (s: string) => s.replace(/\D/g, '').length;

/**
 * Find bank account numbers in free text. Returns non-overlapping spans in order of
 * appearance. Pure and synchronous.
 */
export function findAccountNumbers(text: string): TextSpan[] {
  const phones = findPhoneNumbers(text);
  const overlapsPhone = (start: number, end: number) =>
    phones.some((p) => p.start < end && start < p.end);

  const found: TextSpan[] = [];
  const add = (match: RegExpMatchArray, needsBankWord: boolean) => {
    const value = match[0];
    const start = match.index ?? 0;
    const end = start + value.length;
    const digits = digitCount(value);
    if (digits < MIN_DIGITS || digits > MAX_DIGITS) return;
    if (overlapsPhone(start, end)) return;
    if (needsBankWord && !BANK_WORDS.test(text.slice(Math.max(0, start - BANK_WINDOW), start))) {
      return;
    }
    if (found.some((f) => f.start < end && start < f.end)) return;
    found.push({ start, end, value });
  };

  for (const match of text.matchAll(HYPHENATED)) add(match, false);
  for (const match of text.matchAll(PLAIN)) add(match, true);
  return found.sort((a, b) => a.start - b.start);
}
