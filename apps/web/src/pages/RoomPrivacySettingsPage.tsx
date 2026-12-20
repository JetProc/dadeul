import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useRoomAiAccess, useSetRoomAiAccess } from '../api/agents';
import { apiFetch } from '../api/http';
import {
  FeltCheckbox,
  FeltPanel,
  FeltRadio,
  FeltSegment,
  FeltToast,
} from '../components/FeltControls';
import { Icon } from '../components/Icon';
import { Notice } from '../components/Notice';
import { ReadOnlyBanner } from '../components/ReadOnlyBanner';
import { type AiGateState, useAiGate } from '../features/gate/context';
import { useRoomAiGate } from '../features/gate/use-room-ai-gate';

const fields = [
  ['time', '시간', { none: '비공개', availability: '가능 여부만', details: '제목까지' }],
  ['location', '출발지', { none: '비공개', station: '출발역 이름' }],
  ['budget', '예산', { none: '비공개', amount: '정확한 금액' }],
  ['food', '음식 취향', { none: '비공개', preferences: '좋아·피하는 음식' }],
  ['tastes', '취향', { none: '비공개', preferences: '좋아·피하는 것' }],
  ['routines', '생활 리듬', { none: '비공개', summary: '요일·시간대' }],
  ['remember', '기억해 둘 일', { none: '비공개', shared: '이 방 사람들' }],
] as const;
interface Privacy {
  levels: Partial<Record<(typeof fields)[number][0], string>>;
  scope: string;
  fullRoomForbidden: boolean;
  canChangePolicy: boolean;
}

const LEVEL_ORDER: Record<string, string[]> = {
  time: ['none', 'availability', 'details'],
  location: ['none', 'station'],
  budget: ['none', 'amount'],
  food: ['none', 'preferences'],
  tastes: ['none', 'preferences'],
  routines: ['none', 'summary'],
  remember: ['none', 'shared'],
};
const SCOPE_ORDER = ['mentions', 'schedule_signals', 'full_room'];

function rank(order: string[], value: string | undefined): number {
  const index = order.indexOf(value ?? 'none');
  return Math.max(index, 0);
}

export function RoomPrivacySettingsPage() {
  const { roomId } = useParams();
  const gate = useAiGate();
  if (!roomId) return <RoomPrivacyContent roomId={undefined} gate={gate} />;
  return <RoomPrivacyWithGate roomId={roomId} />;
}

function RoomPrivacyWithGate({ roomId }: { roomId: string }) {
  const gate = useRoomAiGate(roomId);
  return <RoomPrivacyContent roomId={roomId} gate={gate} />;
}

