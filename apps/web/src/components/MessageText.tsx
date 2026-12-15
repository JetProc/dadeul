import { Fragment } from 'react';

const MENTION = /(@다들)/;

/** Message text with "@다들" mentions in bold. */
export function MessageText({ text }: { text: string }) {
  const parts = text.split(MENTION);
  return (
    <>
      {parts.map((part, i) =>
        part === '@다들' ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts of one immutable string
          <strong key={i} className="font-semibold">
            {part}
          </strong>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts of one immutable string
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}
