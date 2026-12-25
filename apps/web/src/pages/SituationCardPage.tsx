import { ManualSituationCard } from '@dadeul/room-protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useParams } from 'react-router';
import { useMe } from '../api/auth';
import { apiFetch } from '../api/http';
import { BackLink } from '../components/BackLink';
import { Notice } from '../components/Notice';
import { ReadOnlyBanner } from '../components/ReadOnlyBanner';
import { SettingsLink } from '../components/SettingsLink';
import { useRoomAiGate } from '../features/gate/use-room-ai-gate';
import { usePageTitle } from './RootLayout';

const focus =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink';
const inputClass =
  'felt-input mt-1 min-h-12 w-full rounded-action px-3 py-2 text-base text-ink placeholder:text-sub-chip';
const buttonClass = `felt-control felt-press felt-compact inline-flex shrink-0 items-center justify-center bg-surface px-4 text-sm font-semibold text-ink hover:bg-fill disabled:opacity-50 ${focus}`;
const sectionClass = 'felt-surface flex flex-col gap-3 rounded-card border border-line p-4';
const legendClass = 'float-left mb-1 w-full text-base font-semibold text-ink';
const labelClass = 'flex flex-col text-sm font-semibold text-sub';

function lines(form: FormData, name: string) {
  return String(form.get(name) ?? '')
    .split('\n')
    .map((value) => value.trim())
    .filter(Boolean);
}

interface CardView {
  card: ManualSituationCard | null;
}

