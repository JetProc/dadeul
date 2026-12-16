import { useState } from 'react';
import { useLocation } from 'react-router';
import { decideConsent, useConsentDetails } from '../api/agents';
import { Notice } from '../components/Notice';

/** Leave the app for the agent's redirect URI. Replaced in tests. */
export const navigation = {
  go(url: string) {
    window.location.assign(url);
  },
};

const primary =
  'min-h-11 flex-1 rounded-lg bg-brand-ink px-4 text-[15px] font-semibold text-white focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none disabled:opacity-50';
const secondary =
  'min-h-11 flex-1 rounded-lg border border-line bg-surface px-4 text-[15px] font-semibold focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none disabled:opacity-50';

/**
 * Consent for connecting an AI agent to the user's account (spec 013 US1.3). Reached from the
 * server's `/oauth/authorize` after sign-in. The agent's name comes from the agent itself, so the
 * address it returns to is shown next to it. No code is issued unless the user presses 허용.
 */
export function ConnectAgentPage() {
  const search = useLocation().search.replace(/^\?/, '');
  const { data, isPending, isError } = useConsentDetails(search);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  if (isPending) return <Notice title="연결 요청을 확인하는 중이에요" />;
  if (isError || !data)
    return (
      <Notice
        role="alert"
        title="연결 요청을 확인하지 못했어요"
        body="에이전트 앱에서 연결을 처음부터 다시 시작해 주세요."
        link={{ label: '채팅 목록으로', to: '/' }}
      />
    );

  const answer = async (approve: boolean) => {
    setBusy(true);
    setFailed(false);
    try {
      navigation.go(await decideConsent(search, approve));
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <main className="flex h-full flex-col items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <h1 className="mb-2 text-[22px] font-bold">AI 에이전트 연결</h1>
        <p className="mb-5 text-[15px] leading-relaxed">
          <strong>{data.client_name}</strong>이(가) 내 다들 계정에 연결하려고 해요.
        </p>

        <dl className="mb-5 flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 text-[13px]">
          <div>
            <dt className="text-sub">연결 후 돌아갈 주소</dt>
            <dd className="font-semibold break-all">{data.redirect_host}</dd>
          </div>
          <div>
            <dt className="text-sub">요청한 권한</dt>
            <dd>
              <ul className="mt-1 list-disc pl-5">
                {data.scopes.map((s) => (
                  <li key={s.scope}>{s.label}</li>
                ))}
              </ul>
            </dd>
          </div>
          <div>
            <dt className="text-sub">대상 방</dt>
            <dd>지금 내가 속한 모든 방. 방에서 나가면 그 방에는 바로 접근할 수 없어요.</dd>
          </div>
        </dl>

        <p className="mb-5 text-[13px] leading-relaxed text-sub">
          에이전트 이름은 에이전트가 스스로 알려 준 값이에요. 위 주소가 내가 쓰는 앱인지 확인한 뒤
          허용해 주세요. 연결은 설정에서 언제든 끊을 수 있어요.
        </p>

        {failed ? (
          <p role="alert" className="mb-3 text-[13px] text-brand-ink">
            처리하지 못했어요. 잠시 후 다시 시도해 주세요.
          </p>
        ) : null}

        <div className="flex gap-3">
          <button type="button" className={secondary} disabled={busy} onClick={() => answer(false)}>
            거절
          </button>
          <button type="button" className={primary} disabled={busy} onClick={() => answer(true)}>
            허용
          </button>
        </div>
      </div>
    </main>
  );
}
