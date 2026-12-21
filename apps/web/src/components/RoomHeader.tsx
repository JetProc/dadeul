import type { ReactNode } from 'react';
import { BackLink } from './BackLink';

export interface RoomHeaderProps {
  /** Room title, member/AI count and participant list trigger. */
  info: ReactNode;
  /** Overflow menu trigger and menu items. */
  menu: ReactNode;
}

/** Single-row mobile chat header: back, room info and overflow menu. */
export function RoomHeader({ info, menu }: RoomHeaderProps) {
  return (
    <header className="room-header sticky top-0 z-20 flex min-h-14 items-center justify-between gap-1 border-b border-line px-1 pt-[max(env(safe-area-inset-top),4px)] pb-1">
      <BackLink to="/" label="채팅 목록으로" />
      <div className="min-w-0 flex-1">{info}</div>
      {menu}
    </header>
  );
}