function SituationCardForm({
  card,
  pending,
  markDirty,
  save,
  remove,
  readOnly,
}: {
  card: ManualSituationCard | null;
  pending: boolean;
  markDirty: () => void;
  save: (card: ManualSituationCard) => void;
  remove: () => void;
  readOnly: boolean;
}) {
  const [error, setError] = useState(false);
  const [availability, setAvailability] = useState(() =>
    (card?.availability ?? []).map((item, id) => ({ item, id })),
  );
  const [routines, setRoutines] = useState(() =>
    (card?.routines ?? []).map((item, id) => ({ item, id })),
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const availableStart = String(form.get('availableStart') ?? '');
    const availableEnd = String(form.get('availableEnd') ?? '');
    const routineStart = String(form.get('routineStart') ?? '');
    const routineEnd = String(form.get('routineEnd') ?? '');
    if (
      Boolean(availableStart) !== Boolean(availableEnd) ||
      Boolean(routineStart) !== Boolean(routineEnd)
    ) {
      setError(true);
      return;
    }
    const avoid = lines(form, 'avoid');
    const foodLike = lines(form, 'foodLike');
    const taste = lines(form, 'taste');
    const dislike = lines(form, 'dislike');
    const remembered = lines(form, 'remember').map(
      (text) => card?.remember?.find((item) => item.text === text) ?? { text },
    );
    const parsed = ManualSituationCard.safeParse({
      availability:
        availableStart && availableEnd
          ? [
              ...availability.map(({ item }) => item),
              {
                start: new Date(availableStart).toISOString(),
                end: new Date(availableEnd).toISOString(),
                status: 'free',
              },
            ]
          : availability.map(({ item }) => item),
      busy_reasons: card?.busy_reasons,
      food: avoid.length || foodLike.length ? { avoid, like: foodLike } : undefined,
      tastes: taste.length || dislike.length ? { like: taste, dislike } : undefined,
      routines:
        routineStart && routineEnd
          ? [
              ...routines.map(({ item }) => item),
              {
                start: routineStart,
                end: routineEnd,
                label: String(form.get('routineLabel') ?? '').trim() || undefined,
              },
            ]
          : routines.map(({ item }) => item),
      remember: remembered,
    });
    setError(!parsed.success);
    if (parsed.success) save(parsed.data);
  }

  const textFields = [
    ['avoid', '먹지 못하는 음식', card?.food?.avoid],
    ['foodLike', '좋아하는 음식', card?.food?.like],
    ['taste', '좋아하는 것', card?.tastes?.like],
    ['dislike', '피하는 것', card?.tastes?.dislike],
    ['remember', '기억해 둘 일', card?.remember?.map((item) => item.text)],
  ] as const;

  const textField = ([name, label, values]: (typeof textFields)[number]) => (
    <label key={name} className={labelClass}>
      {label}
      <textarea
        className={`${inputClass} resize-none`}
        name={name}
        defaultValue={values?.join('\n')}
        placeholder="한 줄에 하나씩 적어 주세요"
        rows={2}
      />
    </label>
  );

  return (
    <form onSubmit={submit} onChange={markDirty} className="flex flex-col gap-4">
      <fieldset disabled={pending || readOnly} className="flex flex-col gap-4">
        <fieldset className={sectionClass}>
          <legend className={legendClass}>일정</legend>
          {availability.map(({ item: slot, id }, index) => (
            <div className="flex items-center justify-between gap-2" key={id}>
              <span className="text-sm text-ink">{slotLabel(slot.start, slot.end)}</span>
              <button
                className={buttonClass}
                type="button"
                aria-label={`일정 ${index + 1} 지우기`}
                onClick={() => {
                  markDirty();
                  setAvailability((slots) => slots.filter((entry) => entry.id !== id));
                }}
              >
                지우기
              </button>
            </div>
          ))}
          <label className={labelClass}>
            가능한 시간 시작
            <input name="availableStart" type="datetime-local" className={inputClass} />
          </label>
          <label className={labelClass}>
            가능한 시간 끝
            <input name="availableEnd" type="datetime-local" className={inputClass} />
          </label>
        </fieldset>
        <fieldset className={sectionClass}>
          <legend className={legendClass}>음식</legend>
          {textFields.slice(0, 2).map(textField)}
        </fieldset>
        <fieldset className={sectionClass}>
          <legend className={legendClass}>취향</legend>
          {textFields.slice(2, 4).map(textField)}
        </fieldset>
        <section className={sectionClass}>{textFields.slice(4).map(textField)}</section>
        <fieldset className={sectionClass}>
          <legend className={legendClass}>생활 리듬</legend>
          {routines.map(({ item: routine, id }, index) => (
            <div className="flex items-center justify-between gap-2" key={id}>
              <span className="text-sm text-ink">
                {routine.label} {routine.start} ~ {routine.end}
              </span>
              <button
                className={buttonClass}
                type="button"
                aria-label={`생활 리듬 ${index + 1} 지우기`}
                onClick={() => {
                  markDirty();
                  setRoutines((items) => items.filter((entry) => entry.id !== id));
                }}
              >
                지우기
              </button>
            </div>
          ))}
          <label className={labelClass}>
            리듬 이름
            <input name="routineLabel" maxLength={100} className={inputClass} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className={labelClass}>
              리듬 시작
              <input name="routineStart" type="time" className={inputClass} />
            </label>
            <label className={labelClass}>
              리듬 끝
              <input name="routineEnd" type="time" className={inputClass} />
            </label>
          </div>
        </fieldset>
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-brand-ink">
          항목과 시작, 끝 시간을 다시 확인해 주세요.
        </p>
      )}
      <div className="felt-strip sticky bottom-0 z-10 -mx-4 flex gap-2 border-t border-line px-4 pt-3 pb-[max(env(safe-area-inset-bottom),12px)]">
        {card && (
          <button
            className={`felt-control felt-press inline-flex min-h-12 flex-1 items-center justify-center rounded-action bg-surface px-4 text-base font-semibold text-brand-ink hover:bg-fill disabled:opacity-50 ${focus}`}
            type="button"
            disabled={pending}
            onClick={remove}
          >
            카드 지우기
          </button>
        )}
        <button className="primary-button flex-1" type="submit" disabled={pending || readOnly}>
          저장
        </button>
      </div>
    </form>
  );
}

