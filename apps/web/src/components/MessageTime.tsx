const clock = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
const calendar = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  weekday: 'long',
});

export function MessageTime({ sentAt }: { sentAt: string }) {
  const at = new Date(sentAt);
  if (!Number.isFinite(at.getTime())) return null;
  return (
    <time
      dateTime={sentAt}
      className="mb-0.5 flex-none text-[11px] leading-4 whitespace-nowrap text-sub-chip tabular-nums"
    >
      {clock.format(at)}
    </time>
  );
}

export function DayDivider({ sentAt, previous }: { sentAt: string; previous?: string }) {
  const at = new Date(sentAt);
  if (
    !Number.isFinite(at.getTime()) ||
    (previous && new Date(previous).toDateString() === at.toDateString())
  )
    return null;
  return (
    <p className="my-2 flex justify-center">
      <time
        dateTime={sentAt}
        className="day-divider rounded-full bg-fill px-3 py-1 text-meta text-sub-chip tabular-nums"
      >
        {calendar.format(at)}
      </time>
    </p>
  );
}
