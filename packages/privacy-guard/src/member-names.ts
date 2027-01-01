/**
 * Tells the names of a room's members from other people's names (spec 039 FR-017, FR-019). Pure
 * text rules: the caller reads the current members and the strings an external check found.
 */
import { checkGuardInput, sanitizeForProvider } from './ai-guard.js';

/** Replaces the name of someone who is not in the room. */
export const MASKED_NAME = '[이름]';
/** Label for `protection_labels` on a message whose text was masked. */
export const MASKED_NAME_LABEL = '이름 가림';

const WORD = '[\\p{L}\\p{N}\\p{M}_]';
const HONORIFIC = '(?:님|씨)';
/** Particles that do not end a Korean name, so `민지는` can only be `민지`. */
const CLEAR_PARTICLES =
  '가|는|를|와|께|께서|께는|에게|에게서|에게는|에게도|한테|한테서|한테는|한테도|하고|처럼|보다|부터|까지|라고|예요|입니다|이에요';
/** Particles that also end names: `민지은` may be another person. */
const NAME_LIKE_PARTICLES =
  '은|이|의|을|도|만|랑|이랑|과|로|으로|아|야|네|나|이나|이가|이는|이를|이도|이의|이와|이랑은|이한테|이에게|이라고';
const ANY_PARTICLE = `(?:${CLEAR_PARTICLES}|${NAME_LIKE_PARTICLES})`;
const NAME_LIKE = new Set(NAME_LIKE_PARTICLES.split('|'));
/** What may follow a member's name in folded text and means nothing without it. */
const NAME_TAIL = new RegExp(
  `(?:의 +ai${ANY_PARTICLE}?|${HONORIFIC}?${ANY_PARTICLE}?)(?!${WORD})`,
  'uy',
);
/** The same after a masked name, whose end is unknown: a letter that may belong to it stays. */
const MASK_TAIL = new RegExp(
  `(?:의 +ai${ANY_PARTICLE}?|${HONORIFIC}${ANY_PARTICLE}?|${CLEAR_PARTICLES})(?!${WORD})`,
  'uy',
);

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const flexible = (text: string) => text.split(/ +/).map(escapeRegExp).join(' +');

interface Folded {
  text: string;
  /** Start and end offset in the original for every unit of `text`. */
  from: number[];
  to: number[];
}

const graphemes = new Intl.Segmenter('ko', { granularity: 'grapheme' });

/** Composed, lower-case text without invisible characters, mapped back to the original. */
function fold(text: string): Folded {
  const folded: Folded = { text: '', from: [], to: [] };
  for (const { segment, index } of graphemes.segment(text)) {
    const unit = segment
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
      .replace(/[^\S\n]+/g, ' ');
    folded.text += unit;
    for (let i = 0; i < unit.length; i++) {
      folded.from.push(index);
      folded.to.push(index + segment.length);
    }
  }
  return folded;
}

interface Span {
  start: number;
  end: number;
}

function spansOf(text: string, pattern: RegExp): Span[] {
  return [...text.matchAll(pattern)]
    .filter((match) => match[0].length > 0)
    .map((match) => ({ start: match.index, end: match.index + match[0].length }));
}

function replaceSpans(original: string, folded: Folded, spans: Span[], replacement: string) {
  let out = '';
  let at = 0;
  for (const { start, end } of [...spans].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const from = folded.from[start] ?? 0;
    const to = folded.to[end - 1] ?? 0;
    // Overlapping spans become one replacement.
    if (from >= at) out += original.slice(at, from) + replacement;
    at = Math.max(at, to);
  }
  return out + original.slice(at);
}

/** Display names that read as a name: no contact detail, no instruction, two letters or more. */
function usableNames(names: readonly string[]): string[] {
  const usable = names.filter(
    (name) =>
      sanitizeForProvider(name) === name &&
      checkGuardInput([{ source: 'display_name', text: name }]).verdict === 'allow',
  );
  return [...new Set(usable.map((name) => fold(name).text.trim()))]
    .filter((name) => (name.match(/\p{L}/gu) ?? []).length > 1)
    .sort((a, b) => b.length - a.length);
}

/** Matches a whole member name. What follows may only be an honorific or a particle. */
function memberPattern(names: readonly string[], detected: readonly string[]): RegExp | null {
  const found = new Set(detected.map((name) => fold(name).text.trim()));
  const alternatives = usableNames(names).map((name) => {
    // `민지은` is another person unless the check itself read the name as `민지`.
    const ambiguous = Array.from(name).length < 3;
    const confirmed =
      found.has(name) && ![...NAME_LIKE].some((particle) => found.has(name + particle));
    const after =
      !ambiguous || confirmed
        ? `${HONORIFIC}?${ANY_PARTICLE}?`
        : `(?:${HONORIFIC}${ANY_PARTICLE}?|${CLEAR_PARTICLES}|의(?= ai(?!${WORD})))?`;
    return `${flexible(name)}(?=${after}(?!${WORD}))`;
  });
  return alternatives.length > 0
    ? new RegExp(`(?<!${WORD})(?:${alternatives.join('|')})`, 'gu')
    : null;
}

