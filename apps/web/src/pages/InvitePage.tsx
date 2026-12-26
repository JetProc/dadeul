import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { subscribeAiConnectionChanged } from '../api/ai-events';
import { useMe } from '../api/auth';
import { acquireChatSocket } from '../api/chat-socket';
import { ApiError, apiFetch } from '../api/http';
import { Notice } from '../components/Notice';
import { PublicCard } from '../components/PublicCard';
import { connectPathWithNext, invitePath } from '../features/gate/safe-next';
import { usePageTitle } from './RootLayout';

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
 * "참여하기" click. Never joins automatically. Returning after connecting (`?resume=1`) resolves
 * the existing server intent first and never reissues/overwrites it.
 */
export function InvitePage() {
  usePageTitle('초대받은 방에 참여하기');
  const params = useParams<{ code?: string }>();
  const code = params.code ?? '';
  const [searchParams] = useSearchParams();
  const resume = searchParams.get('resume') === '1';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useMe();

  const [enteredCode, setEnteredCode] = useState('');
  const [intentState, setIntentState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [resolveState, setResolveState] = useState<ResolveState>({ status: 'idle' });
  const [resolveTicket, setResolveTicket] = useState(0);
  const [joining, setJoining] = useState(false);
  const [hardError, setHardError] = useState<string | null>(null);
  const [forceConnect, setForceConnect] = useState(false);
  const savedFor = useRef<string | null>(null);
  const saving = useRef(false);
  const resolvedKey = useRef<string | null>(null);

  const signedIn = Boolean(me.data?.displayName);
  const userId = me.data?.id;
  const aiGate = me.data?.aiGate;
  const refreshFailed = Boolean(aiGate) && me.isError;
  const connected = aiGate?.connected ?? true;
  const aiReady = connected && !refreshFailed;

  const saveIntent = useCallback(async () => {
    if (!code || saving.current) return;
    saving.current = true;
    setIntentState('saving');
    try {
      await apiFetch<{ status: 'received' }>('/invite/intents', {
        method: 'POST',
        body: { code },
      });
      savedFor.current = code;
      setIntentState('saved');
    } catch {
      savedFor.current = null;
      setIntentState('failed');
    } finally {
      saving.current = false;
    }
  }, [code]);

  const resolveIntent = useCallback(async () => {
    if (!code) return;
    setResolveState({ status: 'loading' });
    setHardError(null);
    try {
      const data = await apiFetch<{ status?: string; room_name: string; expires_at: string }>(
        '/invite/intents/resolve',
        {
          method: 'POST',
          body: { code },
        },
      );
      if (data.status === 'ready' || data.status === undefined) {
        setResolveState({
          status: 'ready',
          room_name: data.room_name,
          expires_at: data.expires_at,
        });
      } else {
        setResolveState({ status: 'error' });
      }
    } catch {
      setResolveState({ status: 'error' });
    }
  }, [code]);

  useEffect(() => {
    if (!userId) return;
    const shared = acquireChatSocket();
    shared.socket.connect();
    return () => shared.release();
  }, [userId]);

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
    if (!code || resume) return;
    if (savedFor.current === code) return;
    void saveIntent();
  }, [code, resume, saveIntent]);

  useEffect(() => {
    if (!code || !aiReady || !signedIn || forceConnect) return;
    if (!resume && intentState !== 'saved') return;
    const key = `${code}:${resolveTicket}`;
    if (resolvedKey.current === key) return;
    resolvedKey.current = key;
    void resolveIntent();
  }, [code, signedIn, aiReady, forceConnect, resume, intentState, resolveTicket, resolveIntent]);

  useEffect(() => {
    if (!aiReady || !signedIn || forceConnect) {
      resolvedKey.current = null;
      setResolveState({ status: 'idle' });
    }
  }, [aiReady, signedIn, forceConnect]);

  useEffect(() => {
    if (me.data?.aiGate?.connected === false || me.isError) setForceConnect(false);
  }, [me.data?.aiGate?.connected, me.isError]);

  function retryResolve() {
    setHardError(null);
    setResolveState({ status: 'idle' });
    resolvedKey.current = null;
    setResolveTicket((ticket) => ticket + 1);
  }

  function submitCode(event: FormEvent) {
    event.preventDefault();
    const next = enteredCode.trim();
    if (!next) return;
    navigate(invitePath(next));
  }

  async function join() {
    if (joining || !code || resolveState.status !== 'ready') return;
    setJoining(true);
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
        resolvedKey.current = null;
        setForceConnect(true);
        void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
      } else {
        resolvedKey.current = `${code}:${resolveTicket}`;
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
      <PublicCard title="초대받은 방에 참여하기" standaloneBackTo="/">
        <form onSubmit={submitCode} className="flex flex-col gap-3">
          <label htmlFor="invite-code" className="text-sm font-semibold text-sub">
            초대 코드
          </label>
          <input
            id="invite-code"
            value={enteredCode}
            onChange={(event) => setEnteredCode(event.target.value)}
            autoComplete="off"
            className="felt-input min-h-12 w-full px-3 py-2 text-base text-ink"
          />
          <button
            type="submit"
            disabled={!enteredCode.trim()}
            className="felt-brand felt-press min-h-12 rounded-action bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50"
          >
            계속하기
          </button>
        </form>
      </PublicCard>
    );
  }

  if (intentState === 'failed') {
    return (
      <PublicCard title="초대받은 방에 참여하기" standaloneBackTo="/">
        <Notice
          role="alert"
          title={INVITE_MESSAGES.unavailable}
          action={{ label: '다시 시도', onClick: () => void saveIntent() }}
        />
      </PublicCard>
    );
  }

  if (resolveState.status === 'error') {
    return (
      <PublicCard title="초대받은 방에 참여하기" standaloneBackTo="/">
        <Notice
          role="alert"
          title={INVITE_MESSAGES.unavailable}
          action={{ label: '다시 시도', onClick: retryResolve }}
        />
      </PublicCard>
    );
  }

  if (hardError) {
    return (
      <PublicCard title="초대받은 방에 참여하기" standaloneBackTo="/">
        <Notice
          role="alert"
          title={hardError}
          action={{ label: '다시 시도', onClick: retryResolve }}
        />
      </PublicCard>
    );
  }

  if (!resume && (intentState === 'saving' || intentState === 'idle')) {
    return (
      <PublicCard title="초대받은 방에 참여하기" standaloneBackTo="/">
        <Notice loading title="초대를 준비하는 중이에요" />
      </PublicCard>
    );
  }

  if (me.isPending) {
    return (
      <PublicCard title="초대받은 방에 참여하기" standaloneBackTo="/">
        <Notice loading title="로그인 상태를 확인하는 중이에요" />
      </PublicCard>
    );
  }

  const returnPath = invitePath(code, { resume: true });

  if (!me.data?.displayName) {
    return (
      <PublicCard title="초대받은 방에 참여하기" standaloneBackTo="/">
        <p className="text-sm leading-relaxed text-sub">초대에 참여하려면 먼저 로그인해 주세요.</p>
        <Link
          to={`/sign-in?next=${encodeURIComponent(returnPath)}`}
          className="felt-brand felt-press inline-flex min-h-12 items-center justify-center rounded-action bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink"
        >
          로그인하기
        </Link>
      </PublicCard>
    );
  }

  if (!aiReady || forceConnect) {
    return (
      <PublicCard title="초대받은 방에 참여하기" standaloneBackTo="/">
        <p className="text-base leading-relaxed text-ink">{INVITE_MESSAGES.connect_required}</p>
        <Link
          to={connectPathWithNext(returnPath)}
          className="felt-brand felt-press inline-flex min-h-12 items-center justify-center rounded-action bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink"
        >
          {INVITE_MESSAGES.connect_action}
        </Link>
      </PublicCard>
    );
  }

  if (resolveState.status === 'loading' || resolveState.status === 'idle') {
    return (
      <PublicCard title="초대받은 방에 참여하기" standaloneBackTo="/">
        <Notice loading title="초대 정보를 확인하는 중이에요" />
      </PublicCard>
    );
  }

  return (
    <PublicCard title="초대받은 방에 참여하기" standaloneBackTo="/">
      <p className="text-sm text-sub">초대받은 방</p>
      <h2 className="font-title text-[22px] leading-tight font-bold break-keep text-ink">
        {resolveState.room_name}
      </h2>
      <p className="text-sm leading-relaxed text-sub">
        이 방에 참여하려면 아래 버튼을 눌러 주세요.
      </p>
      <button
        type="button"
        disabled={joining}
        onClick={() => void join()}
        className="felt-brand felt-press inline-flex min-h-12 items-center justify-center rounded-action bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50"
      >
        {joining ? '참여하는 중' : '참여하기'}
      </button>
    </PublicCard>
  );
}