function RoomPrivacyContent({ roomId, gate }: { roomId: string | undefined; gate: AiGateState }) {
  const room = `/rooms/${encodeURIComponent(roomId ?? '')}`;
  const client = useQueryClient();
  const aiAccess = useRoomAiAccess(roomId);
  const setAiAccess = useSetRoomAiAccess(roomId ?? '');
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
    <div className="felt-screen mx-auto flex h-full w-full max-w-[640px] flex-col">
      <header className="felt-strip sticky top-0 z-10 flex min-h-14 items-center gap-1 border-b border-line px-1 pt-[max(env(safe-area-inset-top),4px)] pb-1">
        <Link
          to={room}
          aria-label="대화로 돌아가기"
          className="felt-control felt-round felt-press inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
        >
          <Icon name="chevron-left" size={22} strokeWidth={2.2} />
        </Link>
        <h1 className="min-w-0 flex-1 truncate font-title text-title font-bold text-ink">
          이 방의 공개 설정
        </h1>
      </header>
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {gate.readOnly ? <ReadOnlyBanner /> : null}
        <Link
          className="inline-flex min-h-11 items-center px-4 underline"
          to={`${room}/situation-card`}
        >
          내 사정 카드
        </Link>
        {roomId ? (
          <section
            aria-labelledby="room-ai-access-title"
            className="felt-surface mx-4 mt-2 flex flex-col gap-2 rounded-card border border-line p-4"
          >
            <h2
              id="room-ai-access-title"
              className="font-title text-[20px] leading-tight font-bold text-ink"
            >
              이 방에서 내 AI 허용
            </h2>
            {aiAccess.isPending ? (
              <p role="status" className="text-sm text-sub-chip">
                방의 AI 허용 상태를 불러오는 중이에요.
              </p>
            ) : aiAccess.isError || !aiAccess.data ? (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-2 text-sm text-brand-ink"
              >
                <span>AI 허용 상태를 불러오지 못했어요.</span>
                <button
                  type="button"
                  onClick={() => void aiAccess.refetch()}
                  className="min-h-11 px-2 font-semibold text-brand-ink underline"
                >
                  다시 시도
                </button>
              </div>
            ) : (
              <>
                <label className="flex min-h-11 items-center gap-3 text-base text-ink">
                  <input
                    type="checkbox"
                    checked={aiAccess.data.allowed}
                    disabled={setAiAccess.isPending || (gate.readOnly && !aiAccess.data.allowed)}
                    onChange={(event) => setAiAccess.mutate(event.target.checked)}
                    className="size-5 accent-[var(--color-brand)]"
                  />
                  <span>이 방에서 내 AI 허용</span>
                </label>
                <p className="text-meta text-sub-chip">
                  {aiAccess.data.allowed ? '허용 중' : '허용 안 함'}
                </p>
                {gate.readOnly ? (
                  <p className="text-meta leading-relaxed text-sub-chip">
                    AI 연결이 끊겨 지금은 허용을 끌 수만 있어요. 다시 연결한 뒤 켤 수 있어요.
                  </p>
                ) : null}
                {setAiAccess.isError ? (
                  <p role="alert" className="text-meta text-brand-ink">
                    AI 허용 설정을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.
                  </p>
                ) : null}
              </>
            )}
          </section>
        ) : null}
        {query.data ? (
          <PrivacyForm
            key={room + query.dataUpdatedAt}
            data={query.data}
            pending={save.isPending}
            submit={save.mutate}
            saveFailed={save.isError}
            saved={save.isSuccess}
            readOnly={gate.readOnly}
          />
        ) : (
          <div className="flex-1 px-4 py-4">
            {query.isError ? (
              <Notice
                role="alert"
                title="설정을 불러오지 못했어요."
                body="잠시 후 다시 시도해 주세요."
                action={{ label: '다시 시도', onClick: () => void query.refetch() }}
              />
            ) : (
              <Notice loading title="설정을 불러오는 중이에요." />
            )}
          </div>
        )}
      </main>
    </div>
  );
}

