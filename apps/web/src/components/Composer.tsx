import { MESSAGE_MAX_LENGTH } from '@dadeul/room-protocol';
import { type FormEvent, Fragment, useId, useRef, useState } from 'react';
import type { Member } from '../api';
import { MentionPicker, navigate, type Target } from './MentionPicker';

export interface ComposerProps {
  /** Called with the trimmed text, 1 to 2,000 characters. The parent clears the field once stored. */
  sentCount?: number;
  onAdd?: () => void;
  expanded?: boolean;
  members?: Member[];
  onSend: (text: string, targets?: Target[], plain?: string) => void;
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
  sentCount = 0,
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
  const [chips, setChips] = useState<(Target & { before: string })[]>([]);
  const [sheet, open] = useState(false),
    [dismissed, dismiss] = useState(false);
  const [cleared, setCleared] = useState(sentCount);
  if (cleared !== sentCount) {
    setCleared(sentCount);
    setChips([]);
    setCaret(0);
    dismiss(false);
  }
  const trigger = useRef<HTMLButtonElement>(null);
  const token = dismissed ? null : /(?:^|\s)@([^@\n]*)$/u.exec(text.slice(0, caret));
  const query = token?.[1] ?? '';
  const close = () => {
    open(false);
    dismiss(true);
    requestAnimationFrame(() => (sheet ? trigger : input).current?.focus());
  };
  const choose = (target: Target) => {
    const pos = token && !sheet ? caret - query.length - 1 : caret;
    setChips((prev) => [...prev, { ...target, before: text.slice(0, pos) }]);
    setText(text.slice(caret));
    setCaret(0);
    open(false);
    dismiss(true);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(0, 0);
    });
  };
  function remove(index: number) {
    const chip = chips[index];
    if (!chip) return;
    if (index === chips.length - 1) {
      setText(chip.before + text);
      setCaret(chip.before.length);
      requestAnimationFrame(() => {
        input.current?.focus();
        input.current?.setSelectionRange(chip.before.length, chip.before.length);
      });
    }
    setChips(
      chips
        .map((c, j) => (j === index + 1 ? { ...c, before: chip.before + c.before } : c))
        .filter((c) => c !== chip),
    );
  }
  const mixedAll =
    chips.some((c) => c.kind === 'all') &&
    chips.some((c) => c.kind === 'person' || c.kind === 'ai');
  const composed = [...chips.flatMap((c) => [c.before.trim(), `@${c.label}`]), text.trim()]
    .filter(Boolean)
    .join(' ');
  const plain = [...chips.map((c) => c.before), text].join(' ');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (disabled || sending) return;
    const trimmed = composed;
    if (!trimmed) return;
    if (trimmed.length > MESSAGE_MAX_LENGTH) {
      setLengthError(true);
      return;
    }
    setLengthError(false);
    if (chips.length) onSend(trimmed, chips, plain);
    else onSend(trimmed);
  };

  const message = lengthError ? tooLong : (error ?? null);

  return (
    <form
      onSubmit={submit}
      aria-busy={sending}
      className="relative border-t border-line bg-surface px-4 pt-2 pb-[max(env(safe-area-inset-bottom),16px)]"
    >
      <p id={errorId} role="alert" className="empty:hidden mb-2 text-meta text-brand-ink">
        {message}
      </p>
      {mixedAll ? (
        <p role="status" className="mb-2 text-meta text-sub">
          전체 호출 한 번으로 처리돼요.
        </p>
      ) : null}
      {(sheet || token) && !sending && (
        <MentionPicker
          query={sheet ? null : query}
          members={members}
          selected={chips}
          choose={choose}
          close={close}
        />
      )}
      <div className="flex items-end gap-1">
        {onAdd && (
          <button
            type="button"
            aria-label="약속 잡기"
            aria-expanded={expanded}
            onClick={onAdd}
            className="size-11 shrink-0 rounded-full bg-fill text-title font-normal"
          >
            +
          </button>
        )}
        <div className="flex min-h-11 min-w-0 flex-1 items-end gap-1 rounded-[20px] bg-fill px-1 focus-within:ring-2 focus-within:ring-brand-ink">
          <button
            type="button"
            ref={trigger}
            aria-label="멘션"
            aria-haspopup="dialog"
            className="flex size-11 shrink-0 items-center justify-center rounded-full text-title font-semibold text-brand disabled:opacity-50"
            disabled={sending}
            onClick={() => open(true)}
          >
            @
          </button>
          <div className="flex max-h-36 min-w-0 flex-1 flex-wrap items-center gap-1 overflow-y-auto">
            {chips.map((chip, index) => (
              <Fragment key={chip.kind + chip.id}>
                {chip.before && (
                  <input
                    aria-label={`멘션 앞 내용 ${index + 1}`}
                    className="min-h-11 min-w-0 max-w-full bg-transparent px-1 text-base"
                    style={{ width: `${chip.before.length + 1}em` }}
                    value={chip.before}
                    readOnly={sending}
                    onChange={(e) =>
                      setChips(
                        chips.map((c) => (c === chip ? { ...c, before: e.target.value } : c)),
                      )
                    }
                  />
                )}
                <button
                  type="button"
                  disabled={sending}
                  className={`min-h-11 max-w-full break-all px-3 py-1 text-sm ${
                    chip.kind === 'person'
                      ? 'rounded-full bg-brand-soft text-brand-ink'
                      : 'rounded-2xl border border-ai-line bg-ai-surface text-ink'
                  }`}
                  aria-label={`${(chip.kind === 'person' ? '사람 ' : 'AI ') + chip.label} 멘션 삭제`}
                  onClick={() => remove(index)}
                >
                  {chip.kind === 'person' ? null : (
                    <span aria-hidden="true" className="mr-1 text-meta font-semibold text-sub">
                      AI
                    </span>
                  )}
                  @{chip.label} ×
                </button>
              </Fragment>
            ))}
            <input
              ref={input}
              onKeyDown={(e) => {
                if (sending || e.nativeEvent.isComposing) return;
                if (
                  e.key === 'Backspace' &&
                  e.currentTarget.selectionStart === 0 &&
                  e.currentTarget.selectionEnd === 0 &&
                  chips.length
                ) {
                  e.preventDefault();
                  remove(chips.length - 1);
                }
                if (token) {
                  navigate(e, e.currentTarget.form);
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    close();
                  }
                }
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
              aria-label="메시지 입력"
              aria-describedby={message ? errorId : undefined}
              aria-invalid={lengthError || undefined}
              placeholder="메시지 입력"
              value={text}
              readOnly={sending}
              onChange={(e) => {
                dismiss(false);
                setCaret(e.target.selectionStart ?? 0);
                setText(e.target.value);
                if (lengthError && e.target.value.trim().length <= MESSAGE_MAX_LENGTH) {
                  setLengthError(false);
                }
              }}
              enterKeyHint="send"
              className="min-h-11 w-0 min-w-[72px] flex-1 bg-transparent px-2 py-2 text-base text-ink outline-none placeholder:text-sub"
            />
          </div>
        </div>
        <button
          aria-label={sending ? '보내는 중' : '보내기'}
          type="submit"
          disabled={disabled || sending || !composed}
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand font-semibold text-on-brand disabled:bg-fill disabled:text-sub"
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
