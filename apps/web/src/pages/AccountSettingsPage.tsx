import { Link, useSearchParams } from 'react-router';
import { usePublicAuthOptions } from '../api/auth';
import { SocialButtons } from './SocialButtons';

export function AccountSettingsPage() {
  const [params] = useSearchParams();
  const { data: options, isError } = usePublicAuthOptions();
  return (
    <main className="mx-auto flex w-full max-w-sm flex-col gap-4 p-6">
      <Link to="/">채팅으로 돌아가기</Link>
      <h1 className="text-[22px] font-bold">로그인 계정 연결</h1>
      {params.get('social') === 'linked' ? <p role="status">계정을 연결했어요.</p> : null}
      {params.get('social') === 'failed' || isError ? (
        <p role="alert">계정을 연결하지 못했어요.</p>
      ) : null}
      {options ? <SocialButtons providers={options.providers} purpose="link" /> : null}
    </main>
  );
}
