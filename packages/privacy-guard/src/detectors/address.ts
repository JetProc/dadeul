import type { TextSpan } from './span.js';

/*
 * Korean street address detector for the output filter (docs/product-spec.md §6 rule 3).
 *
 * Detected:
 * - Road-name addresses: a road name ending in 로, 대로 or 길 followed by a building number,
 *   e.g. 테헤란로 123, 세종대로 110, 테헤란로4길 15, 강남대로94길 20-3, 중앙로 12번길 3.
 * - Lot-number addresses: a neighbourhood (동, 리, or 로N가) followed by a lot number with a hyphen or
 *   번지, e.g. 역삼동 123-45, 역삼동 123번지.
 * - Apartment unit numbers: 101동 1203호.
 *
 * Not detected, on purpose: station names (강남역), districts on their own (강남구, 역삼동),
 * "을지로 3가", and words ending in the particle 로 followed by a quantity (택시로 10분,
 * 현금으로 3만 원, 2명으로). Only the specific part is returned; a preceding city or district
 * name is left in place because on its own it is not an address.
 */

const HANGUL = '[가-힣]';
/** A quantity or place word right after the number means it is not a building number. */
const QUANTITY = '(?:[명분시원개가역층만천억초일월년주살번]|호선|km|m\\b|kg)';
// A separate word such as 만나요 or 가는 can start with a unit syllable.
const NOT_A_BUILDING = `(?![0-9]|-[0-9]|${QUANTITY}|\\s${QUANTITY}(?:(?![가-힣])|으로|이면|까지|부터|정도|만에|동안|에서|원|간|선))`;

/** 테헤란로 123, 테헤란로4길 15, 중앙로 12번길 3, 강남대로94길 20-3 */
const ROAD = `${HANGUL}{1,12}(?:대로|로|길)(?:\\s?\\d{1,4}(?:번길|길))?\\s?\\d{1,4}(?:-\\d{1,4})?(?:\\s?번지)?`;
/** 역삼동 123-45, 역삼동 123번지, 종로3가 12-3 */
const LOT = `${HANGUL}{1,10}(?:동|리|로\\d가)\\s?\\d{1,4}(?:-\\d{1,4}(?:번지)?|번지)`;
/** 101동 1203호 */
const UNIT = '\\d{1,4}\\s?동\\s?\\d{1,5}\\s?호(?!선)';

const ADDRESS = new RegExp(
  `(?<![0-9A-Za-z가-힣])(?:${UNIT}|${LOT}${NOT_A_BUILDING}|${ROAD}${NOT_A_BUILDING})`,
  'gu',
);

/**
 * Find Korean street addresses in free text. Returns non-overlapping spans in order of
 * appearance. Pure and synchronous.
 */
export function findAddresses(text: string): TextSpan[] {
  const found: TextSpan[] = [];
  for (const match of text.matchAll(ADDRESS)) {
    found.push({ start: match.index, end: match.index + match[0].length, value: match[0] });
  }
  return found;
}
