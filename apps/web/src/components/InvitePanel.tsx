import { useEffect, useState } from 'react';
import { useRoomApi } from '../api';
import { FeltSpinner } from './FeltControls';

type State =
  | { status: 'loading' }
  | { status: 'ready'; code: string; copied: 'no' | 'yes' | 'failed' }
  | { status: 'failed' };

/**
 * The room's invite code with a copy button, for members (spec 020 US2). The code lives only in
 * this component's state: not in the URL, the query cache, storage or logs.
 */
export function InvitePanel({ roomId, onClose }: { roomId: string; onClose: () => void }) {
  const api = useRoomApi();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` reloads after a failure
  useEffect(() => {
    let live = true;
    setState({ status: 'loading' });
    api.getInviteCode(roomId).then(
      (code) => live && setState({ status: 'ready', code, copied: 'no' }),
      () => live && setState({ status: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [api, roomId, attempt]);

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setState({ status: 'ready', code, copied: 'yes' });
    } catch {
      setState({ status: 'ready', code, copied: 'failed' });
    }
  };

  return (
    <section
      aria-label="초대하기"
      className="felt-strip flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 text-meta text-ink"
    >
      {state.status === 'loading' ? (
        <p role="status" className="flex items-center gap-2">
          <FeltSpinner className="border-2" />
          초대 코드를 불러오는 중이에요
        </p>
      ) : null}
      {state.status === 'failed' ? (
        <p role="alert" className="flex items-center gap-2">
          초대 코드를 불러오지 못했어요.
          <button
            type="button"
            className="min-h-11 px-2 font-semibold text-brand-ink"
            onClick={() => setAttempt((n) => n + 1)}
          >
            다시 시도
          </button>
        </p>
      ) : null}
      {state.status === 'ready' ? (
        <>
          <span className="text-sub">초대 코드</span>
          <code className="felt-chip rounded-chip px-2 py-1 text-sm font-semibold tabular-nums select-all">
            {state.code}
          </code>
          <button
            type="button"
            onClick={() => copy(state.code)}
            className="felt-brand felt-press min-h-11 rounded-md bg-brand px-3 text-sm font-semibold text-on-brand hover:bg-brand-ink"
          >
            복사
          </button>
          <span role="status" className="text-sub">
            {state.copied === 'yes'
              ? '복사했어요'
              : state.copied === 'failed'
                ? '복사하지 못했어요. 코드를 직접 선택해 주세요.'
                : ''}
          </span>
          <p className="w-full text-sub">
            코드를 받은 친구가 채팅 목록의 "코드로 참여"에 넣으면 이 방에 들어와요.
          </p>
        </>
      ) : null}
      <button
        type="button"
        onClick={onClose}
        className="felt-control felt-press ml-auto min-h-11 px-3 text-sm text-sub-chip"
      >
        닫기
      </button>
    </section>
  );
}