/** A name with its mention mark and the fixed words attached to it. */
function wholeMention(text: string, { start, end }: Span, tail: RegExp): Span {
  tail.lastIndex = end;
  const mark = text[start - 1] === '@' && !new RegExp(`${WORD}@$`, 'u').test(text.slice(0, start));
  return { start: mark ? start - 1 : start, end: end + (tail.exec(text)?.[0].length ?? 0) };
}

/**
 * The text without any member name, for a recheck that must find no other name. Only a space is left
 * in its place: a check can take a stand-in word, or `@의 AI`, for a name again, and nobody could
 * find that in the original text.
 */
export function withoutMemberNames(
  text: string,
  names: readonly string[],
  detected: readonly string[],
): string {
  const pattern = memberPattern(names, detected);
  if (!pattern) return text;
  const folded = fold(text);
  const spans = spansOf(folded.text, pattern).map((span) =>
    wholeMention(folded.text, span, NAME_TAIL),
  );
  return replaceSpans(text, folded, spans, ' ');
}

/** A character that is in none of the texts, to mark masked places apart from what people wrote. */
export function unusedMark(texts: readonly string[]): string {
  const used = new Set(texts.join(''));
  let code = 0xe000; // private use: no letter, no digit
  while (used.has(String.fromCharCode(code))) code++;
  return String.fromCharCode(code);
}

/** The text without its masked places, for a recheck: like `withoutMemberNames`, only a space. */
export function withoutMasks(text: string, mark: string): string {
  const folded = fold(text);
  const spans = spansOf(folded.text, new RegExp(escapeRegExp(mark), 'gu')).map((span) =>
    wholeMention(folded.text, span, MASK_TAIL),
  );
  return replaceSpans(text, folded, spans, ' ');
}

/** The detected strings that are more than a member's name, such as `민지 박` for member `민지`. */
export function otherNames(names: readonly string[], detected: readonly string[]): string[] {
  const pattern = memberPattern(names, detected);
  return detected.filter((name) => {
    if (!pattern) return true;
    const rest = fold(name).text.replace(pattern, ' ');
    if (rest === fold(name).text) return true;
    // What is left of `민지님의 AI` once the name is gone.
    const suffix = new RegExp(`^@?${HONORIFIC}?${ANY_PARTICLE}?(?: ?ai)?$`, 'u');
    return !suffix.test(rest.replace(/ +/g, ' ').replace('@ ', '@').trim());
  });
}

/** How to find one detected string. A single letter counts only as a word of its own. */
function detectedPattern(name: string): RegExp | null {
  const parts = fold(name)
    .text.split('\n')
    .map((part) => part.trim())
    .filter((part) => /\p{L}/u.test(part));
  if (parts.length === 0) return null;
  const sources = parts.map((part) =>
    Array.from(part).length > 1 ? flexible(part) : `(?<!${WORD})${escapeRegExp(part)}(?!${WORD})`,
  );
  return new RegExp(sources.join('|'), 'gu');
}

/** True when a detected string is part of the text. */
export function containsDetectedName(text: string, name: string): boolean {
  const pattern = detectedPattern(name);
  return pattern ? pattern.test(fold(text).text) : false;
}

/**
 * Masks the detected names everywhere except inside a member's name. Null when a detected string
 * is in none of the texts: then nobody can tell what was found, and nothing may be delivered.
 */
export function maskDetectedNames(
  texts: readonly string[],
  names: readonly string[],
  detected: readonly string[],
  mark = MASKED_NAME,
): string[] | null {
  const members = memberPattern(names, detected);
  const folded = texts.map((text) => fold(text));
  const spans: Span[][] = texts.map(() => []);
  for (const name of detected) {
    const pattern = detectedPattern(name);
    let located = false;
    for (const [index, { text }] of folded.entries()) {
      const found = pattern ? spansOf(text, pattern) : [];
      located ||= found.length > 0;
      const kept = members ? spansOf(text, members) : [];
      const outside = found.filter(
        (span) => !kept.some((member) => member.start <= span.start && span.end <= member.end),
      );
      spans[index]?.push(...outside);
    }
    if (!located) return null;
  }
  return texts.map((text, index) => {
    const at = folded[index];
    return at ? replaceSpans(text, at, spans[index] ?? [], mark) : text;
  });
}
