import { CreateRequestInput } from '@dadeul/room-protocol';
import { type FormEvent, useId, useState } from 'react';
import { useRoomApi } from '../api';
import { ActionSheet } from './ActionSheet';
import { FeltInput, FeltSegment } from './FeltControls';

const DURATIONS = [60, 90, 120, 180] as const;

function today(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The simple scheduling request form (spec 017 US1.1): a title, a date range, a length and an
 * optional evening window, in the browser's time zone. Free text parsing comes later (#7).
 */
export function RequestForm({
  roomId,
  onDone,
  readOnly = false,
}: {
  roomId: string;
  onDone: () => void;
  readOnly?: boolean;
}) {
  const api = useRoomApi();
  const ids = { title: useId(), from: useId(), to: useId(), len: useId(), win: useId() };
  const [title, setTitle] = useState('');
  const [from, setFrom] = useState(today(1));
  const [to, setTo] = useState(today(7));
  const [duration, setDuration] = useState<number>(120);
  const [evening, setEvening] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending || readOnly) return;
    const parsed = CreateRequestInput.safeParse({
      title,
      date_from: from,
      date_to: to,
      duration_minutes: duration,
      ...(evening ? { window: { start: '18:00', end: '23:00' } } : {}),
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    if (!parsed.success || from > to) {
      setError('제목과 날짜를 확인해 주세요.');
      return;
    }
    if (Date.parse(to) - Date.parse(from) >= 31 * 86_400_000) {
      setError('날짜 범위는 31일 이내로 선택해 주세요.');
      return;
    }
    setError(null);
    setPending(true);
    api.createRequest(roomId, parsed.data).then(
      () => {
        setPending(false);
        onDone();
      },
      () => {
        setPending(false);
        setError('후보를 찾지 못했어요. 잠시 후 다시 시도해 주세요.');
      },
    );
  };

  return (
    <ActionSheet title="약속 잡기" focusTitle busy={pending} onDismiss={onDone}>
      <form
        onSubmit={submit}
        noValidate
        aria-label="약속 잡기"
        className="schedule-form text-ink"
        onChange={() => setError(null)}
      >
        <fieldset disabled={pending} className="min-w-0">
          <label htmlFor={ids.title} className="mb-2 block text-sm font-semibold">
            무엇을 할까요
          </label>
          <FeltInput
            id={ids.title}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={60}
            placeholder="예: 서울숲 산책"
            enterKeyHint="done"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
          />
          <div className="my-3 divide-y divide-line [@media(max-height:620px)]:my-1">
            <label htmlFor={ids.from} className="schedule-date">
              시작 날짜
              <input
                id={ids.from}
                type="date"
                value={from}
                onChange={(e) => {
                  const date = e.target.value;
                  setFrom(date);
                  if (date > to) setTo(date);
                }}
              />
            </label>
            <label htmlFor={ids.to} className="schedule-date">
              끝 날짜
              <input
                id={ids.to}
                type="date"
                min={from}
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
          </div>
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">소요 시간</legend>
            <div className="flex gap-1 rounded-action bg-fill p-1">
              {DURATIONS.map((m) => (
                <FeltSegment
                  key={m}
                  name={ids.len}
                  value={String(m)}
                  label={m === 90 ? '90분' : `${m / 60}시간`}
                  checked={duration === m}
                  onChange={() => setDuration(m)}
                />
              ))}
            </div>
          </fieldset>
          <label
            htmlFor={ids.win}
            className="mt-2 flex min-h-12 cursor-pointer items-center justify-between gap-2 text-sm font-medium"
          >
            <span>
              저녁 시간만 <span className="text-sub-chip">18:00–23:00</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-checked={evening}
              id={ids.win}
              checked={evening}
              onChange={(e) => setEvening(e.target.checked)}
              className="peer sr-only"
            />
            <span
              aria-hidden
              className="h-7 w-12 shrink-0 rounded-full bg-stitch p-1 transition-colors peer-checked:bg-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-ink after:block after:size-5 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-5 motion-reduce:after:transition-none"
            />
          </label>
        </fieldset>
        {readOnly ? (
          <p className="mt-2 text-footnote text-brand-ink" role="status">
            AI 연결이 끊겨 지금은 약속을 만들 수 없어요.
          </p>
        ) : null}
        {error && (
          <p role="alert" className="mt-2 text-sm text-brand-ink">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={pending || !title.trim()}
          className="felt-brand felt-press mt-3 min-h-12 w-full font-semibold"
        >
          {pending ? '후보를 찾는 중' : '후보 찾기'}
        </button>
      </form>
    </ActionSheet>
  );
}
