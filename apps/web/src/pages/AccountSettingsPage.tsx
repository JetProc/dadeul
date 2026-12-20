import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import { Link } from 'react-router';
import { useAgentConnections } from '../api/agents';
import { useMe, useUpdateDisplayName } from '../api/auth';
import { apiFetch, setSessionToken } from '../api/http';
import { AiAvatar, AiBadge } from '../components/AiAvatar';
import { AppTabs } from '../components/AppTabs';
import { FeltBadge, FeltDivider, FeltInput } from '../components/FeltControls';
import { Icon } from '../components/Icon';

export function AccountSettingsPage() {
  const { data: me } = useMe();
  const connections = useAgentConnections();
  const withdrawal = useMutation({
    mutationFn: async () => {
      await apiFetch('/auth/me', { method: 'DELETE' });
      await setSessionToken(null);
      window.location.replace('/sign-in');
    },
  });
  const displayName = me?.displayName ?? '내 프로필';
  const current = connections.data?.[0];
  const displayNameId = useId();
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(displayName);
  const updateName = useUpdateDisplayName();
  const saveName = (event: FormEvent) => {
    event.preventDefault();
    const name = draftName.trim();
    if (!name) return;
    updateName.mutate(name, {
      onSuccess: () => setEditing(false),
    });
  };
  return (
    <div className="settings-shell felt-screen">
      <main className="mx-auto flex w-full max-w-[640px] flex-col gap-4 px-4 pt-[max(env(safe-area-inset-top),20px)] pb-6">
        <h1 className="font-title text-title font-bold text-ink">내 정보</h1>

        <section
          aria-label="내 프로필"
          className="felt-surface flex flex-col gap-3 rounded-card border border-ai-line p-4"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className="flex size-14 shrink-0 items-center justify-center rounded-full border border-brand bg-brand-soft text-base font-semibold text-brand-ink"
              >
                {displayName.slice(0, 1)}
              </span>
              <div className="min-w-0">
                <p className="truncate text-base font-semibold text-ink">{displayName}</p>
                <p className="text-meta text-sub-chip">다들 계정</p>
              </div>
            </div>
            <button
              type="button"
              aria-expanded={editing}
              aria-controls="profile-edit-form"
              onClick={() => {
                setDraftName(displayName);
                setEditing((open) => !open);
              }}
              className="felt-control felt-press inline-flex min-h-11 shrink-0 items-center justify-center rounded-md px-3 text-meta font-semibold text-ink"
            >
              수정
            </button>
          </div>
          {editing ? (
            <form id="profile-edit-form" className="flex flex-col gap-2 pt-3" onSubmit={saveName}>
              <FeltDivider />
              <label htmlFor={displayNameId} className="flex flex-col gap-1">
                <span className="text-meta font-semibold text-ink">표시 이름</span>
                <FeltInput
                  id={displayNameId}
                  type="text"
                  value={draftName}
                  maxLength={40}
                  placeholder="방에서 보일 이름"
                  onChange={(e) => setDraftName(e.target.value)}
                />
              </label>
              {updateName.isError ? (
                <p role="alert" className="text-sm text-brand-ink">
                  이름을 저장하지 못했어요. 다시 시도해 주세요.
                </p>
              ) : null}
              <div className="flex justify-end gap-1">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="felt-control felt-press inline-flex min-h-11 items-center justify-center rounded-md px-3 text-meta font-semibold text-ink"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={!draftName.trim() || updateName.isPending}
                  className="felt-brand felt-press inline-flex min-h-11 items-center justify-center rounded-md bg-brand px-4 text-meta font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50"
                >
                  저장
                </button>
              </div>
            </form>
          ) : null}
        </section>

        {current ? (
          <Link
            to="/settings/agents/connect"
            className="felt-surface felt-ai flex items-center justify-between gap-3 rounded-card border border-ai-line p-4 text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
          >
            <span className="flex min-w-0 items-center gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full border border-ai-line bg-brand">
                <AiAvatar profile={current.profile} size={34} />
              </span>
              <span className="min-w-0">
                <span className="flex min-w-0 flex-wrap items-center gap-1">
                  <span className="truncate text-base font-semibold text-ink">
                    {current.profile?.name ?? current.provider_name}
                  </span>
                  <AiBadge />
                  <FeltBadge tone="guard">연결됨</FeltBadge>
                </span>
                <span className="block truncate text-meta text-sub-chip">
                  {current.provider_name}와 연동 중 · 내 AI 연결에서 꾸미기
                </span>
              </span>
            </span>
            <Icon name="chevron-right" size={18} className="text-ink" />
          </Link>
        ) : null}

        <Link
          to="/hello"
          className="felt-control felt-card felt-press flex min-h-11 w-full items-center justify-between gap-3 rounded-card border border-line px-4 text-base text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
        >
          <span>다들 소개 · 오픈소스 안내</span>
          <Icon name="chevron-right" size={18} className="text-sub-chip" />
        </Link>

        <section
          aria-labelledby="withdrawal-title"
          className="felt-surface flex flex-col gap-2 rounded-card p-4"
        >
          <h2
            id="withdrawal-title"
            className="px-1 font-title text-[20px] leading-tight font-bold text-ink"
          >
            계정 탈퇴
          </h2>
          <p className="px-1 text-sm leading-relaxed text-sub-chip">
            계정과 비서 연결은 즉시 삭제됩니다. 방에 남긴 메시지는 익명으로 보존되며 계정을 복구할
            수 없습니다.
          </p>
          <button
            type="button"
            className="felt-control felt-card felt-press min-h-11 w-full rounded-card border border-line font-semibold text-danger disabled:opacity-50"
            disabled={withdrawal.isPending}
            onClick={() => {
              if (window.confirm('계정을 영구 삭제하고 탈퇴하시겠어요?')) withdrawal.mutate();
            }}
          >
            계정 탈퇴
          </button>
          {withdrawal.isError && (
            <p role="alert" className="px-1 text-sm text-brand-ink">
              탈퇴를 완료하지 못했습니다. 다시 시도해 주세요.
            </p>
          )}
        </section>
        <section
          aria-labelledby="sign-out-title"
          className="felt-surface flex flex-col gap-2 rounded-card p-4"
        >
          <h2
            id="sign-out-title"
            className="px-1 font-title text-[20px] leading-tight font-bold text-ink"
          >
            로그아웃
          </h2>
          <p className="px-1 text-meta text-sub-chip">이 기기에서 로그아웃합니다.</p>
          <Link
            to="/sign-out"
            className="felt-control felt-card felt-press flex min-h-12 w-full items-center justify-between rounded-card border border-line px-4 text-base font-semibold text-brand-ink"
          >
            로그아웃
          </Link>
        </section>
      </main>
      <AppTabs />
    </div>
  );
}
