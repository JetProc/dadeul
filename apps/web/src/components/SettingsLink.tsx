import { Link, useLocation } from 'react-router';
import { Icon } from './Icon';

/**
 * A full-width row that switches to a sibling settings page (공개 설정 ↔ 내 사정 카드). It replaces
 * the current entry and keeps its back state, so the header back button still returns to the room.
 */
export function SettingsLink({ to, label }: { to: string; label: string }) {
  const location = useLocation();
  return (
    <Link
      to={to}
      replace
      state={location.state}
      className="felt-surface felt-press flex min-h-12 items-center justify-between gap-3 rounded-card border border-line px-4 py-3 text-base font-semibold text-ink hover:bg-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
    >
      {label}
      <Icon name="chevron-right" size={18} className="shrink-0 text-sub-chip" />
    </Link>
  );
}
