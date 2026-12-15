import { Link } from 'react-router';

export interface NoticeProps {
  title: string;
  body?: string;
  action?: { label: string; onClick: () => void };
  /** A link back, e.g. to the chat list. */
  link?: { label: string; to: string };
  /** `alert` for failures; `status` (default) for neutral states such as loading. */
  role?: 'status' | 'alert';
}

/** A centered full-area message: loading, empty, failure or no access. */
export function Notice({ title, body, action, link, role = 'status' }: NoticeProps) {
  return (
    <div className="flex h-full flex-1 flex-col items-center justify-center gap-2 px-8 text-center">
      <div role={role} className="flex flex-col gap-1">
        <p className="text-[15px] font-semibold">{title}</p>
        {body ? <p className="text-[13px] leading-relaxed text-sub">{body}</p> : null}
      </div>
      {action ? (
        <button
          type="button"
          onClick={action.onClick}
          className="mt-1 min-h-11 rounded-lg bg-brand-ink px-4 text-[13px] font-semibold text-white focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
        >
          {action.label}
        </button>
      ) : null}
      {link ? (
        <Link
          to={link.to}
          className="inline-flex min-h-11 items-center px-2 text-[13px] font-semibold text-brand-ink"
        >
          {link.label}
        </Link>
      ) : null}
    </div>
  );
}
