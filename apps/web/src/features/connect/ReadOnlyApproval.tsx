import { JOIN_CAPABILITIES_READ_ONLY, JOIN_MESSAGES } from '@dadeul/room-protocol';
import type { CurrentLink } from '../../api/agents';

export interface ReadOnlyApprovalProps {
  link: CurrentLink;
  includePlan: boolean;
  includeMessages: boolean;
  busy?: boolean;
  onTogglePlan: (checked: boolean) => void;
  onToggleMessages: (checked: boolean) => void;
  onApprove: () => void;
  onCancel: () => void;
  showCancel?: boolean;
}

/** The read-only approval panel (spec 035 FR-004): same number, selected items, warning. */
export function ReadOnlyApproval({
  link,
  includePlan,
  includeMessages,
  busy = false,
  onTogglePlan,
  onToggleMessages,
  onApprove,
  onCancel,
  showCancel = true,
}: ReadOnlyApprovalProps) {
  const button =
    'inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-brand-ink focus-visible:outline-none disabled:opacity-50';
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
      <p className="text-sm text-sub">대상 방: {link.room_name}</p>
      <p className="text-sm text-sub">{JOIN_MESSAGES.number_guide}</p>
      <fieldset
        aria-label="4자리 숫자"
        className="border-0 p-0 text-4xl font-bold tracking-widest tabular-nums"
      >
        {link.user_code}
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-semibold">{JOIN_MESSAGES.read_only_approve}</legend>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={includePlan}
            onChange={(event) => onTogglePlan(event.target.checked)}
          />
          {JOIN_MESSAGES.include_plan}
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={includeMessages}
            onChange={(event) => onToggleMessages(event.target.checked)}
          />
          {JOIN_MESSAGES.include_messages}
        </label>
      </fieldset>
      <p className="text-sm">{JOIN_CAPABILITIES_READ_ONLY}</p>
      <p className="text-sm font-semibold">{JOIN_MESSAGES.approve_prompt_b}</p>
      <div className="flex flex-wrap gap-2">
        {showCancel ? (
          <button
            type="button"
            className={`${button} border border-line bg-surface text-brand-ink`}
            disabled={busy}
            onClick={onCancel}
          >
            {JOIN_MESSAGES.cancel_link}
          </button>
        ) : null}
        <button
          type="button"
          className={`${button} bg-brand-ink text-on-brand`}
          disabled={busy || (!includePlan && !includeMessages)}
          onClick={onApprove}
        >
          {JOIN_MESSAGES.read_only_approve}
        </button>
      </div>
    </div>
  );
}
