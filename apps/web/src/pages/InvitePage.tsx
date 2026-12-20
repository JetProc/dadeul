import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { subscribeAiConnectionChanged } from '../api/ai-events';
import { useMe } from '../api/auth';
import { ApiError, apiFetch } from '../api/http';
import { Notice } from '../components/Notice';
import { AI_GATE_ONBOARDING_PATH } from '../features/gate/allowlist';

export const INVITE_MESSAGES = {
  connect_required: '방에 참여하려면 먼저 내 AI를 연결해야 해요',
  connect_action: '내 AI 연결하기',
  unavailable: '초대 정보를 확인할 수 없어요. 초대 링크가 만료되었거나 이미 사용할 수 없어요.',
  join_failed: '초대에 참여하지 못했어요. 잠시 후 다시 시도해 주세요.',
} as const;

type ResolveState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; room_name: string; expires_at: string }
  | { status: 'error' };

interface JoinResult {
  id?: string;
  room_id?: string;
}

function isConnectionRequired(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 403) return false;
  const body = error.body as { error?: unknown } | undefined;
  return body?.error === 'ai_connection_required';
}

/**
 * `/invite/:code` (spec 046 US3): store the intent without probing room existence, ask for
 * sign-in and an active AI connection, then show only a minimal preview and wait for an explicit
 * "참여하기" click. Never joins automatically.
 */
