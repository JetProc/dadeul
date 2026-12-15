import { normalize, toOriginalRange } from './normalize.js';
import type { TextSpan } from './span.js';

/** Default length of a shared run, in normalized characters, that counts as copied text. */
export const DEFAULT_SHARED_TEXT_MIN_LENGTH = 15;

/**
 * Find parts of `text` copied from any of `sources`: runs of at least `minLength` characters
 * that also appear in a source, compared without whitespace, punctuation or case. Used to stop
 * an agent from repeating what it read in another room.
 *
 * Returned spans cover the copied run in the original text and never overlap.
 */
export function findSharedText(
  text: string,
  sources: readonly string[],
  minLength: number = DEFAULT_SHARED_TEXT_MIN_LENGTH,
): TextSpan[] {
  const norm = normalize(text);
  if (minLength < 1 || norm.text.length < minLength || sources.length === 0) return [];

  const grams = new Set<string>();
  for (const source of sources) {
    const s = normalize(source).text;
    for (let i = 0; i + minLength <= s.length; i++) grams.add(s.slice(i, i + minLength));
  }
  if (grams.size === 0) return [];

  const covered = new Uint8Array(norm.text.length);
  for (let i = 0; i + minLength <= norm.text.length; i++) {
    if (grams.has(norm.text.slice(i, i + minLength))) covered.fill(1, i, i + minLength);
  }

  const found: TextSpan[] = [];
  let i = 0;
  while (i < covered.length) {
    if (!covered[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < covered.length && covered[j]) j++;
    const { start, end } = toOriginalRange(text, norm, i, j);
    found.push({ start, end, value: text.slice(start, end) });
    i = j;
  }
  return found;
}
