const clock = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
const calendar = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  weekday: 'short',
});

export function MessageTime({ sentAt }: { sentAt: string }) {
  const at = new Date(sentAt);
  if (!Number.isFinite(at.getTime())) return null;
  return (
    <time
      dateTime={sentAt}
      className="mb-1 flex-none whitespace-nowrap text-meta tabular-nums text-sub"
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
    <p className="my-3 flex items-center gap-3 text-meta text-sub before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
      <time dateTime={sentAt}>{calendar.format(at)}</time>
    </p>
  );
}
