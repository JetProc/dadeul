import { ManualSituationCard } from '@dadeul/room-protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMe } from '../api/auth';
import { apiFetch } from '../api/http';
import { Icon } from '../components/Icon';
import { Notice } from '../components/Notice';
import { ReadOnlyBanner } from '../components/ReadOnlyBanner';
import { useAiGate } from '../features/gate/context';

const inputClass = 'min-h-11 w-full rounded-sm border border-line bg-surface px-3 py-2 text-base';
const buttonClass = 'min-h-11 rounded-sm border border-line bg-surface px-4 font-semibold';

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

  return (
    <form onSubmit={submit} onChange={markDirty} className="flex flex-col gap-4">
      <fieldset disabled={pending || readOnly} className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="font-bold">일정</legend>
          {availability.map(({ item: slot, id }, index) => (
            <div className="flex items-center justify-between gap-2" key={id}>
              <span>
                {new Date(slot.start).toLocaleString('ko-KR')} ~{' '}
                {new Date(slot.end).toLocaleString('ko-KR')}
              </span>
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
          <label>
            가능한 시간 시작
            <input name="availableStart" type="datetime-local" className={inputClass} />
          </label>
          <label>
            가능한 시간 끝<input name="availableEnd" type="datetime-local" className={inputClass} />
          </label>
        </fieldset>
        {textFields.map(([name, label, values]) => (
          <label key={name} className="flex flex-col gap-1">
            <span className="font-bold">{label}</span>
            <textarea
              className={inputClass}
              name={name}
              defaultValue={values?.join('\n')}
              placeholder="한 줄에 하나씩 적어 주세요"
              rows={2}
            />
          </label>
        ))}
        <fieldset className="flex flex-col gap-2">
          <legend className="font-bold">생활 리듬</legend>
          {routines.map(({ item: routine, id }, index) => (
            <div className="flex items-center justify-between gap-2" key={id}>
              <span>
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
          <label>
            리듬 이름
            <input name="routineLabel" maxLength={100} className={inputClass} />
          </label>
          <label>
            리듬 시작
            <input name="routineStart" type="time" className={inputClass} />
          </label>
          <label>
            리듬 끝<input name="routineEnd" type="time" className={inputClass} />
          </label>
        </fieldset>
      </fieldset>
      <div className="felt-strip sticky bottom-0 z-10 -mx-4 flex gap-2 border-t border-line px-4 py-3">
        <button className="primary-button flex-1" type="submit" disabled={pending || readOnly}>
          저장
        </button>
        {card && (
          <button className={buttonClass} type="button" disabled={pending} onClick={remove}>
            카드 지우기
          </button>
        )}
      </div>
      {error && <p role="alert">항목과 시작·끝 시간을 다시 확인해 주세요.</p>}
    </form>
  );
}

export function SituationCardPage() {
  const { roomId } = useParams();
  const { data: owner } = useMe();
  const gate = useAiGate();
  if (!roomId || !owner) return null;
  return (
    <SituationCardWorkspace
      key={JSON.stringify([owner.id, roomId])}
      ownerId={owner.id}
      roomId={roomId}
      readOnly={gate.readOnly || owner.aiGate?.connected === false}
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
    <div className="felt-screen mx-auto flex h-full w-full max-w-shell flex-col text-ink">
      <header className="felt-strip flex min-h-14 items-center gap-1 border-b border-line px-1">
        <Link
          className="felt-control felt-round inline-flex size-11 items-center justify-center"
          to={room}
          aria-label="대화로 돌아가기"
        >
          <Icon name="chevron-left" size={22} />
        </Link>
        <h1 className="font-title text-title">내 사정 카드</h1>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto px-4 pt-2">
        {readOnly ? <ReadOnlyBanner /> : null}
        <Link className="inline-flex min-h-11 items-center underline" to={`${room}/privacy`}>
          이 방의 공개 설정
        </Link>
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
        {update.isError && <p role="alert">카드 변경을 저장하지 못했어요.</p>}
        {update.isSuccess && <p role="status">변경을 저장했어요.</p>}
      </main>
    </div>
  );
}
