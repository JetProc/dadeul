import type { ReactNode } from 'react';
import { Link } from 'react-router';

export interface NoticeAction {
  label: string;
  onClick: () => void;
}

export interface NoticeProps {
  title: string;
  body?: string;
  action?: NoticeAction;
  secondaryAction?: NoticeAction;
  /** A link back, e.g. to the chat list. */
  link?: { label: string; to: string };
  /** `alert` for failures; `status` (default) for neutral states such as loading. */
  role?: 'status' | 'alert';
  /** Show a spinner before the title while data loads. */
  loading?: boolean;
  /** Optional illustration above the message. */
  visual?: ReactNode;
  /** Keep the notice in flow instead of filling the whole parent height. */
  compact?: boolean;
}

/** A centered full-area message: loading, empty, failure or no access. */
export function Notice({
  title,
  body,
  action,
  secondaryAction,
  link,
  role = 'status',
  loading = false,
  visual,
  compact = false,
}: NoticeProps) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-4 px-6 py-8 text-center ${compact ? '' : 'h-full flex-1'}`}
    >
      {visual ? <div className="flex justify-center">{visual}</div> : null}
      <div role={role} className="flex flex-col items-center gap-1">
        {loading ? (
          <span
            aria-hidden
            className="spinner mb-2 size-6 rounded-full border-2 border-line border-t-brand"
          />
        ) : null}
        <p className="text-base font-semibold">{title}</p>
        {body ? <p className="max-w-[34ch] text-sm leading-relaxed text-sub">{body}</p> : null}
      </div>
      {action || secondaryAction || link ? (
        <div className="mt-1 flex flex-col items-center gap-2">
          {action ? (
            <button
              type="button"
              onClick={action.onClick}
              className="min-h-11 rounded-xl bg-brand-ink px-5 text-base font-semibold text-on-brand focus-visible:ring-2 focus-visible:ring-brand-ink focus-visible:outline-none"
            >
              {action.label}
            </button>
          ) : null}
          {secondaryAction ? (
            <button
              type="button"
              onClick={secondaryAction.onClick}
              className="min-h-11 rounded-xl border border-line bg-surface px-5 text-base font-semibold text-brand-ink focus-visible:ring-2 focus-visible:ring-brand-ink focus-visible:outline-none"
            >
              {secondaryAction.label}
            </button>
          ) : null}
          {link ? (
            <Link
              to={link.to}
              className="inline-flex min-h-11 items-center px-3 text-base font-semibold text-brand-ink"
            >
              {link.label}
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