function PrivacyForm({
  data,
  pending,
  submit,
  saveFailed,
  saved,
  readOnly,
}: {
  data: Privacy;
  pending: boolean;
  submit: (request: { path: string; body: object }) => void;
  saveFailed: boolean;
  saved: boolean;
  readOnly: boolean;
}) {
  const [scope, setScope] = useState(data.scope);
  const [consent, setConsent] = useState(false);
  const [levels, setLevels] = useState(data.levels);
  const activating = scope === 'full_room' && scope !== data.scope;
  const widening =
    rank(SCOPE_ORDER, scope) > rank(SCOPE_ORDER, data.scope) ||
    fields.some(
      ([key]) =>
        rank(LEVEL_ORDER[key] ?? [], levels[key]) > rank(LEVEL_ORDER[key] ?? [], data.levels[key]),
    );
  const blocked = readOnly && widening;
  return (
    <div className="flex flex-1 flex-col gap-3 px-4 py-4">
      <FeltPanel className="felt-guard flex items-start gap-3 rounded-card border border-guard-soft p-4">
        <span className="felt-control felt-round flex size-9 shrink-0 items-center justify-center rounded-full text-guard-chip">
          <Icon name="shield" size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-guard-chip">
            비공개 정보는 AI에 전달되지 않아요
          </p>
          <p className="text-meta text-guard-chip">다들이 전송 전에 제외해요.</p>
        </div>
      </FeltPanel>

      <form
        aria-label="내 공개 설정"
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || (activating && !consent) || blocked) return;
          submit({
            path: '/privacy',
            body: { levels, ...(scope !== data.scope ? { scope, consent } : {}) },
          });
        }}
      >
        <fieldset disabled={pending} className="flex min-w-0 flex-col gap-1 border-0 p-0">
          <legend className="px-1 pb-1 font-title text-[20px] leading-tight font-bold text-ink">
            내 AI가 이 방에 공개할 정보
          </legend>
          {fields.map(([key, label, options]) => (
            <fieldset key={key} className="felt-surface min-w-0 rounded-card border border-line">
              <legend className="sr-only">{label}</legend>
              <div className="flex items-baseline justify-between gap-2 border-b border-line px-4 py-2">
                <span className="text-base font-semibold text-ink">{label}</span>
                <span className="text-meta text-brand-ink">
                  {options[(levels[key] ?? 'none') as keyof typeof options] ?? ''}
                </span>
              </div>
              <div className="felt-segmented mx-2 mt-2 mb-2">
                {Object.entries(options).map(([value, text]) => (
                  <FeltSegment
                    key={value}
                    name={key}
                    value={value}
                    label={text}
                    checked={levels[key] === value}
                    onChange={() =>
                      setLevels((old) => ({
                        ...old,
                        [key]: value,
                      }))
                    }
                  />
                ))}
              </div>
            </fieldset>
          ))}
        </fieldset>

        <section aria-labelledby="scope-title" className="flex flex-col gap-2">
          <h2
            id="scope-title"
            className="px-1 font-title text-[20px] leading-tight font-bold text-ink"
          >
            AI 열람 범위
          </h2>
          <div className="felt-surface felt-list overflow-hidden rounded-card border border-line">
            {(
              [
                ['mentions', '나와 내 AI를 멘션한 메시지만', undefined],
                ['schedule_signals', '일정 요청·투표·확정, 공지와 멘션', undefined],
                ['full_room', '전체 대화', '켜면 모든 구성원에게 알림이 가요'],
              ] as const
            ).map(([value, text, hint]) => (
              <FeltRadio
                key={value}
                name="scope"
                value={value}
                label={text}
                description={hint}
                ariaLabel={text}
                checked={scope === value}
                disabled={value === 'full_room' && data.fullRoomForbidden}
                onChange={() => {
                  setScope(value);
                  setConsent(false);
                }}
              />
            ))}
          </div>
        </section>
        {data.fullRoomForbidden && (
          <p className="px-1 text-sm text-sub-chip">이 방은 전체 열람이 금지되어 있어요.</p>
        )}
        {activating && (
          <div className="felt-control felt-card rounded-card border border-line p-4">
            <p className="text-sm text-ink">
              저장하면 모든 구성원에게 내 이름과 함께 전체 열람 알림이 가요.
            </p>
            <FeltCheckbox
              className="mt-1"
              label="내 AI가 전체 대화를 읽는 데 동의해요"
              checked={consent}
              disabled={pending}
              onChange={(e) => setConsent(e.target.checked)}
            />
          </div>
        )}
        {data.canChangePolicy && (
          <section aria-labelledby="policy-title" className="flex flex-col gap-2">
            <h2
              id="policy-title"
              className="px-1 font-title text-[20px] leading-tight font-bold text-ink"
            >
              방 전체에 적용
            </h2>
            <div className="felt-control felt-card rounded-card border border-line px-4 py-3">
              <FeltCheckbox
                label="전체 열람 금지"
                checked={data.fullRoomForbidden}
                disabled={pending || (readOnly && data.fullRoomForbidden)}
                onChange={(e) =>
                  submit({ path: '/policy', body: { fullRoomForbidden: e.target.checked } })
                }
              />
              <p className="mt-1 text-meta text-sub-chip">금지하면 모두의 기존 동의가 삭제돼요.</p>
            </div>
          </section>
        )}
        {readOnly ? (
          <p className="px-1 text-sm leading-relaxed text-sub-chip">
            지금은 공개 범위를 좁히는 방향으로만 바꿀 수 있어요.
          </p>
        ) : null}
        {saveFailed && (
          <FeltToast role="alert" tone="alert" className="mx-1">
            저장하지 못했어요. 설정을 다시 확인해 주세요.
          </FeltToast>
        )}
        {saved && (
          <FeltToast tone="ink" className="mx-1">
            저장했어요.
          </FeltToast>
        )}
        <div className="felt-strip felt-bottom-bar sticky bottom-0 z-10 -mx-4 mt-auto border-t border-line px-4 py-3">
          <button
            className="felt-brand felt-press inline-flex min-h-11 w-full items-center justify-center rounded-md bg-brand px-4 py-2 text-base font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50"
            type="submit"
            disabled={pending || (activating && !consent) || blocked}
          >
            저장
          </button>
        </div>
      </form>
    </div>
  );
}
