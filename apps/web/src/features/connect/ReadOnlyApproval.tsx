import { JOIN_CAPABILITIES_READ_ONLY, JOIN_MESSAGES } from '@dadeul/room-protocol';
import type { CurrentLink } from '../../api/agents';
import { FeltCheckbox } from '../../components/FeltControls';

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
    'inline-flex min-h-11 items-center justify-center rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink disabled:opacity-50';
  return (
    <div className="felt-control felt-card flex flex-col gap-3 border border-ai-line p-4">
      <p className="text-sm text-sub-chip">대상 방: {link.room_name}</p>
      <p className="text-sm text-sub-chip">{JOIN_MESSAGES.number_guide}</p>
      <fieldset
        aria-label="4자리 숫자"
        className="border-0 p-0 text-4xl font-bold tracking-widest tabular-nums text-brand-ink"
      >
        {link.user_code}
      </fieldset>
      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-semibold text-ink">
          {JOIN_MESSAGES.read_only_approve}
        </legend>
        <FeltCheckbox
          label={JOIN_MESSAGES.include_plan}
          checked={includePlan}
          onChange={(event) => onTogglePlan(event.target.checked)}
        />
        <FeltCheckbox
          label={JOIN_MESSAGES.include_messages}
          checked={includeMessages}
          onChange={(event) => onToggleMessages(event.target.checked)}
        />
      </fieldset>
      <p className="text-sm leading-relaxed text-sub-chip">{JOIN_CAPABILITIES_READ_ONLY}</p>
      <p className="text-sm font-semibold text-ink">{JOIN_MESSAGES.approve_prompt_b}</p>
      <div className="flex flex-wrap gap-2">
        {showCancel ? (
          <button
            type="button"
            className={`${button} felt-control felt-press border border-ai-line text-ink`}
            disabled={busy}
            onClick={onCancel}
          >
            {JOIN_MESSAGES.cancel_link}
          </button>
        ) : null}
        <button
          type="button"
          className={`${button} felt-brand felt-press bg-brand text-on-brand hover:bg-brand-ink`}
          disabled={busy || (!includePlan && !includeMessages)}
          onClick={onApprove}
        >
          {JOIN_MESSAGES.read_only_approve}
        </button>
      </div>
    </div>
  );
}
