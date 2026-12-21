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
  const focus =
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink disabled:opacity-50';
  const approve = (
    <button
      type="button"
      className={`felt-brand felt-press inline-flex w-full items-center justify-center bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink ${focus}`}
      disabled={busy || (!includePlan && !includeMessages)}
      onClick={onApprove}
    >
      {JOIN_MESSAGES.read_only_approve}
    </button>
  );
  return (
    <div className="flex flex-col gap-3">
      <p className="flex flex-col">
        <span className="text-footnote text-sub-chip">대상 방</span>
        <span className="text-base font-semibold break-keep text-ink">{link.room_name}</span>
      </p>
      <p className="text-sm break-keep text-sub-chip">{JOIN_MESSAGES.number_guide}</p>
      <fieldset
        aria-label="4자리 숫자"
        className="border-0 p-0 text-4xl font-bold tracking-widest tabular-nums text-brand-ink"
      >
        {link.user_code}
      </fieldset>
      <fieldset className="flex flex-col">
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
      <p className="text-sm leading-relaxed break-keep text-sub-chip">
        {JOIN_CAPABILITIES_READ_ONLY}
      </p>
      <p className="text-sm font-semibold break-keep text-ink">{JOIN_MESSAGES.approve_prompt_b}</p>
      {showCancel ? (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            className={`felt-control felt-press inline-flex items-center justify-center bg-surface px-4 text-base font-semibold text-ink hover:bg-fill ${focus}`}
            disabled={busy}
            onClick={onCancel}
          >
            {JOIN_MESSAGES.reject}
          </button>
          {approve}
        </div>
      ) : (
        approve
      )}
    </div>
  );
}
