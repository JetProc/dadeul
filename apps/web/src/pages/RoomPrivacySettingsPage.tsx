import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router';
import { useRoomAiAccess, useSetRoomAiAccess } from '../api/agents';
import { ApiError, apiFetch } from '../api/http';
import { BackLink } from '../components/BackLink';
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
import { SettingsLink } from '../components/SettingsLink';
import { DisclosurePreview } from '../features/disclosure/DisclosurePreview';
import {
  type DisclosureItem,
  disclosureFields,
  editedLevels,
  levelRank,
  type Privacy,
  privacyKey,
  sharedMemoryFields,
  sharedMemoryOptions,
} from '../features/disclosure/fields';
import { OwnerContextPreview } from '../features/disclosure/OwnerContextPreview';
import {
  ownerContextKey,
  useConfirmOwnerContext,
  useOwnerContext,
} from '../features/disclosure/use-owner-context';
import { type AiGateState, useAiGate } from '../features/gate/context';
import { useRoomAiGate } from '../features/gate/use-room-ai-gate';
import { usePageTitle } from './RootLayout';

const SCOPE_ORDER = ['mentions', 'schedule_signals', 'full_room'];

function rank(order: string[], value: string | undefined): number {
  const index = order.indexOf(value ?? 'none');
  return Math.max(index, 0);
}

