import { useMutation } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { useMe, usePublicAuthOptions } from '../api/auth';
import { apiFetch, setSessionToken } from '../api/http';
import { toneFor } from '../api/live-room-api';
import { AppTabs } from '../components/AppTabs';
import { Avatar } from '../components/Avatar';
import { SocialButtons } from './SocialButtons';

export function AccountSettingsPage() {
  const [params] = useSearchParams();
  const { data: me } = useMe();
  const { data: options, isError, isPending } = usePublicAuthOptions();
  const withdrawal = useMutation({
    mutationFn: async () => {
      await apiFetch('/auth/me', { method: 'DELETE' });
      await setSessionToken(null);
      window.location.replace('/sign-in');
    },
  });
  const displayName = me?.displayName ?? '내 프로필';
  return (
    <div className="settings-shell">
      <main className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 pt-[max(env(safe-area-inset-top),16px)] pb-6">
        <h1 className="text-title font-semibold">내 정보</h1>
        <section aria-label="내 프로필" className="flex items-center gap-4">
          <Avatar name={displayName} tone={toneFor(me?.id ?? 'me')} decorative />
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-semibold">{displayName}</p>
            <p className="mt-1 text-sm text-sub">다들 계정</p>
          </div>
        </section>
        <section aria-labelledby="account-link-title" className="flex flex-col gap-3">
          <h2 id="account-link-title" className="text-base font-semibold">
            로그인 계정 연결
          </h2>
          {params.get('social') === 'linked' ? (
            <p role="status" className="text-sm">
              계정을 연결했어요.
            </p>
          ) : null}
          {params.get('social') === 'failed' || isError ? (
            <p role="alert" className="text-sm text-brand-ink">
              계정을 연결하지 못했어요.
            </p>
          ) : null}
          {isPending && !options ? (
            <p role="status" className="flex items-center gap-2 text-sm text-sub">
              <span
                aria-hidden
                className="spinner size-4 rounded-full border-2 border-line border-t-brand"
              />
              로그인 방법을 불러오는 중이에요
            </p>
          ) : null}
          {options ? <SocialButtons providers={options.providers} purpose="link" /> : null}
        </section>
        <section aria-labelledby="sign-out-title" className="flex flex-col gap-3">
          <h2 id="sign-out-title" className="text-base font-semibold">
            로그아웃
          </h2>
          <p className="text-sm leading-relaxed text-sub">이 기기에서 로그아웃합니다.</p>
          <Link
            to="/sign-out"
            className="flex min-h-12 w-full items-center justify-center rounded-xl border border-line bg-surface px-4 text-base font-semibold text-ink"
          >
            로그아웃
          </Link>
        </section>
        <section aria-labelledby="withdrawal-title" className="space-y-2">
          <h2 id="withdrawal-title" className="text-base font-semibold">
            계정 탈퇴
          </h2>
          <p className="text-sm leading-relaxed text-sub">
            계정과 비서 연결은 즉시 삭제됩니다. 방에 남긴 메시지는 익명으로 보존되며 계정을 복구할
            수 없습니다.
          </p>
          <button
            type="button"
            className="min-h-11 w-full rounded-xl border border-line bg-surface font-semibold text-red-700 disabled:opacity-50"
            disabled={withdrawal.isPending}
            onClick={() => {
              if (window.confirm('계정을 영구 삭제하고 탈퇴하시겠어요?')) withdrawal.mutate();
            }}
          >
            계정 탈퇴
          </button>
          {withdrawal.isError && (
            <p role="alert" className="text-sm text-brand-ink">
              탈퇴를 완료하지 못했습니다. 다시 시도해 주세요.
            </p>
          )}
        </section>
      </main>
      <AppTabs />
    </div>
  );
}
