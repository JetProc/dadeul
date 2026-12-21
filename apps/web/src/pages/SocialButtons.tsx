import { useMutation } from '@tanstack/react-query';
import { type SocialProvider, startSocial } from '../api/auth';

export const authButton =
  'felt-brand felt-press min-h-12 w-full rounded-action bg-brand px-4 py-2 text-base font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50';

// Show just the symbols from Kakao's large wide and Google's light pill button assets.
const signInStyle = {
  kakao: {
    label: '카카오 로그인',
    button: 'bg-[#fee500] text-black/85',
    symbol: "bg-[url('/kakao-login.png')] bg-size-[300px_45px] bg-position-[-13.5px_-12.5px]",
  },
  google: {
    label: 'Google로 로그인',
    button: 'border border-[#747775] bg-white text-[#1f1f1f]',
    symbol: "bg-[url('/google-login.png')] bg-size-[40px_40px] bg-center",
  },
};

export function SocialButtons({
  providers,
  purpose,
  next,
  handoff,
}: {
  providers: SocialProvider[];
  purpose: 'start' | 'link' | 'migrate';
  next?: string;
  handoff?: string | null;
}) {
  const action = useMutation({
    mutationFn: (provider: SocialProvider) =>
      startSocial(provider, purpose, {
        ...(next ? { next } : {}),
        ...(handoff ? { handoff } : {}),
      }),
  });
  const signingIn = purpose === 'start';
  return (
    <div className="flex flex-col gap-3">
      {providers.map((provider) => (
        <button
          key={provider}
          type="button"
          className={
            signingIn
              ? `felt-press flex min-h-12 w-full items-center justify-center gap-2.5 rounded-action px-4 text-base font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink disabled:opacity-60 ${signInStyle[provider].button}`
              : authButton
          }
          aria-busy={action.isPending && action.variables === provider}
          disabled={action.isPending}
          onClick={() => action.mutate(provider)}
        >
          {signingIn ? (
            <>
              <span
                aria-hidden="true"
                className={`size-5 shrink-0 bg-no-repeat ${signInStyle[provider].symbol}`}
              />
              {signInStyle[provider].label}
            </>
          ) : provider === 'kakao' ? (
            '카카오로 연결하기'
          ) : (
            'Google로 연결하기'
          )}
        </button>
      ))}
      {!providers.length || action.isError ? (
        <p role="alert" className="text-sm text-brand-ink">
          {signingIn && action.variables
            ? `${signInStyle[action.variables].label}을 시작하지 못했어요. 다시 시도해 주세요.`
            : '지금은 로그인 서비스를 이용할 수 없어요. 잠시 후 다시 시도해 주세요.'}
        </p>
      ) : null}
    </div>
  );
}
