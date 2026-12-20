import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { meQueryKey, useMe, usePublicAuthOptions, useUpdateDisplayName } from '../api/auth';
import { ApiError, apiFetch } from '../api/http';
import { signInWithSystemBrowser } from '../api/native-handoff';
import { Notice } from '../components/Notice';
import { bridge } from '../lib/bridge';
import { authButton, SocialButtons } from './SocialButtons';

const field = 'felt-input mt-2 block min-h-11 w-full px-3 py-2 text-base text-ink';

function safeNext(next: string | null): string {
  if (!next?.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '/';
  const url = new URL(next, window.location.origin);
  return url.origin === window.location.origin ? url.pathname + url.search + url.hash : '/';
}

export function SignInPage() {
  const [params] = useSearchParams();
  const handoff = params.get('handoff');
  const next = safeNext(params.get('next'));
  const { data: me, isPending } = useMe();
  const reviewer = !bridge.isNative && !handoff && params.has('review');
  const options = usePublicAuthOptions(!reviewer && !me);
  const queryClient = useQueryClient();
  const native = useMutation({
    mutationFn: () => {
      const url = new URL('/sign-in', window.location.origin);
      url.searchParams.set('next', next);
      return signInWithSystemBrowser(url.href);
    },
    onSuccess: (user) => queryClient.setQueryData(meQueryKey, user),
  });

  if (isPending)
    return (
      <div className="h-full">
        <Notice loading title="로그인 상태를 확인하는 중이에요" />
      </div>
    );
  if (me?.displayName) return <Navigate to={next} replace />;

  return (
    <div className="felt-screen flex h-full flex-col justify-end px-6 pt-[max(env(safe-area-inset-top),24px)] pb-[max(env(safe-area-inset-bottom),64px)]">
      <div className="mx-auto w-full max-w-[384px]">
        <h1 className="mb-6 font-title text-title font-bold text-ink">다들</h1>
        {me ? (
          <NameStep />
        ) : reviewer ? (
          <ReviewStep />
        ) : bridge.isNative ? (
          <button
            type="button"
            className={authButton}
            disabled={native.isPending}
            onClick={() => native.mutate()}
          >
            브라우저에서 로그인
          </button>
        ) : options.data ? (
          <SocialButtons
            providers={options.data.providers}
            purpose="start"
            next={next}
            handoff={handoff}
          />
        ) : null}
        {!reviewer && !me ? (
          <>
            {options.data?.migration && !bridge.isNative ? (
              <Link
                className="mt-4 inline-flex min-h-11 items-center text-sm text-sub"
                to={{ pathname: '/account-migration', search: `?${params.toString()}` }}
              >
                이미 이메일로 가입했다면 먼저 이메일로 로그인해 연결하세요
              </Link>
            ) : null}
            {params.get('social') === 'linked' ? (
              <p role="status" className="mt-4 text-sm">
                계정을 연결했어요. 연결한 계정으로 로그인해 주세요.
              </p>
            ) : null}
            {params.get('social') === 'failed' || native.isError || options.isError ? (
              <p role="alert" className="mt-4 text-sm text-brand-ink">
                로그인을 완료하지 못했어요. 다시 시도해 주세요.
              </p>
            ) : null}
          </>
        ) : null}
        {!me && (
          <nav aria-label="서비스 안내" className="mt-2 flex flex-wrap gap-x-4 text-sm text-sub">
            <Link className="inline-flex min-h-11 items-center underline" to="/privacy">
              개인정보 처리방침
            </Link>
            <Link className="inline-flex min-h-11 items-center underline" to="/terms">
              이용약관
            </Link>
          </nav>
        )}
      </div>
    </div>
  );
}

function ReviewStep() {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setPending(true);
    try {
      await apiFetch('/auth/review', {
        method: 'POST',
        body: { id: fields.get('id'), password: fields.get('password') },
      });
      window.location.reload();
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 429
          ? '잠시 후 다시 시도해 주세요.'
          : '심사 계정으로 로그인할 수 없어요.',
      );
      setPending(false);
    }
  }
  return (
    <form className="flex flex-col gap-3" onSubmit={submit}>
      <label className="block text-sm text-sub">
        심사 계정 아이디
        <input className={field} name="id" autoComplete="username" required />
      </label>
      <label className="block text-sm text-sub">
        비밀번호
        <input
          className={field}
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </label>
      <button type="submit" className={authButton} disabled={pending}>
        심사 계정 로그인
      </button>
      {error && (
        <p role="alert" className="text-sm text-brand-ink">
          {error}
        </p>
      )}
    </form>
  );
}

function NameStep() {
  const [name, setName] = useState('');
  const update = useUpdateDisplayName();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    update.mutate(name.trim());
  };
  const error =
    update.error instanceof ApiError && update.error.status === 400
      ? '이름을 다시 확인해 주세요.'
      : update.isError
        ? '이름을 저장하지 못했어요.'
        : null;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <label htmlFor="displayName" className="text-sm text-sub">
        친구들에게 보일 이름을 정해 주세요
      </label>
      <input
        id="displayName"
        required
        maxLength={40}
        value={name}
        onChange={(e) => setName(e.target.value)}
        className={field}
      />
      <button type="submit" disabled={update.isPending} className={authButton}>
        시작하기
      </button>
      {error ? (
        <p role="alert" className="text-sm text-brand-ink">
          {error}
        </p>
      ) : null}
    </form>
  );
}
