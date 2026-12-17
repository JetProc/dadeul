import { CreateRequestInput } from '@dadeul/room-protocol';
import { type FormEvent, useId, useState } from 'react';
import { useRoomApi } from '../api';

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
export function RequestForm({ roomId, onDone }: { roomId: string; onDone: () => void }) {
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
    if (pending) return;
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

  const field = 'min-h-11 min-w-0 rounded-xl border border-line bg-bg px-3 text-base';
  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label="약속 잡기"
      className="grid max-h-[60dvh] grid-cols-2 gap-2 overflow-y-auto border-b border-line bg-surface px-4 py-3 text-meta"
    >
      <label htmlFor={ids.title} className="col-span-2 text-sub">
        무엇을 할까요
      </label>
      <input
        id={ids.title}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="예: 송년회"
        className={`col-span-2 placeholder:text-sub ${field}`}
      />
      <label htmlFor={ids.from} className="text-sub">
        시작 날짜
      </label>
      <label htmlFor={ids.to} className="text-sub">
        끝 날짜
      </label>
      <input
        id={ids.from}
        type="date"
        value={from}
        onChange={(e) => setFrom(e.target.value)}
        className={field}
      />
      <input
        id={ids.to}
        type="date"
        value={to}
        onChange={(e) => setTo(e.target.value)}
        className={field}
      />
      <label htmlFor={ids.len} className="text-sub">
        길이
      </label>
      <span aria-hidden />
      <select
        id={ids.len}
        value={duration}
        onChange={(e) => setDuration(Number(e.target.value))}
        className={field}
      >
        {DURATIONS.map((m) => (
          <option key={m} value={m}>
            {m % 60 ? `${Math.floor(m / 60)}시간 30분` : `${m / 60}시간`}
          </option>
        ))}
      </select>
      <label htmlFor={ids.win} className="flex min-h-11 items-center gap-2 text-sm">
        <input
          id={ids.win}
          type="checkbox"
          className="size-5 shrink-0 accent-brand"
          checked={evening}
          onChange={(e) => setEvening(e.target.checked)}
        />
        저녁(18–23시)만
      </label>
      {error ? (
        <p role="alert" className="col-span-2 text-meta text-brand-ink">
          {error}
        </p>
      ) : null}
      <div className="col-span-2 flex justify-end gap-2">
        <button type="button" onClick={onDone} className="min-h-11 px-3 text-sm text-sub">
          취소
        </button>
        <button
          type="submit"
          disabled={pending}
          className="min-h-11 rounded-lg bg-brand-ink px-4 font-semibold text-on-brand disabled:opacity-50"
        >
          {pending ? '후보를 찾는 중' : '후보 찾기'}
        </button>
      </div>
    </form>
  );
}
