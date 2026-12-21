import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { meQueryKey, useMe, usePublicAuthOptions, useUpdateDisplayName } from '../api/auth';
import { ApiError, apiFetch } from '../api/http';
import { signInWithSystemBrowser } from '../api/native-handoff';
import { Notice } from '../components/Notice';
import { bridge } from '../lib/bridge';
import { fromState } from '../lib/navigation';
import { usePageTitle } from './RootLayout';
import { authButton, SocialButtons } from './SocialButtons';

const field = 'felt-input mt-2 block min-h-12 w-full px-3 py-2 text-base text-ink';

function safeNext(next: string | null): string {
  if (!next?.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '/';
  const url = new URL(next, window.location.origin);
  return url.origin === window.location.origin ? url.pathname + url.search + url.hash : '/';
}

export function SignInPage() {
  usePageTitle('로그인');
  const [params] = useSearchParams();
  const handoff = params.get('handoff');
  const next = safeNext(params.get('next'));
  const { data: me, isPending } = useMe();
  const reviewer = !bridge.isNative && !handoff && params.has('review');
  const socialLogin = !reviewer && !me && !bridge.isNative;
  const options = usePublicAuthOptions(socialLogin);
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

  if (me || reviewer) {
    return (
      <div className="felt-screen flex min-h-full flex-col justify-end px-6 pt-[max(env(safe-area-inset-top),24px)] pb-[max(env(safe-area-inset-bottom),64px)]">
        <div className="mx-auto w-full max-w-[384px]">
          <h1 className="mb-6 font-title text-2xl font-bold text-ink">다들</h1>
          {me ? <NameStep /> : <ReviewStep />}
        </div>
      </div>
    );
  }

  return (
    <main className="felt-screen mx-auto flex min-h-full w-full max-w-[432px] flex-col px-6 pt-[max(env(safe-area-inset-top),24px)] pb-[max(env(safe-area-inset-bottom),24px)]">
      <header className="flex flex-1 flex-col items-center justify-center py-10 text-center [@media(max-height:500px)]:flex-row [@media(max-height:500px)]:gap-3 [@media(max-height:500px)]:py-3">
        <img
          src="/moin-192.png"
          alt=""
          width="96"
          height="96"
          className="rounded-[27%] [@media(max-height:500px)]:size-14"
        />
        <h1 className="mt-5 font-title text-4xl font-bold tracking-tight text-moin-ink [@media(max-height:500px)]:mt-0">
          다들
        </h1>
        <p className="mt-3 text-base text-sub break-keep [@media(max-height:500px)]:hidden">
          각자 쓰던 AI와 함께하는 채팅 서비스
        </p>
      </header>
      <div className="w-full">
        {bridge.isNative ? (
          <button
            type="button"
            className={authButton}
            disabled={native.isPending}
            onClick={() => native.mutate()}
          >
            브라우저에서 로그인
          </button>
        ) : options.isPending ? (
          <Notice compact loading title="로그인 방법을 확인하고 있어요" />
        ) : !options.data?.providers.length ? (
          <Notice
            compact
            role="alert"
            title={
              options.isError
                ? '로그인 방법을 불러오지 못했어요'
                : '지금은 이용 가능한 로그인 방법이 없어요'
            }
            action={{ label: '다시 시도', onClick: () => void options.refetch() }}
            loading={options.isFetching}
          />
        ) : (
          <SocialButtons
            providers={options.data.providers}
            purpose="start"
            next={next}
            handoff={handoff}
          />
        )}
        {options.data?.migration && !bridge.isNative ? (
          <Link
            className="mt-4 inline-flex min-h-12 items-center text-sm text-sub"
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
        {params.get('social') === 'failed' || native.isError ? (
          <p role="alert" className="mt-4 text-sm text-brand-ink">
            로그인을 완료하지 못했어요. 다시 시도해 주세요.
          </p>
        ) : null}
      </div>
      <nav
        aria-label="서비스 안내"
        className="mt-4 flex items-center justify-center gap-4 text-sm text-sub"
      >
        <Link
          className="inline-flex min-h-12 items-center hover:text-brand-ink"
          to="/terms"
          state={fromState('/sign-in')}
        >
          이용약관
        </Link>
        <span aria-hidden="true" className="h-3 w-px bg-stitch" />
        <Link
          className="inline-flex min-h-12 items-center font-semibold hover:text-brand-ink"
          to="/privacy"
          state={fromState('/sign-in')}
        >
          개인정보 처리방침
        </Link>
      </nav>
    </main>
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
