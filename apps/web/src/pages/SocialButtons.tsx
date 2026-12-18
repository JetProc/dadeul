import { useMutation } from '@tanstack/react-query';
import { type SocialProvider, startSocial } from '../api/auth';

export const authButton =
  'felt-brand felt-press min-h-11 w-full rounded-md bg-brand px-4 py-2 text-base font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50';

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
  const verb = purpose === 'start' ? '계속하기' : '연결하기';
  return (
    <div className="flex flex-col gap-3">
      {providers.map((provider) => (
        <button
          key={provider}
          type="button"
          className={authButton}
          disabled={action.isPending}
          onClick={() => action.mutate(provider)}
        >
          {provider === 'kakao' ? '카카오로' : 'Google로'} {verb}
        </button>
      ))}
      {!providers.length || action.isError ? (
        <p role="alert" className="text-sm text-brand-ink">
          지금은 로그인 서비스를 이용할 수 없어요. 잠시 후 다시 시도해 주세요.
        </p>
      ) : null}
    </div>
  );
}
