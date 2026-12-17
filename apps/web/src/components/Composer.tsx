import { MESSAGE_MAX_LENGTH } from '@dadeul/room-protocol';
import { type FormEvent, useId, useRef, useState } from 'react';

import { type Member, serviceLabel } from '../api';

export interface ComposerProps {
  /** Called with the trimmed text, 1 to 2,000 characters. The parent clears the field once stored. */
  onAdd?: () => void;
  expanded?: boolean;
  members?: Member[];
  onSend: (text: string) => void;
  /** Blocks sending (e.g. offline or leaving); typing a draft still works. */
  disabled?: boolean;
  /** A send is in flight: the field is read-only and submitting again does nothing. */
  sending?: boolean;
  value?: string;
  onChange?: (value: string) => void;
  /** Result of the last send, read out to screen readers. */
  error?: string | null;
}

const tooLong = `${MESSAGE_MAX_LENGTH.toLocaleString('ko-KR')}자까지 보낼 수 있어요. 줄여서 다시 보내 주세요.`;

/** The visible send button and Enter share the same submit handler. */
export function Composer({
  onAdd,
  expanded,
  members = [],
  onSend,
  disabled = false,
  sending = false,
  value,
  onChange,
  error,
}: ComposerProps) {
  const [ownValue, setOwnValue] = useState('');
  const [lengthError, setLengthError] = useState(false);
  const errorId = useId();
  const text = value ?? ownValue;
  const setText = onChange ?? setOwnValue;

  const input = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const token = /(?:^|\s)@([^\s@]*)$/u.exec(text.slice(0, caret));
  const owners = token ? members.filter((m) => m.name.startsWith(token[1] ?? '')) : [];
  const choose = (name: string) => {
    if (!token) return;
    const prefix = text.slice(0, caret - (token[1]?.length ?? 0) - 1);
    const inserted = `${prefix}@${name} `;
    setText(inserted + text.slice(caret));
    setCaret(inserted.length);
    input.current?.focus();
    requestAnimationFrame(() => input.current?.setSelectionRange(inserted.length, inserted.length));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (disabled || sending) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    if (trimmed.length > MESSAGE_MAX_LENGTH) {
      setLengthError(true);
      return;
    }
    setLengthError(false);
    onSend(trimmed);
  };

  const message = lengthError ? tooLong : (error ?? null);

  return (
    <form
      onSubmit={submit}
      aria-busy={sending}
      className="border-t border-line bg-surface px-3 pt-2 pb-[max(env(safe-area-inset-bottom),16px)]"
    >
      <p id={errorId} role="alert" className="empty:hidden mb-1.5 text-[12px] text-brand-ink">
        {message}
      </p>
      {owners.length > 0 && !sending ? (
        <ul aria-label="멘션 후보" className="mb-2 max-h-36 overflow-y-auto border-b border-line">
          {owners.map((member) => (
            <li key={member.id} className="flex flex-wrap items-center gap-x-3">
              <button
                type="button"
                className="min-h-11 px-2 font-semibold"
                onClick={() => choose(member.name)}
              >
                {member.name}
              </button>
              {member.service ? (
                <button
                  type="button"
                  className="min-h-11 px-2 text-sub"
                  onClick={() => choose(`${member.name}의 AI`)}
                >
                  {member.name}의 AI ({serviceLabel[member.service]})
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex items-center gap-2">
        {onAdd && (
          <button
            type="button"
            aria-label="약속 잡기"
            aria-expanded={expanded}
            onClick={onAdd}
            className="size-11 shrink-0 rounded-full bg-fill text-2xl"
          >
            +
          </button>
        )}
        <input
          ref={input}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          aria-label="메시지 입력"
          aria-describedby={message ? errorId : undefined}
          aria-invalid={lengthError || undefined}
          placeholder="메시지 입력"
          value={text}
          readOnly={sending}
          onChange={(e) => {
            setCaret(e.target.selectionStart ?? 0);
            setText(e.target.value);
            if (lengthError && e.target.value.trim().length <= MESSAGE_MAX_LENGTH) {
              setLengthError(false);
            }
          }}
          enterKeyHint="send"
          className="min-h-11 min-w-0 flex-1 rounded-[20px] bg-fill px-3 py-[5px] text-base text-ink outline-none placeholder:text-sub focus-visible:ring-2 focus-visible:ring-brand/40"
        />
        <button
          aria-label={sending ? '보내는 중' : '보내기'}
          type="submit"
          disabled={disabled || sending || !text.trim()}
          className="min-h-11 shrink-0 rounded-full bg-brand px-3.5 font-semibold text-on-brand disabled:bg-fill disabled:text-sub"
        >
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
          >
            <path d="M12 20V4m-7 7 7-7 7 7" />
          </svg>
        </button>
      </div>
    </form>
  );
}
