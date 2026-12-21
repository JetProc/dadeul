import { Link } from 'react-router';
import { AI_GATE_ONBOARDING_PATH } from '../features/gate/allowlist';

export const READ_ONLY_BANNER_TEXT = 'AI 연결이 끊겨 지금은 읽기만 할 수 있어요.';

/** Quiet, persistent read-only bar shown wherever a disconnected member can still read. */
export function ReadOnlyBanner() {
  return (
    <div
      role="status"
      className="felt-strip flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2 text-sm text-ink"
    >
      <p className="min-w-0 flex-1 leading-relaxed">{READ_ONLY_BANNER_TEXT}</p>
      <Link
        to={AI_GATE_ONBOARDING_PATH}
        className="felt-brand felt-press inline-flex min-h-12 shrink-0 items-center justify-center rounded-action bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
      >
        다시 연결하기
      </Link>
    </div>
  );
}
