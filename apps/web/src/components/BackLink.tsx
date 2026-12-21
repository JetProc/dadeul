import type { MouseEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import type { FromState } from '../lib/navigation';
import { Icon } from './Icon';

/**
 * Header back button. When the page was opened from inside the app it steps back through history,
 * so system back afterwards keeps going backwards; when opened directly (shared link, reload) it
 * replaces the entry with the parent page instead of stacking another one.
 */
export function BackLink({ to, label }: { to: string; label: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as FromState | null)?.from;
  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    if (from) navigate(-1);
    else navigate(to, { replace: true });
  }
  return (
    <Link
      to={to}
      aria-label={label}
      onClick={onClick}
      className="room-icon-button inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink hover:bg-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
    >
      <Icon name="chevron-left" size={22} strokeWidth={2.2} />
    </Link>
  );
}