export function RoomPrivacySettingsPage() {
  usePageTitle('이 방의 공개 설정');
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
  const ownerContext = useOwnerContext(roomId);
  const confirmOwnerContext = useConfirmOwnerContext(roomId ?? '');
  const queryKey = privacyKey(roomId);
  const query = useQuery({
    queryKey,
    queryFn: () => apiFetch<Privacy>(`${room}/privacy`),
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: ({ path, body }: { path: string; body: object }) =>
      apiFetch<Privacy>(room + path, { method: 'POST', body }),
    onSuccess: (data) => {
      client.setQueryData(queryKey, data);
      // What it said about the old levels may no longer be true.
      confirmOwnerContext.reset();
      void client.invalidateQueries({ queryKey: [...queryKey, 'preview'] });
      void client.invalidateQueries({ queryKey: ownerContextKey(roomId) });
    },
    onError: (error) =>
      error instanceof ApiError && error.status === 409
        ? client.resetQueries({ queryKey })
        : client.invalidateQueries({ queryKey }),
  });
  return (
    <div className="felt-screen mx-auto flex h-full w-full max-w-[640px] flex-col">
      <header className="felt-strip sticky top-0 z-10 flex min-h-14 items-center gap-1 border-b border-line px-1 pt-[max(env(safe-area-inset-top),4px)] pb-1">
        <BackLink to={room} label="대화로 돌아가기" />
        <h1 className="min-w-0 flex-1 truncate text-headline leading-tight font-semibold text-ink">
          이 방의 공개 설정
        </h1>
      </header>
      <main className="disclosure-page flex min-h-0 flex-1 flex-col overflow-y-auto">
        {gate.readOnly ? <ReadOnlyBanner /> : null}
        <div className="mx-4 mt-3">
          <SettingsLink to={`${room}/situation-card`} label="내 사정 카드" />
        </div>
        {roomId ? (
          <section
            aria-labelledby="room-ai-access-title"
            className="felt-surface mx-4 mt-3 flex flex-col gap-2 rounded-card border border-line p-4"
          >
            <h2 id="room-ai-access-title" className="text-sm font-semibold text-sub-chip">
              내 AI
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
                  className="felt-control felt-press felt-compact inline-flex items-center justify-center bg-surface px-4 text-sm font-semibold text-ink hover:bg-fill"
                >
                  다시 시도
                </button>
              </div>
            ) : (
              <>
                <label className="flex min-h-12 items-center gap-3 text-base font-semibold text-ink">
                  <input
                    type="checkbox"
                    checked={aiAccess.data.allowed}
                    disabled={setAiAccess.isPending || (gate.readOnly && !aiAccess.data.allowed)}
                    onChange={(event) =>
                      setAiAccess.mutate(event.target.checked, {
                        onSuccess: () =>
                          client.invalidateQueries({ queryKey: ownerContextKey(roomId) }),
                      })
                    }
                    className="size-5 accent-[var(--color-brand)]"
                  />
                  <span className="min-w-0 flex-1">이 방에서 내 AI 허용</span>
                  <span
                    aria-hidden="true"
                    className={`room-tag shrink-0 ${aiAccess.data.allowed ? 'room-tag-ai' : ''}`}
                  >
                    {aiAccess.data.allowed ? '허용 중' : '허용 안 함'}
                  </span>
                </label>
                <p className="text-footnote leading-relaxed text-sub-chip">
                  끄면 기다리던 질문은 끝나요. 다시 켜면 그때부터 온 질문만 받고, 이전 질문은 AI가
                  읽지도 않아요.
                </p>
                {gate.readOnly ? (
                  <p className="text-footnote leading-relaxed text-sub-chip">
                    AI 연결이 끊겨 지금은 허용을 끌 수만 있어요. 다시 연결한 뒤 켤 수 있어요.
                  </p>
                ) : null}
                {setAiAccess.isError ? (
                  <p role="alert" className="text-footnote text-brand-ink">
                    AI 허용 설정을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.
                  </p>
                ) : null}
              </>
            )}
          </section>
        ) : null}
        {roomId ? (
          <OwnerContextPreview
            query={ownerContext}
            confirm={confirmOwnerContext}
            readOnly={gate.readOnly}
          />
        ) : null}
        {query.data ? (
          <PrivacyForm
            key={room + query.dataUpdatedAt}
            roomId={roomId}
            data={query.data}
            pending={save.isPending}
            submit={save.mutate}
            saveFailed={save.isError}
            saved={save.isSuccess}
            readOnly={gate.readOnly}
            sharedMemories={Boolean(ownerContext.data)}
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
  roomId,
  data,
  pending,
  submit,
  saveFailed,
  saved,
  readOnly,
  sharedMemories,
}: {
  roomId: string | undefined;
  data: Privacy;
  pending: boolean;
  submit: (request: { path: string; body: object }) => void;
  saveFailed: boolean;
  saved: boolean;
  readOnly: boolean;
  /** True only when the server lets the owner's AI read shared memories (spec 040 US11). */
  sharedMemories: boolean;
}) {
  const [scope, setScope] = useState(data.scope);
  const [consent, setConsent] = useState(false);
  const [levels, setLevels] = useState(data.levels);
  const [latest, setLatest] = useState<DisclosureItem | null>(null);
  const activating = scope === 'full_room' && scope !== data.scope;
  const widening =
    rank(SCOPE_ORDER, scope) > rank(SCOPE_ORDER, data.scope) ||
    disclosureFields.some(
      ([key]) => levelRank(key, levels[key]) > levelRank(key, data.levels[key]),
    ) ||
    (sharedMemories &&
      sharedMemoryFields.some(
        ([key]) => levels[key] === 'shared' && data.levels[key] !== 'shared',
      ));
  const edits = editedLevels(data.levels, levels, sharedMemories);
  const blocked = (readOnly && widening) || (!edits && scope === data.scope);
  return (
    <div className="flex flex-1 flex-col gap-3 px-4 py-4">
      {roomId ? (
        <DisclosurePreview roomId={roomId} saved={data.levels} chosen={levels} latest={latest} />
      ) : null}
      <FeltPanel className="felt-guard flex items-start gap-3 rounded-card border border-guard-soft p-4">
        <span className="felt-control felt-round flex size-9 shrink-0 items-center justify-center rounded-full text-guard-chip">
          <Icon name="shield" size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-guard-chip">
            비공개 정보는 AI에 전달되지 않아요
          </p>
          <p className="text-footnote text-guard-chip">다들이 전송 전에 제외해요.</p>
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
            body: {
              ...edits,
              ...(scope !== data.scope
                ? { scope, expectedScope: data.scope, ...(activating ? { consent } : {}) }
                : {}),
            },
          });
        }}
      >
        <fieldset disabled={pending} className="flex min-w-0 flex-col gap-1 border-0 p-0">
          <legend className="px-1 pb-1 text-headline leading-tight font-semibold text-ink">
            내 AI가 이 방에 공개할 정보
          </legend>
          <div className="felt-surface flex flex-col divide-y divide-line rounded-card border border-line">
            {disclosureFields.map(([key, label, options]) => (
              <fieldset key={key} className="min-w-0 px-3 pt-3 pb-3">
                <legend className="float-left w-full px-1 pb-2 text-base font-semibold text-ink">
                  {label}
                </legend>
                <div className="felt-segmented clear-both">
                  {Object.entries(options).map(([value, text]) => (
                    <FeltSegment
                      key={value}
                      name={key}
                      value={value}
                      label={text}
                      checked={levels[key] === value}
                      onChange={() => {
                        setLatest(key);
                        setLevels((old) => ({ ...old, [key]: value }));
                      }}
                    />
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        </fieldset>

        {sharedMemories ? (
          <fieldset disabled={pending} className="flex min-w-0 flex-col gap-1 border-0 p-0">
            <legend className="px-1 pb-1 text-headline leading-tight font-semibold text-ink">
              내 AI가 읽을 공유한 기억
            </legend>
            <p className="px-1 pb-1 text-footnote break-keep text-sub-chip">
              내가 이 방에 공유한 기억만 읽어요. 먹는 것과 시간은 위의 음식 취향과 시간 설정을
              따라요.
            </p>
            <div className="felt-surface flex flex-col divide-y divide-line rounded-card border border-line">
              {sharedMemoryFields.map(([key, label]) => (
                <fieldset key={key} className="min-w-0 px-3 pt-3 pb-3">
                  <legend className="float-left w-full px-1 pb-2 text-base font-semibold text-ink">
                    {label}
                  </legend>
                  <div className="felt-segmented clear-both">
                    {Object.entries(sharedMemoryOptions).map(([value, text]) => (
                      <FeltSegment
                        key={value}
                        name={key}
                        value={value}
                        label={text}
                        checked={(levels[key] ?? 'none') === value}
                        onChange={() => setLevels((old) => ({ ...old, [key]: value }))}
                      />
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
          </fieldset>
        ) : null}

        <section aria-labelledby="scope-title" className="flex flex-col gap-2">
          <h2 id="scope-title" className="px-1 text-headline leading-tight font-semibold text-ink">
            AI 열람 범위
          </h2>
          <div className="felt-surface felt-list overflow-hidden rounded-card border border-line">
            {(
              [
                ['mentions', '나와 내 AI를 멘션한 메시지만', undefined],
                ['schedule_signals', '일정 요청과 투표, 확정, 공지, 멘션', undefined],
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
              className="px-1 text-headline leading-tight font-semibold text-ink"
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
              <p className="mt-1 text-footnote text-sub-chip">
                금지하면 모두의 기존 동의가 삭제돼요.
              </p>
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
            className="felt-brand felt-press inline-flex min-h-12 w-full items-center justify-center rounded-action bg-brand px-4 py-2 text-base font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50"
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
