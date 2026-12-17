import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Moin } from './Moin';

export interface RoomHeaderProps {
  title: string;
  subtitle?: string;
  participants?: ReactNode;
  /** Buttons on the right, e.g. leaving the room. */
  actions?: ReactNode;
}

export function RoomHeader({ title, subtitle, participants, actions }: RoomHeaderProps) {
  return (
    <header className="flex flex-wrap items-center gap-x-2 border-b border-line bg-surface px-3.5 pt-[max(env(safe-area-inset-top),8px)] pb-1.5">
      <Link to="/" aria-label="채팅 목록으로" className="flex size-11 items-center justify-center">
        <span
          aria-hidden
          className="mr-0.5 ml-1 block size-[9px] rotate-45 border-b-2 border-l-2 border-ink"
        />
      </Link>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-lg font-semibold">{title}</h1>
        {subtitle ? <p className="mt-px truncate text-[11px] text-sub">{subtitle}</p> : null}
      </div>
      <Moin />
      {participants}
      {actions ? (
        <nav
          aria-label="채팅방 동작"
          className="mt-1 flex w-full items-center justify-between border-t border-line px-1 pt-1"
        >
          {actions}
        </nav>
      ) : null}
    </header>
  );
}