const slotDay = new Intl.DateTimeFormat('ko-KR', {
  month: 'long',
  day: 'numeric',
  weekday: 'short',
  hour: 'numeric',
  minute: '2-digit',
});
const slotClock = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
const sameDay = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'short' });

/** `12월 26일 (토) 오후 2:00 ~ 오후 6:00`: day and minute like the vote card, no seconds (N4). */
function slotLabel(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  const until =
    sameDay.format(start) === sameDay.format(end) ? slotClock.format(end) : slotDay.format(end);
  return `${slotDay.format(start)} ~ ${until}`;
}

export function SituationCardPage() {
  usePageTitle('내 사정 카드');
  const { roomId } = useParams();
  const { data: owner } = useMe();
  const gate = useRoomAiGate(roomId);
  if (!roomId || !owner) return null;
  return (
    <SituationCardWorkspace
      key={JSON.stringify([owner.id, roomId])}
      ownerId={owner.id}
      roomId={roomId}
      readOnly={gate.readOnly}
    />
  );
}

function SituationCardWorkspace({
  ownerId,
  roomId,
  readOnly,
}: {
  ownerId: string;
  roomId: string;
  readOnly: boolean;
}) {
  const room = `/rooms/${encodeURIComponent(roomId)}`;
  const path = `${room}/cards/mine`;
  const client = useQueryClient();
  const queryKey = ['situation-card', ownerId, path];
  const query = useQuery({ queryKey, queryFn: () => apiFetch<CardView>(path), gcTime: 0 });
  const [draftBase, setDraftBase] = useState<{
    card: ManualSituationCard | null;
    loadedAt: number;
  } | null>(null);
  const update = useMutation({
    mutationFn: (card: ManualSituationCard | null) =>
      apiFetch<void>(path, card ? { method: 'PUT', body: card } : { method: 'DELETE' }),
    onSuccess: async (_, card) => {
      client.setQueryData<CardView>(queryKey, { card });
      await client.invalidateQueries({ queryKey });
      setDraftBase(null);
    },
  });

  return (
    <div className="felt-screen mx-auto flex h-full w-full max-w-[640px] flex-col text-ink">
      <header className="felt-strip sticky top-0 z-10 flex min-h-14 items-center gap-1 border-b border-line px-1 pt-[max(env(safe-area-inset-top),4px)] pb-1">
        <BackLink to={room} label="대화로 돌아가기" />
        <h1 className="min-w-0 flex-1 truncate text-headline leading-tight font-semibold text-ink">
          내 사정 카드
        </h1>
      </header>
      <main className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-3">
        {readOnly ? <ReadOnlyBanner /> : null}
        <SettingsLink to={`${room}/privacy`} label="이 방의 공개 설정" />
        {query.data ? (
          <SituationCardForm
            key={draftBase?.loadedAt ?? query.dataUpdatedAt}
            card={draftBase ? draftBase.card : query.data.card}
            pending={update.isPending}
            markDirty={() => {
              const data = query.data;
              if (data)
                setDraftBase(
                  (current) => current ?? { card: data.card, loadedAt: query.dataUpdatedAt },
                );
            }}
            save={(card) => update.mutate(card)}
            remove={() => update.mutate(null)}
            readOnly={readOnly}
          />
        ) : query.isError ? (
          <Notice
            role="alert"
            title="카드를 불러오지 못했어요."
            action={{ label: '다시 시도', onClick: () => void query.refetch() }}
          />
        ) : (
          <Notice loading title="카드를 불러오는 중이에요." />
        )}
        {update.isError && (
          <p role="alert" className="text-sm text-brand-ink">
            카드 변경을 저장하지 못했어요.
          </p>
        )}
        {update.isSuccess && (
          <p role="status" className="text-sm text-guard">
            변경을 저장했어요.
          </p>
        )}
      </main>
    </div>
  );
}
