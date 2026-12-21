import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { decideConsent, useConsentDetails } from '../api/agents';
import { useSignOut } from '../api/auth';
import { ApiError } from '../api/http';
import { MetaList } from '../components/MetaList';
import { Notice } from '../components/Notice';
import { AI_GATE_ONBOARDING_PATH } from '../features/gate/allowlist';
import { connectPathWithNext, safeNextPath } from '../features/gate/safe-next';
import { usePageTitle } from './RootLayout';

/** Leave the app for the agent's redirect URI. Replaced in tests. */
export const navigation = {
  go(url: string) {
    window.location.assign(url);
  },
};

const primary =
  'felt-brand felt-press min-h-12 flex-1 rounded-action px-4 text-base font-semibold text-on-brand focus-visible:ring-2 focus-visible:ring-brand-ink focus-visible:outline-none disabled:opacity-50';
const secondary =
  'felt-control felt-press min-h-12 flex-1 rounded-action border border-line bg-surface px-4 text-base font-semibold text-ink focus-visible:ring-2 focus-visible:ring-brand-ink focus-visible:outline-none disabled:opacity-50';

/** The server's message for a refused approval (spec 022 US1.3, US2.1), if it sent one. */
function refusalMessage(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const message = (error.body as { message?: unknown } | undefined)?.message;
  return typeof message === 'string' ? message : null;
}

/**
 * Consent for connecting the user's AI assistant (spec 013 US1.3, FR-004a; 022 US4.1–4.2). Reached
 * from the server's `/oauth/authorize` after sign-in. The largest heading names the account and
 * the provider ("가나 계정에 Claude를 연결합니다"); no client or product names are shown (022
 * FR-011). No code is issued unless the user presses 허용.
 */
export function ConnectAgentPage() {
  usePageTitle('AI 비서 연결 허용');
  const location = useLocation();
  const rawSearch = location.search.replace(/^\?/, '');
  const params = new URLSearchParams(rawSearch);
  const nextParam = params.get('next');
  const next = safeNextPath(nextParam);
  let search = rawSearch;
  if (nextParam !== null) {
    params.delete('next');
    search = params.toString();
  }
  const navigate = useNavigate();
  const signOut = useSignOut();
  const hasOAuthRequest = search.length > 0;
  const { data, isPending, isError } = useConsentDetails(search, hasOAuthRequest);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  if (!hasOAuthRequest) {
    const onboardingTarget = next ? connectPathWithNext(next) : AI_GATE_ONBOARDING_PATH;
    return <Navigate to={onboardingTarget} replace />;
  }
  if (isPending)
    return (
      <div className="h-full">
        <Notice loading title="연결 요청을 확인하는 중이에요" />
      </div>
    );
  if (isError || !data)
    return (
      <div className="h-full">
        <Notice
          role="alert"
          title="연결 요청을 확인하지 못했어요"
          body="AI 비서 앱에서 연결을 처음부터 다시 시작해 주세요."
          link={{ label: '채팅 목록으로', to: '/' }}
        />
      </div>
    );

  const answer = async (approve: boolean) => {
    setBusy(true);
    setFailure(null);
    try {
      navigation.go(await decideConsent(search, approve, approve ? data.replace_id : undefined));
    } catch (error) {
      setFailure(refusalMessage(error) ?? '처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
      setBusy(false);
    }
  };

  /** 013 FR-004a: sign out and come back to this same request. */
  const switchAccount = () =>
    signOut.mutate(undefined, {
      onSuccess: () =>
        navigate(`/sign-in?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`),
    });

  const { account } = data;
  return (
    <main className="felt-screen flex h-full flex-col items-center overflow-y-auto px-6 pt-[max(env(safe-area-inset-top),24px)] pb-[max(env(safe-area-inset-bottom),48px)]">
      <div className="w-full max-w-[384px]">
        <h1 className="mb-3 text-headline font-semibold break-keep text-ink">{data.title}</h1>
        <p className="mb-1 text-sm text-sub">
          <MetaList items={[account.display_name ?? '이름 없음', account.masked_email]} />
        </p>
        <button
          type="button"
          className="mb-5 felt-control felt-compact felt-press px-3 text-sm font-semibold text-brand-ink hover:bg-fill focus-visible:ring-2 focus-visible:ring-brand-ink focus-visible:outline-none disabled:opacity-50"
          disabled={busy || signOut.isPending}
          onClick={switchAccount}
        >
          다른 계정으로 연결
        </button>

        {data.replace_notice ? (
          <p className="felt-surface mb-4 rounded-card border border-ai-line bg-surface p-4 text-sm text-ink">
            {data.replace_notice}
          </p>
        ) : null}

        <dl className="felt-surface mb-5 flex flex-col gap-3 rounded-card border border-ai-line bg-surface p-4 text-sm text-ink">
          <div>
            <dt className="text-sub-chip">요청한 권한</dt>
            <dd>
              <ul className="mt-1 list-disc pl-5">
                {data.scopes.map((s) => (
                  <li key={s.scope}>{s.label}</li>
                ))}
              </ul>
            </dd>
          </div>
          <div>
            <dt className="text-sub-chip">대상 방</dt>
            <dd>방마다 내가 직접 허용한 방만. 연결만으로는 어떤 방에도 AI가 접근하지 않아요.</dd>
          </div>
        </dl>

        <p className="mb-5 text-sm leading-relaxed text-sub">
          계정마다 AI 비서 하나만 연결할 수 있어요. 연결은 설정에서 언제든 해제할 수 있어요.
        </p>

        {data.blocked || failure ? (
          <p role="alert" className="mb-3 text-sm text-brand-ink">
            {data.blocked ?? failure}
          </p>
        ) : null}

        <div className="flex gap-3">
          <button type="button" className={secondary} disabled={busy} onClick={() => answer(false)}>
            거절
          </button>
          <button
            type="button"
            className={primary}
            disabled={busy || data.blocked !== null}
            onClick={() => answer(true)}
          >
            {data.replace_id ? '바꾸기' : '허용'}
          </button>
        </div>
      </div>
    </main>
  );
}
