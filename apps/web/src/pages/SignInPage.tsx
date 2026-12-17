import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { meQueryKey, useMe, usePublicAuthOptions, useUpdateDisplayName } from '../api/auth';
import { ApiError, apiFetch } from '../api/http';
import { signInWithSystemBrowser } from '../api/native-handoff';
import { bridge } from '../lib/bridge';
import { authButton, SocialButtons } from './SocialButtons';

const field = 'w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-[15px]';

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
  const options = usePublicAuthOptions(!reviewer && (!me || !!handoff));
  const queryClient = useQueryClient();
  const native = useMutation({
    mutationFn: () => {
      const url = new URL('/sign-in', window.location.origin);
      url.searchParams.set('next', next);
      return signInWithSystemBrowser(url.href);
    },
    onSuccess: (user) => queryClient.setQueryData(meQueryKey, user),
  });

  if (isPending) return null;
  if (me?.displayName && !handoff) return <Navigate to={next} replace />;

  return (
    <div className="flex h-full flex-col items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <h1 className="mb-6 text-[22px] font-bold">다들</h1>
        {me && !handoff ? (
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
        {!reviewer && (!me || handoff) ? (
          <>
            {options.data?.migration && !bridge.isNative ? (
              <Link
                className="mt-4 block text-sm text-sub"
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
              <p role="alert" className="mt-4 text-sm">
                로그인을 완료하지 못했어요. 다시 시도해 주세요.
              </p>
            ) : null}
          </>
        ) : null}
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
      <label>
        심사 계정 아이디
        <input className={field} name="id" autoComplete="username" required />
      </label>
      <label>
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
      {error && <p role="alert">{error}</p>}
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
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <label htmlFor="displayName" className="text-[13px] text-sub">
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
      <p role="alert" className="text-[13px] text-brand-ink">
        {update.error instanceof ApiError && update.error.status === 400
          ? '이름을 다시 확인해 주세요.'
          : update.isError
            ? '이름을 저장하지 못했어요.'
            : null}
      </p>
    </form>
  );
}
