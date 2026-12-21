import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import {
  startEmailMigration,
  useMe,
  usePublicAuthOptions,
  verifyEmailMigration,
} from '../api/auth';
import { ApiError } from '../api/http';
import { Notice } from '../components/Notice';
import { usePageTitle } from './RootLayout';
import { authButton, SocialButtons } from './SocialButtons';

export function AccountMigrationPage() {
  usePageTitle('기존 이메일 계정 이전');
  const [params] = useSearchParams();
  const { data: me } = useMe();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const start = useMutation({ mutationFn: startEmailMigration });
  const verify = useMutation({ mutationFn: () => verifyEmailMigration(email.trim(), code.trim()) });
  const { data: options, isPending } = usePublicAuthOptions();
  const field = 'felt-input mt-2 block min-h-12 w-full px-3 py-2 text-base text-ink';
  const error = verify.error ?? start.error;
  const next = params.get('next');
  if (me)
    return <Navigate to={next?.startsWith('/') && !next.startsWith('//') ? next : '/'} replace />;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (start.isSuccess) verify.mutate();
    else start.mutate(email.trim());
  };

  return (
    <main className="felt-screen mx-auto flex h-full w-full max-w-[384px] flex-col gap-4 overflow-y-auto px-6 pt-[max(env(safe-area-inset-top),24px)] pb-[max(env(safe-area-inset-bottom),24px)]">
      <h1 className="text-headline font-semibold text-ink">기존 이메일 계정 이전</h1>
      {isPending ? (
        <Notice compact loading title="계정 이전 정보를 불러오는 중이에요" />
      ) : !options?.migration ? (
        <p className="text-sm text-sub">지금은 이메일 계정 이전을 이용할 수 없어요.</p>
      ) : verify.isSuccess ? (
        <>
          <p className="text-sm">기존 방과 대화를 계속 사용하려면 로그인할 계정을 연결해 주세요.</p>
          <SocialButtons
            providers={options.providers}
            purpose="migrate"
            next={params.get('next') ?? '/'}
            handoff={params.get('handoff')}
          />
        </>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={submit}>
          {start.isSuccess ? (
            <>
              <label htmlFor="migration-code" className="text-sm text-sub">
                등록된 이메일이라면 코드를 보냈어요. 받은 6자리 코드를 입력해 주세요.
              </label>
              <input
                className={field}
                id="migration-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </>
          ) : (
            <>
              <label htmlFor="migration-email" className="text-sm text-sub">
                기존 다들 계정에 사용한 이메일
              </label>
              <input
                className={field}
                id="migration-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </>
          )}
          <button
            type="submit"
            className={authButton}
            disabled={start.isPending || verify.isPending}
          >
            {start.isSuccess ? '이메일 확인' : '코드 받기'}
          </button>
          {start.isSuccess ? (
            <button
              type="button"
              className="felt-control felt-press felt-compact self-start px-3 text-sm text-sub"
              onClick={() => {
                setCode('');
                start.reset();
                verify.reset();
              }}
            >
              이메일 다시 입력
            </button>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-brand-ink">
              {error instanceof ApiError && error.status === 401
                ? '코드가 맞지 않거나 만료됐어요.'
                : '요청을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.'}
            </p>
          ) : null}
        </form>
      )}
      <Link
        to={{ pathname: '/sign-in', search: `?${params.toString()}` }}
        className="felt-control felt-press inline-flex min-h-12 items-center justify-center rounded-action bg-surface text-sm font-semibold text-ink hover:bg-fill"
      >
        로그인으로 돌아가기
      </Link>
    </main>
  );
}
