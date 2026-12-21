import { Fragment, type ReactNode } from 'react';

/**
 * Short facts on one line ("3명 | AI 2"), split by a thin vertical rule instead of a middle dot.
 * Screen readers hear a comma between items; the rule itself is decorative.
 */
export function MetaList({
  items,
  className = '',
}: {
  items: (ReactNode | false | null | undefined)[];
  className?: string;
}) {
  const shown = items.filter((item) => item !== false && item != null && item !== '');
  return (
    <span className={`meta-list inline-flex min-w-0 items-center ${className}`.trim()}>
      {shown.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed, ordered items.
        <Fragment key={index}>
          {index > 0 ? <span aria-hidden="true" className="meta-sep" /> : null}
          {item}
          {index < shown.length - 1 ? <span className="sr-only">, </span> : null}
        </Fragment>
      ))}
    </span>
  );
}
