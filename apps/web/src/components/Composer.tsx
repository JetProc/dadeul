import { MESSAGE_MAX_LENGTH } from '@dadeul/room-protocol';
import { type FormEvent, useId, useState } from 'react';

export interface ComposerProps {
  /** Called with the trimmed text, 1 to 2,000 characters. The parent clears the field once stored. */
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

/** Message input row: attach button, rounded field; Enter sends. */
export function Composer({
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
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="첨부"
          disabled
          className="relative size-7 flex-none rounded-full bg-fill before:absolute before:top-1/2 before:left-1/2 before:h-0.5 before:w-3 before:-translate-1/2 before:bg-sub after:absolute after:top-1/2 after:left-1/2 after:h-3 after:w-0.5 after:-translate-1/2 after:bg-sub"
        />
        <input
          aria-label="메시지 입력"
          aria-describedby={message ? errorId : undefined}
          aria-invalid={lengthError || undefined}
          placeholder="메시지 입력"
          value={text}
          readOnly={sending}
          onChange={(e) => {
            setText(e.target.value);
            if (lengthError && e.target.value.trim().length <= MESSAGE_MAX_LENGTH) {
              setLengthError(false);
            }
          }}
          enterKeyHint="send"
          className="min-w-0 flex-1 rounded-2xl bg-fill px-3 py-[5px] text-base text-ink outline-none placeholder:text-sub focus-visible:ring-2 focus-visible:ring-brand/40"
        />
        <button type="submit" disabled={disabled || sending} className="sr-only">
          {sending ? '보내는 중' : '보내기'}
        </button>
      </div>
    </form>
  );
}
