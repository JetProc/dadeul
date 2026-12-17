import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Moin } from './Moin';

export interface RoomHeaderProps {
  /** Room title, member/AI count and participant list trigger. */
  info: ReactNode;
  /** Overflow menu trigger and menu items. */
  menu: ReactNode;
}

/** Single-row mobile chat header: back, room info, Moin brand character and menu. */
export function RoomHeader({ info, menu }: RoomHeaderProps) {
  return (
    <header className="flex items-center gap-1 border-b border-line bg-surface px-2 pt-[max(env(safe-area-inset-top),8px)] pb-2">
      <Link
        to="/"
        aria-label="채팅 목록으로"
        className="flex size-11 shrink-0 items-center justify-center"
      >
        <span aria-hidden className="block size-3 rotate-45 border-b-2 border-l-2 border-ink" />
      </Link>
      <div className="min-w-0 flex-1">{info}</div>
      <Moin />
      {menu}
    </header>
  );
}
