import { createContext, Fragment, type ReactNode, useContext, useMemo } from 'react';

const NamesContext = createContext<readonly string[] | null>(null);

/**
 * The names a message may mention in this room: members, their AI names and `모두`. With these,
 * a name with a space is marked whole and an `@` that names nobody stays plain text (N1).
 */
export function MentionNamesProvider({
  names,
  children,
}: {
  names: readonly string[];
  children: ReactNode;
}) {
  const sorted = useMemo(
    () =>
      [...new Set([...names, '모두'].map((n) => n.trim()).filter(Boolean))].sort(
        (a, b) => b.length - a.length,
      ),
    [names],
  );
  return <NamesContext.Provider value={sorted}>{children}</NamesContext.Provider>;
}

/** Where a mention may end: the end, a space or punctuation (the server's rule, spec 015). */
const MENTION_END = /^(?:$|[\s.,!?~)])/;

/** End of a known name written at `from`, or null. `<name>의 AI` wins over `<name>`. */
function nameEnd(text: string, from: number, names: readonly string[]): number | null {
  for (const name of names) {
    for (const label of [`${name}의 AI`, name]) {
      const end = from + label.length;
      if (text.startsWith(label, from) && MENTION_END.test(text.slice(end))) return end;
    }
  }
  return null;
}

/** `[start, end)` of each mention. Without known names, the old one-word rule. */
function mentionSpans(text: string, names: readonly string[] | null): [number, number][] {
  if (!names) return [...text.matchAll(/@[^\s@]+/g)].map((m) => [m.index, m.index + m[0].length]);
  const spans: [number, number][] = [];
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
    if (at > 0 && !/\s/.test(text[at - 1] ?? '')) continue;
    const end = nameEnd(text, at + 1, names);
    if (end === null) continue;
    spans.push([at, end]);
    at = end - 1;
  }
  return spans;
}

/**
 * Message text with mentions in semibold. `onBrand` (my own bubble) uses the same weight-only mark:
 * no underline, so a mention never looks like a link (N13).
 */
export function MessageText({ text }: { text: string; onBrand?: boolean }) {
  const names = useContext(NamesContext);
  const spans = mentionSpans(text, names);
  if (!spans.length) return <>{text}</>;
  const out = [];
  let last = 0;
  for (const [start, end] of spans) {
    if (start > last) out.push(<Fragment key={`text-${last}`}>{text.slice(last, start)}</Fragment>);
    out.push(
      <strong key={`mention-${start}`} className="font-semibold">
        {text.slice(start, end)}
      </strong>,
    );
    last = end;
  }
  if (last < text.length) out.push(<Fragment key={`text-${last}`}>{text.slice(last)}</Fragment>);
  return <>{out}</>;
}
