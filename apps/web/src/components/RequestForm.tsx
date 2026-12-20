import { CreateRequestInput } from '@dadeul/room-protocol';
import { type FormEvent, useId, useState } from 'react';
import { useRoomApi } from '../api';
import { FeltCheckbox, FeltInput, FeltSelect } from './FeltControls';

const DURATIONS = [60, 90, 120, 180] as const;

function today(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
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
    setError(null);
    setPending(true);
    api.createRequest(roomId, parsed.data).then(
      () => {
        setPending(false);
        onDone();
      },
      () => {
        setPending(false);
        setError('요청을 만들지 못했어요. 날짜 범위는 31일까지예요.');
      },
    );
  };

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label="약속 잡기"
      className="felt-surface grid max-h-[60dvh] grid-cols-2 gap-3 overflow-y-auto border-b border-line px-4 py-4 text-meta"
    >
      <label htmlFor={ids.title} className="col-span-2 text-sub">
        무엇을 할까요
      </label>
      <FeltInput
        id={ids.title}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="예: 송년회"
        className="col-span-2 placeholder:text-sub-chip"
      />
      <label htmlFor={ids.from} className="text-sub">
        시작 날짜
      </label>
      <label htmlFor={ids.to} className="text-sub">
        끝 날짜
      </label>
      <FeltInput id={ids.from} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
      <FeltInput id={ids.to} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      <label htmlFor={ids.len} className="text-sub">
        길이
      </label>
      <span aria-hidden />
      <FeltSelect
        id={ids.len}
        value={duration}
        onChange={(e) => setDuration(Number(e.target.value))}
      >
        {DURATIONS.map((m) => (
          <option key={m} value={m}>
            {m % 60 ? `${Math.floor(m / 60)}시간 30분` : `${m / 60}시간`}
          </option>
        ))}
      </FeltSelect>
      <div className="col-span-2">
        <FeltCheckbox
          id={ids.win}
          label="저녁(18–23시)만"
          checked={evening}
          onChange={(e) => setEvening(e.target.checked)}
        />
      </div>
      {readOnly ? (
        <p className="col-span-2 text-meta text-brand-ink" role="status">
          AI 연결이 끊겨 지금은 약속을 만들 수 없어요.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="col-span-2 text-meta text-brand-ink">
          {error}
        </p>
      ) : null}
      <div className="col-span-2 flex justify-end gap-2">
        <button
          type="button"
          onClick={onDone}
          className="felt-control felt-press min-h-11 px-3 text-sm text-sub-chip"
        >
          취소
        </button>
        <button
          type="submit"
          disabled={pending}
          className="felt-brand felt-press min-h-11 rounded-md bg-brand px-4 font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50"
        >
          {pending ? '후보를 찾는 중' : '후보 찾기'}
        </button>
      </div>
    </form>
  );
}
