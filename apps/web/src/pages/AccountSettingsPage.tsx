import { withKoreanParticle } from '@dadeul/room-protocol';
import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useAgentConnections } from '../api/agents';
import { useMe, useUpdateProfile } from '../api/auth';
import { apiFetch, setSessionToken } from '../api/http';
import { toneFor } from '../api/live-room-api';
import { AiAvatar, AiBadge } from '../components/AiAvatar';
import { AppTabs } from '../components/AppTabs';
import { Avatar, personColors } from '../components/Avatar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FeltBadge, FeltDivider, FeltInput } from '../components/FeltControls';
import { Icon } from '../components/Icon';
import { ProfilePhotoEditor } from '../components/ProfilePhotoEditor';
import { usePageTitle } from './RootLayout';

export function AccountSettingsPage() {
  usePageTitle('내 정보');
  const { data: me } = useMe();
  const connections = useAgentConnections();
  const [confirming, setConfirming] = useState(false);
  const withdrawButton = useRef<HTMLButtonElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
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
  // The 수정 button hides while editing: focus the name field on open, the button on close.
  useEffect(() => {
    if (editing) document.getElementById(displayNameId)?.focus();
    else if (wasEditing.current) editButton.current?.focus();
    wasEditing.current = editing;
  }, [editing, displayNameId]);
  const [draftName, setDraftName] = useState(displayName);
  const tone = me ? toneFor(me.id, me.avatarColor) : 1;
  const [draftTone, setDraftTone] = useState(tone);
  const updateName = useUpdateProfile();
  const saveName = (event: FormEvent) => {
    event.preventDefault();
    const name = draftName.trim();
    if (!name) return;
    updateName.mutate(
      { displayName: name, ...(draftTone !== tone ? { avatarColor: draftTone } : {}) },
      { onSuccess: () => setEditing(false) },
    );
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
              <ProfilePhotoEditor
                name={displayName}
                photoId={me?.photoId}
                tone={editing ? draftTone : tone}
              />
              <div className="min-w-0">
                <p className="truncate text-base font-semibold text-ink">{displayName}</p>
                <p className="text-meta text-sub-chip">다들 계정</p>
              </div>
            </div>
            {editing ? null : (
              <button
                ref={editButton}
                type="button"
                onClick={() => {
                  setDraftName(displayName);
                  setDraftTone(tone);
                  setEditing(true);
                }}
                className="felt-control felt-press felt-compact inline-flex shrink-0 items-center justify-center px-4 text-sm font-semibold text-ink"
              >
                수정
              </button>
            )}
          </div>
          {editing ? (
            <form id="profile-edit-form" className="flex flex-col gap-2 pt-3" onSubmit={saveName}>
              <FeltDivider />
              <label htmlFor={displayNameId} className="flex flex-col gap-1">
                <span className="text-sm font-semibold text-ink">표시 이름</span>
                <FeltInput
                  id={displayNameId}
                  type="text"
                  value={draftName}
                  maxLength={40}
                  placeholder="방에서 보일 이름"
                  onChange={(e) => setDraftName(e.target.value)}
                />
              </label>
              <fieldset className="flex flex-col gap-2 pt-1">
                <legend className="text-sm font-semibold text-ink">프로필 색</legend>
                <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-8">
                  {personColors.map((c) => (
                    <button
                      key={c.tone}
                      type="button"
                      aria-label={c.name}
                      aria-pressed={draftTone === c.tone}
                      onClick={() => setDraftTone(c.tone)}
                      className="felt-press grid min-h-12 place-items-center rounded-card p-1 outline-offset-2 hover:bg-fill focus-visible:outline-2 focus-visible:outline-brand aria-pressed:bg-brand-soft aria-pressed:ring-2 aria-pressed:ring-brand"
                    >
                      <Avatar name={c.name} tone={c.tone} size="room" decorative />
                    </button>
                  ))}
                </div>
              </fieldset>
              {updateName.isError ? (
                <p role="alert" className="text-sm text-brand-ink">
                  프로필을 저장하지 못했어요. 다시 시도해 주세요.
                </p>
              ) : null}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="felt-control felt-press felt-compact inline-flex items-center justify-center px-4 text-sm font-semibold text-ink"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={!draftName.trim() || updateName.isPending}
                  className="felt-brand felt-press felt-compact inline-flex items-center justify-center bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50"
                >
                  저장
                </button>
              </div>
            </form>
          ) : null}
        </section>

        {current ? (
          <Link
            to="/settings/agents"
            className="felt-surface felt-soft-brand felt-press flex items-center justify-between gap-3 rounded-card border p-4 text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
          >
            <span className="flex min-w-0 items-center gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center">
                <AiAvatar profile={current.profile} size={40} service={current.provider_name} />
              </span>
              <span className="min-w-0">
                <span className="flex min-w-0 flex-wrap items-center gap-1">
                  <span className="truncate text-base font-semibold text-ink">
                    {current.profile?.name ?? current.provider_name}
                  </span>
                  <AiBadge />
                  <FeltBadge tone="guard">연결됨</FeltBadge>
                </span>
                <span className="block text-meta break-keep text-sub-chip">
                  {withKoreanParticle(current.provider_name, '와/과')} 연동 중
                </span>
              </span>
            </span>
            <Icon name="chevron-right" size={18} className="text-ink" />
          </Link>
        ) : null}

        {/* The introduction is a separate site, so load it as a page, not an in-app route. */}
        <a
          href="/hello"
          className="felt-control felt-card felt-press flex min-h-12 w-full items-center justify-between gap-3 rounded-card border border-line px-4 text-base text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
        >
          <span>다들 소개와 오픈소스 안내</span>
          <Icon name="chevron-right" size={18} className="text-sub-chip" />
        </a>

        <section
          aria-labelledby="sign-out-title"
          className="flex flex-col gap-3 border-t border-dashed border-stitch/50 pt-5"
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
            className="felt-control felt-press flex min-h-12 w-full items-center justify-center rounded-action border border-line px-4 text-base font-semibold text-brand-ink"
          >
            로그아웃
          </Link>
        </section>
        <section
          aria-labelledby="withdrawal-title"
          className="flex flex-col gap-3 border-t border-dashed border-stitch/50 pt-5"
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
            className="felt-control felt-press min-h-12 w-full rounded-action border border-line font-semibold text-danger disabled:opacity-50"
            disabled={withdrawal.isPending}
            ref={withdrawButton}
            aria-haspopup="dialog"
            onClick={() => setConfirming(true)}
          >
            계정 탈퇴
          </button>
          {confirming && (
            <ConfirmDialog
              title="계정을 영구 삭제하고 탈퇴하시겠어요?"
              description="계정과 비서 연결은 즉시 삭제되고 복구할 수 없어요. 방에 남긴 메시지는 익명으로 보존돼요."
              action={withdrawal.isPending ? '탈퇴 중' : '계정 탈퇴'}
              busy={withdrawal.isPending}
              onCancel={() => setConfirming(false)}
              onConfirm={() =>
                withdrawal.mutate(undefined, { onSettled: () => setConfirming(false) })
              }
              returnFocus={() => withdrawButton.current?.focus()}
            />
          )}
          {withdrawal.isError && (
            <p role="alert" className="px-1 text-sm text-brand-ink">
              탈퇴를 완료하지 못했습니다. 다시 시도해 주세요.
            </p>
          )}
        </section>
      </main>
      <AppTabs />
    </div>
  );
}
