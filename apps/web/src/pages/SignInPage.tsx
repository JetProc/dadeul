import { type FormEvent, useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { useMe, useStartEmailSignIn, useUpdateDisplayName, useVerifyEmailCode } from '../api/auth';
import { ApiError, apiFetch } from '../api/http';
import { completeHandoff } from '../api/native-handoff';

const field = 'w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-[15px]';
const button =
  'w-full rounded-lg bg-brand px-3 py-2.5 text-[15px] font-semibold text-white disabled:opacity-50';

function errorText(error: unknown): string | null {
  if (!error) return null;
  if (error instanceof ApiError) {
    if (error.status === 401) return '코드가 맞지 않거나 만료됐어요. 다시 확인해 주세요.';
    if (error.status === 429) return '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.';
    if (error.status === 400) return '입력한 내용을 다시 확인해 주세요.';
  }
  return '문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
}

/** Only same-app paths, never another origin. */
function safeNext(next: string | null): string {
  return next?.startsWith('/') && !next.startsWith('//') ? next : '/';
}

/**
 * Email one-time code sign-in. A new address creates the account, then asks for a display name.
 * With `?handoff=<challenge>` (opened by the native shell in the system browser), the finished
 * sign-in is sent back to the app instead of continuing here.
 */
export function SignInPage() {
  const [params] = useSearchParams();
  const handoff = params.get('handoff');
  const { data: me, isPending } = useMe();

  if (isPending) return null;
  if (me?.displayName) {
    return handoff ? (
      <HandoffStep challenge={handoff} />
    ) : (
      <Navigate to={safeNext(params.get('next'))} replace />
    );
  }

  return (
    <div className="flex h-full flex-col items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <h1 className="mb-6 text-[22px] font-bold">다들</h1>
        {me ? <NameStep /> : params.has('review') ? <ReviewStep /> : <EmailSteps />}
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
      <button type="submit" className={button} disabled={pending}>
        심사 계정 로그인
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

function EmailSteps() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const start = useStartEmailSignIn();
  const verify = useVerifyEmailCode();

  const onSend = (e: FormEvent) => {
    e.preventDefault();
    start.mutate(email.trim(), { onSuccess: () => setSentTo(email.trim()) });
  };
  const onVerify = (e: FormEvent) => {
    e.preventDefault();
    if (sentTo) verify.mutate({ email: sentTo, code: code.trim() });
  };

  if (!sentTo) {
    return (
      <form onSubmit={onSend} className="flex flex-col gap-3">
        <label htmlFor="email" className="text-[13px] text-sub">
          이메일로 로그인하거나 가입해요
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={field}
          placeholder="you@example.com"
        />
        <button type="submit" disabled={start.isPending} className={button}>
          코드 받기
        </button>
        <p role="alert" className="text-[13px] text-brand-ink">
          {errorText(start.error)}
        </p>
      </form>
    );
  }

  return (
    <form onSubmit={onVerify} className="flex flex-col gap-3">
      <label htmlFor="code" className="text-[13px] text-sub">
        {sentTo}로 보낸 6자리 코드를 입력해 주세요
      </label>
      <input
        id="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={6}
        required
        value={code}
        onChange={(e) => setCode(e.target.value)}
        className={field}
      />
      <button type="submit" disabled={verify.isPending} className={button}>
        로그인
      </button>
      <button
        type="button"
        onClick={() => {
          setSentTo(null);
          setCode('');
          verify.reset();
        }}
        className="text-[13px] text-sub"
      >
        다른 이메일 사용
      </button>
      <p role="alert" className="text-[13px] text-brand-ink">
        {errorText(verify.error)}
      </p>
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
      <button type="submit" disabled={update.isPending} className={button}>
        시작하기
      </button>
      <p role="alert" className="text-[13px] text-brand-ink">
        {errorText(update.error)}
      </p>
    </form>
  );
}

function HandoffStep({ challenge }: { challenge: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    completeHandoff(challenge).catch(() => setFailed(true));
  }, [challenge]);
  return (
    <div className="flex h-full items-center justify-center px-6 text-center text-[15px]">
      {failed
        ? '앱으로 돌아가지 못했어요. 앱에서 다시 시도해 주세요.'
        : '앱으로 돌아가는 중이에요…'}
    </div>
  );
}