export function InvitePage() {
  const params = useParams<{ code?: string }>();
  const code = params.code ?? '';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useMe();

  const [enteredCode, setEnteredCode] = useState('');
  const [intentState, setIntentState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [resolveState, setResolveState] = useState<ResolveState>({ status: 'idle' });
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [hardError, setHardError] = useState<string | null>(null);
  const [forceConnect, setForceConnect] = useState(false);
  const savedFor = useRef<string | null>(null);
  const resolvedFor = useRef<string | null>(null);

  const signedIn = Boolean(me.data?.displayName);
  const aiGate = me.data?.aiGate;
  const refreshFailed = Boolean(aiGate) && me.isError;
  const connected = aiGate?.connected ?? true;
  const aiReady = connected && !refreshFailed;

  useEffect(() => {
    const refresh = () => void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    const off = subscribeAiConnectionChanged(refresh);
    const onFocus = () => refresh();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      off();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [queryClient]);

  useEffect(() => {
    if (!code) return;
    if (savedFor.current === code) return;
    savedFor.current = code;
    setIntentState('saving');
    apiFetch<{ status: 'received' }>('/invite/intents', {
      method: 'POST',
      body: { code },
    }).then(
      () => setIntentState('saved'),
      () => {
        savedFor.current = null;
        setIntentState('failed');
      },
    );
  }, [code]);

  useEffect(() => {
    if (intentState !== 'saved' || !code || !signedIn || !aiReady || forceConnect) return;
    if (resolvedFor.current === code) return;
    resolvedFor.current = code;
    setResolveState({ status: 'loading' });
    apiFetch<{ status?: string; room_name: string; expires_at: string }>(
      '/invite/intents/resolve',
      {
        method: 'POST',
        body: { code },
      },
    ).then(
      (data) => {
        if (data.status === 'ready' || data.status === undefined) {
          setHardError(null);
          setResolveState({
            status: 'ready',
            room_name: data.room_name,
            expires_at: data.expires_at,
          });
        } else {
          setResolveState({ status: 'error' });
        }
      },
      () => setResolveState({ status: 'error' }),
    );
  }, [intentState, code, signedIn, aiReady, forceConnect]);

  useEffect(() => {
    if (!aiReady) {
      setResolveState({ status: 'idle' });
      resolvedFor.current = null;
    }
  }, [aiReady]);

  useEffect(() => {
    if (me.data?.aiGate?.connected === false || me.isError) setForceConnect(false);
  }, [me.data?.aiGate?.connected, me.isError]);

  function submitCode(event: FormEvent) {
    event.preventDefault();
    const next = enteredCode.trim();
    if (!next) return;
    navigate(`/invite/${encodeURIComponent(next)}`);
  }

  async function join() {
    if (joining || !code || resolveState.status !== 'ready') return;
    setJoining(true);
    setJoinError(null);
    setHardError(null);
    try {
      const room = await apiFetch<JoinResult>('/rooms/join', {
        method: 'POST',
        body: { invite_code: code },
      });
      const roomId = room.id ?? room.room_id;
      if (roomId) navigate(`/rooms/${encodeURIComponent(roomId)}`);
    } catch (error) {
      setResolveState({ status: 'idle' });
      if (isConnectionRequired(error)) {
        resolvedFor.current = null;
        setForceConnect(true);
        void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
      } else {
        // Keep the resolved key so the preview is not fetched again on its own after a failure.
        resolvedFor.current = code;
        const body =
          error instanceof ApiError ? (error.body as { error?: unknown } | undefined) : undefined;
        setHardError(
          body?.error === 'invite_intent_unavailable'
            ? INVITE_MESSAGES.unavailable
            : INVITE_MESSAGES.join_failed,
        );
      }
    } finally {
      setJoining(false);
    }
  }

  if (!code) {
    return (
      <InviteShell title="초대받은 방에 참여하기">
        <form onSubmit={submitCode} className="flex flex-col gap-3">
          <label htmlFor="invite-code" className="text-sm text-sub">
            초대 코드
          </label>
          <input
            id="invite-code"
            value={enteredCode}
            onChange={(event) => setEnteredCode(event.target.value)}
            autoComplete="off"
            className="felt-input min-h-11 w-full px-3 py-2 text-base text-ink"
          />
          <button
            type="submit"
            disabled={!enteredCode.trim()}
            className="felt-brand felt-press min-h-11 rounded-full bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50"
          >
            계속하기
          </button>
        </form>
      </InviteShell>
    );
  }

  if (intentState === 'saving' || intentState === 'idle') {
    return (
      <InviteShell title="초대받은 방에 참여하기">
        <Notice loading title="초대를 준비하는 중이에요" />
      </InviteShell>
    );
  }

  if (intentState === 'failed') {
    return (
      <InviteShell title="초대받은 방에 참여하기">
        <Notice
          role="alert"
          title={INVITE_MESSAGES.unavailable}
          action={{
            label: '다시 시도',
            onClick: () => {
              savedFor.current = null;
              setIntentState('idle');
            },
          }}
        />
      </InviteShell>
    );
  }

  if (me.isPending) {
    return (
      <InviteShell title="초대받은 방에 참여하기">
        <Notice loading title="로그인 상태를 확인하는 중이에요" />
      </InviteShell>
    );
  }

  const next = encodeURIComponent(`/invite/${encodeURIComponent(code)}`);

  if (!me.data?.displayName) {
    return (
      <InviteShell title="초대받은 방에 참여하기">
        <p className="text-sm leading-relaxed text-sub">초대에 참여하려면 먼저 로그인해 주세요.</p>
        <Link
          to={`/sign-in?next=${next}`}
          className="felt-brand felt-press inline-flex min-h-11 items-center justify-center rounded-full bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink"
        >
          로그인하기
        </Link>
      </InviteShell>
    );
  }

  if (!aiReady || forceConnect) {
    return (
      <InviteShell title="초대받은 방에 참여하기">
        <p className="text-base leading-relaxed text-ink">{INVITE_MESSAGES.connect_required}</p>
        <Link
          to={AI_GATE_ONBOARDING_PATH}
          className="felt-brand felt-press inline-flex min-h-11 items-center justify-center rounded-full bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink"
        >
          {INVITE_MESSAGES.connect_action}
        </Link>
      </InviteShell>
    );
  }

  if (resolveState.status === 'loading' || resolveState.status === 'idle') {
    return (
      <InviteShell title="초대받은 방에 참여하기">
        <Notice loading title="초대 정보를 확인하는 중이에요" />
      </InviteShell>
    );
  }

  if (hardError) {
    return (
      <InviteShell title="초대받은 방에 참여하기">
        <Notice
          role="alert"
          title={hardError}
          action={{
            label: '다시 시도',
            onClick: () => {
              resolvedFor.current = null;
              setHardError(null);
              setResolveState({ status: 'idle' });
            },
          }}
        />
      </InviteShell>
    );
  }

  if (resolveState.status === 'error') {
    return (
      <InviteShell title="초대받은 방에 참여하기">
        <Notice role="alert" title={INVITE_MESSAGES.unavailable} />
      </InviteShell>
    );
  }

  return (
    <InviteShell title="초대받은 방에 참여하기">
      <p className="text-sm text-sub">초대받은 방</p>
      <h2 className="font-title text-[22px] leading-tight font-bold break-keep text-ink">
        {resolveState.room_name}
      </h2>
      <p className="text-sm leading-relaxed text-sub">
        이 방에 참여하려면 아래 버튼을 눌러 주세요.
      </p>
      {joinError ? (
        <p role="alert" className="text-sm text-brand-ink">
          {joinError}
        </p>
      ) : null}
      <button
        type="button"
        disabled={joining}
        onClick={() => void join()}
        className="felt-brand felt-press inline-flex min-h-11 items-center justify-center rounded-full bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50"
      >
        {joining ? '참여하는 중' : '참여하기'}
      </button>
    </InviteShell>
  );
}

function InviteShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="felt-screen mx-auto flex h-full w-full max-w-[640px] flex-col">
      <main className="flex min-h-0 flex-1 items-center justify-center px-6 py-10">
        <section className="felt-surface flex w-full max-w-[420px] flex-col gap-4 rounded-card border border-line p-6">
          <h1 className="font-title text-title font-bold text-ink">{title}</h1>
          {children}
        </section>
      </main>
    </div>
  );
}
