import { useMutation } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { usePublicAuthOptions } from '../api/auth';
import { apiFetch, setSessionToken } from '../api/http';
import { AppTabs } from '../components/AppTabs';
import { SocialButtons } from './SocialButtons';

export function AccountSettingsPage() {
  const [params] = useSearchParams();
  const { data: options, isError } = usePublicAuthOptions();
  const withdrawal = useMutation({
    mutationFn: async () => {
      await apiFetch('/auth/me', { method: 'DELETE' });
      await setSessionToken(null);
      window.location.replace('/sign-in');
    },
  });
  return (
    <div className="settings-shell">
      <main className="mx-auto flex w-full max-w-sm flex-col gap-4 p-6">
        <Link to="/">채팅으로 돌아가기</Link>
        <h1 className="text-[22px] font-bold">로그인 계정 연결</h1>
        {params.get('social') === 'linked' ? <p role="status">계정을 연결했어요.</p> : null}
        {params.get('social') === 'failed' || isError ? (
          <p role="alert">계정을 연결하지 못했어요.</p>
        ) : null}
        {options ? <SocialButtons providers={options.providers} purpose="link" /> : null}
        <section>
          <h2>계정 탈퇴</h2>
          <p>
            계정과 비서 연결은 즉시 삭제됩니다. 방에 남긴 메시지는 익명으로 보존되며 계정을 복구할
            수 없습니다.
          </p>
          <button
            type="button"
            disabled={withdrawal.isPending}
            onClick={() => {
              if (window.confirm('계정을 영구 삭제하고 탈퇴하시겠어요?')) withdrawal.mutate();
            }}
          >
            계정 탈퇴
          </button>
          {withdrawal.isError && (
            <p role="alert">탈퇴를 완료하지 못했습니다. 다시 시도해 주세요.</p>
          )}
        </section>
      </main>
      <AppTabs />
    </div>
  );
}
