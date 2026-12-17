import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { apiFetch } from '../api/http';

const fields = [
  [
    'time',
    '시간',
    { none: '비공개', availability: '가능한 시간과 바쁜 시간만', details: '바쁜 일정 제목까지' },
  ],
  ['location', '출발지', { none: '비공개', station: '출발역 이름' }],
  ['budget', '예산', { none: '비공개', amount: '정확한 금액' }],
  ['food', '음식', { none: '비공개', preferences: '좋아하거나 피하는 음식' }],
] as const;
interface Privacy {
  levels: Record<(typeof fields)[number][0], string>;
  scope: string;
  fullRoomForbidden: boolean;
  canChangePolicy: boolean;
}

export function RoomPrivacySettingsPage() {
  const { roomId } = useParams();
  const room = `/rooms/${encodeURIComponent(roomId ?? '')}`;
  const client = useQueryClient();
  const queryKey = ['privacy', room];
  const query = useQuery({
    queryKey,
    queryFn: () => apiFetch<Privacy>(`${room}/privacy`),
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: ({ path, body }: { path: string; body: object }) =>
      apiFetch<Privacy>(room + path, { method: 'POST', body }),
    onSuccess: (data) => client.setQueryData(queryKey, data),
    onError: () => client.invalidateQueries({ queryKey }),
  });
  return (
    <main className="mx-auto h-full max-w-lg space-y-5 overflow-auto bg-surface px-5 pt-[max(env(safe-area-inset-top),16px)] pb-[max(env(safe-area-inset-bottom),20px)] accent-brand">
      <Link className="inline-flex min-h-11 items-center text-brand-ink" to={room}>
        ← 대화로 돌아가기
      </Link>
      <h1 className="text-2xl font-bold">이 방의 공개 설정</h1>
      {query.data ? (
        <PrivacyForm
          key={room + query.dataUpdatedAt}
          data={query.data}
          pending={save.isPending}
          submit={save.mutate}
        />
      ) : (
        <p>{query.isError ? '설정을 불러오지 못했어요.' : '설정을 불러오는 중이에요.'}</p>
      )}
      {save.isError && <p role="alert">저장하지 못했어요. 설정을 다시 확인해 주세요.</p>}
      {save.isSuccess && <p role="status">저장했어요.</p>}
    </main>
  );
}

function PrivacyForm({
  data,
  pending,
  submit,
}: {
  data: Privacy;
  pending: boolean;
  submit: (request: { path: string; body: object }) => void;
}) {
  const [scope, setScope] = useState(data.scope);
  const [consent, setConsent] = useState(false);
  const activating = scope === 'full_room' && scope !== data.scope;
  const control = 'inline-flex min-h-11 items-center gap-2 pr-4 text-sm';
  return (
    <>
      <form
        aria-label="내 공개 설정"
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || (activating && !consent)) return;
          const form = new FormData(event.currentTarget);
          const levels = Object.fromEntries(fields.map(([key]) => [key, form.get(key)]));
          submit({
            path: '/privacy',
            body: { levels, ...(scope !== data.scope ? { scope, consent } : {}) },
          });
        }}
      >
        <fieldset disabled={pending} className="space-y-4">
          <legend className="mb-3 font-semibold">내 AI가 이 방에 공개할 정보</legend>
          {fields.map(([key, label, options]) => (
            <fieldset key={key} className="min-w-0 border-b border-line pb-2">
              <legend className="font-semibold">{label}</legend>
              {Object.entries(options).map(([value, text]) => (
                <label key={value} className={control}>
                  <input
                    type="radio"
                    name={key}
                    value={value}
                    defaultChecked={data.levels[key] === value}
                  />
                  {text}
                </label>
              ))}
            </fieldset>
          ))}
          <fieldset>
            <legend className="font-semibold">AI 열람 범위</legend>
            {Object.entries({
              mentions: '나와 내 AI를 멘션한 메시지만',
              schedule_signals: '일정 요청·투표·확정, 공지와 멘션',
              full_room: '전체 대화',
            }).map(([value, text]) => (
              <label className="flex min-h-11 items-center gap-2 text-sm" key={value}>
                <input
                  type="radio"
                  name="scope"
                  value={value}
                  checked={scope === value}
                  disabled={value === 'full_room' && data.fullRoomForbidden}
                  onChange={() => {
                    setScope(value);
                    setConsent(false);
                  }}
                />
                {text}
              </label>
            ))}
          </fieldset>
          {data.fullRoomForbidden && <p>이 방은 전체 열람이 금지되어 있어요.</p>}
          {activating && (
            <div className="rounded-lg border border-line p-3">
              <p>저장하면 모든 구성원에게 내 이름과 함께 전체 열람 알림이 가요.</p>
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                내 AI가 전체 대화를 읽는 데 동의해요
              </label>
            </div>
          )}
          <button
            className="min-h-11 w-full rounded-lg bg-brand font-semibold text-on-brand disabled:opacity-50"
            type="submit"
            disabled={activating && !consent}
          >
            저장
          </button>
        </fieldset>
      </form>
      {data.canChangePolicy && (
        <section className="border-t border-line pt-4">
          <h2 className="font-semibold">방 전체에 적용</h2>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              disabled={pending}
              checked={data.fullRoomForbidden}
              onChange={(e) =>
                submit({ path: '/policy', body: { fullRoomForbidden: e.target.checked } })
              }
            />
            전체 열람 금지
          </label>
          <p>금지하면 모두의 기존 동의가 삭제돼요. 해제해도 자동으로 다시 켜지지 않아요.</p>
        </section>
      )}
    </>
  );
}
