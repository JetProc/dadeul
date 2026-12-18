import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Icon } from './Icon';
import { Moin } from './Moin';

export interface RoomHeaderProps {
  /** Room title, member/AI count and participant list trigger. */
  info: ReactNode;
  /** Overflow menu trigger and menu items. */
  menu: ReactNode;
}

/** Single-row mobile chat header: back, room info, Moin character and menu. */
export function RoomHeader({ info, menu }: RoomHeaderProps) {
  return (
    <header className="room-header sticky top-0 z-20 flex min-h-14 items-center justify-between gap-1 border-b border-line px-1 pt-[max(env(safe-area-inset-top),4px)] pb-1">
      <Link
        to="/"
        aria-label="채팅 목록으로"
        className="room-icon-button inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
      >
        <Icon name="chevron-left" size={22} strokeWidth={2.2} />
      </Link>
      <div className="min-w-0 flex-1">{info}</div>
      <Moin variant="bare" size={28} />
      {menu}
    </header>
  );
}
