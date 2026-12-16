import type { ReactNode } from 'react';
import { Link } from 'react-router';

export interface RoomHeaderProps {
  title: string;
  subtitle?: string;
  /** Buttons on the right, e.g. leaving the room. */
  actions?: ReactNode;
}

export function RoomHeader({ title, subtitle, actions }: RoomHeaderProps) {
  return (
    <header className="flex items-center gap-2.5 border-b border-line bg-surface px-3.5 pt-[max(env(safe-area-inset-top),8px)] pb-2.5">
      <Link to="/" aria-label="채팅 목록으로" className="-m-2 p-2">
        <span
          aria-hidden
          className="mr-0.5 ml-1 block size-[9px] rotate-45 border-b-2 border-l-2 border-ink"
        />
      </Link>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[15px] font-semibold">{title}</h1>
        {subtitle ? <p className="mt-px truncate text-[11px] text-sub">{subtitle}</p> : null}
      </div>
      {actions}
    </header>
  );
}
