import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { FeltSpinner } from './FeltControls';

export interface NoticeAction {
  label: string;
  onClick: () => void;
}

export interface NoticeProps {
  title: string;
  body?: ReactNode;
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

/** A left-aligned full-area message: loading, empty, failure or no access. */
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
      className={`flex flex-col items-start justify-center-safe gap-4 px-4 py-6 text-left ${compact ? '' : 'h-full flex-1'}`}
    >
      {visual ? <div className="flex justify-center">{visual}</div> : null}
      <div role={role} className="flex flex-col items-start gap-1">
        {loading ? <FeltSpinner className="mb-2 size-6 border-2" /> : null}
        <p className="text-base font-semibold text-ink">{title}</p>
        {body ? (
          <p className="max-w-[34ch] text-sm leading-relaxed break-keep text-sub">{body}</p>
        ) : null}
      </div>
      {action || secondaryAction || link ? (
        <div className="mt-1 flex w-full max-w-[384px] flex-col items-stretch gap-2">
          {action ? (
            <button
              type="button"
              onClick={action.onClick}
              className="felt-brand felt-press inline-flex min-h-12 items-center justify-center rounded-action bg-brand px-5 text-base font-semibold text-on-brand hover:bg-brand-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
            >
              {action.label}
            </button>
          ) : null}
          {secondaryAction ? (
            <button
              type="button"
              onClick={secondaryAction.onClick}
              className="felt-control felt-press inline-flex min-h-12 items-center justify-center rounded-action border border-ai-line px-5 text-base font-semibold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
            >
              {secondaryAction.label}
            </button>
          ) : null}
          {link ? (
            <Link
              to={link.to}
              className={
                action
                  ? 'inline-flex min-h-12 items-center justify-center px-3 text-base font-semibold text-brand-ink'
                  : 'felt-control felt-press inline-flex min-h-12 items-center justify-center rounded-action border border-line bg-surface px-5 text-base font-semibold text-ink hover:bg-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink'
              }
            >
              {link.label}
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
