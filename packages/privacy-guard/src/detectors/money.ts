import type { TextSpan } from './span.js';

/** A number found in text with its value in won, e.g. "3만 5천 원" = 35000. */
export interface MoneySpan extends TextSpan {
  amount: number;
}

const UNITS: Record<string, number> = { 억: 100_000_000, 만: 10_000, 천: 1_000, 백: 100 };

const NUMBER = '\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?';
/** One or more "number + unit" parts, an optional trailing plain number, an optional 원. */
const AMOUNT = new RegExp(
  `(?<![0-9.,])(?:(?:${NUMBER})\\s?[억만천백](?:\\s?(?:${NUMBER})\\s?[억만천백])*(?:\\s?\\d+(?![0-9.,]|[-/:]\\d|\\s?[명인년월일시분]))?|(?:${NUMBER}))(?:\\s?원)?(?![0-9])`,
  'gu',
);
const PART = new RegExp(`(${NUMBER})\\s?([억만천백]?)`, 'gu');

/**
 * Find numbers that may be amounts of money and compute their value in won: 40,000원, 40000,
 * 4만 원, 4만원, 3만 5천 원, 3.5만, 1억. Every number in the text is returned (a bare "40000"
 * may be money); callers compare `amount` against what they are looking for.
 */
export function findMoneyAmounts(text: string): MoneySpan[] {
  const found: MoneySpan[] = [];
  for (const match of text.matchAll(AMOUNT)) {
    let amount = 0;
    for (const part of match[0].matchAll(PART)) {
      const n = Number((part[1] ?? '').replaceAll(',', ''));
      amount += n * (UNITS[part[2] ?? ''] ?? 1);
    }
    found.push({
      start: match.index,
      end: match.index + match[0].length,
      value: match[0],
      amount: Math.round(amount),
    });
  }
  return found;
}
