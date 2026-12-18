import { Fragment } from 'react';

export function MessageText({ text, onBrand = false }: { text: string; onBrand?: boolean }) {
  const tokens = [...text.matchAll(/@[^\s@]+/g)];
  if (!tokens.length) return <>{text}</>;
  const out = [];
  let last = 0;
  for (const token of tokens) {
    const start = token.index ?? 0;
    if (start > last) out.push(<Fragment key={`text-${last}`}>{text.slice(last, start)}</Fragment>);
    out.push(
      <strong
        key={`mention-${start}`}
        className={`font-semibold ${onBrand ? 'underline decoration-brand-soft underline-offset-2' : ''}`.trim()}
      >
        {token[0]}
      </strong>,
    );
    last = start + token[0].length;
  }
  if (last < text.length) out.push(<Fragment key={`text-${last}`}>{text.slice(last)}</Fragment>);
  return <>{out}</>;
}
