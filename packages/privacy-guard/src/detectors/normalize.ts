/**
 * Text normalized for matching: lower case, without whitespace or punctuation. `map[i]` is the
 * index in the original text of the normalized character `i`, so matches can be mapped back.
 */
export interface NormalizedText {
  text: string;
  map: number[];
}

/** Letters, digits and Hangul survive normalization; everything else is dropped. */
const KEEP = /[\p{L}\p{N}]/u;

export function normalize(input: string): NormalizedText {
  let text = '';
  const map: number[] = [];
  let i = 0;
  for (const ch of input) {
    if (KEEP.test(ch)) {
      const lower = ch.toLowerCase();
      // Keep one map entry per UTF-16 unit so slices of `text` map back cleanly.
      for (let k = 0; k < lower.length; k++) map.push(i);
      text += lower;
    }
    i += ch.length;
  }
  return { text, map };
}

/**
 * Map a range of normalized text `[from, to)` back to a range of the original text, from the
 * first kept character to the end of the last one.
 */
export function toOriginalRange(
  source: string,
  norm: NormalizedText,
  from: number,
  to: number,
): { start: number; end: number } {
  const start = norm.map[from] ?? 0;
  const lastStart = norm.map[to - 1] ?? start;
  const cp = source.codePointAt(lastStart) ?? 0;
  return { start, end: lastStart + (cp > 0xffff ? 2 : 1) };
}

/** Every start index of `needle` in `haystack`, without overlaps. */
export function indexesOf(haystack: string, needle: string): number[] {
  const found: number[] = [];
  if (needle.length === 0) return found;
  let at = haystack.indexOf(needle);
  while (at !== -1) {
    found.push(at);
    at = haystack.indexOf(needle, at + needle.length);
  }
  return found;
}
