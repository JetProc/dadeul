import { useEffect, useState } from 'react';
import { useRoomApi } from '../api';
import { ActionSheet } from './ActionSheet';
import { FeltSpinner } from './FeltControls';
import { Toast } from './Toast';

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
    <>
      <ActionSheet title="초대하기" focusTitle busy={false} onDismiss={onClose}>
        <div className="flex flex-col gap-4 text-ink">
          {state.status === 'loading' ? (
            <p role="status" className="flex items-center gap-2 py-4 text-sm text-sub">
              <FeltSpinner className="border-2" />
              초대 코드를 불러오는 중이에요
            </p>
          ) : null}
          {state.status === 'failed' ? (
            <div role="alert" className="flex flex-col gap-3 py-2">
              <p className="text-sm text-sub">초대 코드를 불러오지 못했어요.</p>
              <button
                type="button"
                className="felt-control felt-press min-h-12 w-full font-semibold"
                onClick={() => setAttempt((n) => n + 1)}
              >
                다시 시도
              </button>
            </div>
          ) : null}
          {state.status === 'ready' ? (
            <>
              <p className="text-sm leading-relaxed break-keep text-sub">
                코드를 받은 친구가 채팅 목록의 "초대 코드로 참여"에 넣으면 이 방에 들어와요.
              </p>
              <div className="rounded-action border border-line bg-fill px-3.5 py-3">
                <span className="mb-1 block text-sm font-medium text-sub-chip">초대 코드</span>
                <code className="block font-mono text-sm font-semibold break-all text-ink tabular-nums select-all">
                  {state.code}
                </code>
              </div>
              {state.copied === 'failed' ? (
                <p role="alert" className="text-sm text-brand-ink">
                  복사하지 못했어요. 코드를 직접 선택해 주세요.
                </p>
              ) : null}
              <button
                type="button"
                onClick={() => copy(state.code)}
                className="felt-brand felt-press min-h-12 w-full font-semibold"
              >
                초대 코드 복사
              </button>
            </>
          ) : null}
        </div>
      </ActionSheet>
      {state.status === 'ready' && state.copied === 'yes' ? (
        <Toast
          tone="success"
          message="초대 코드를 복사했어요."
          onClose={() =>
            setState((prev) => (prev.status === 'ready' ? { ...prev, copied: 'no' } : prev))
          }
        />
      ) : null}
    </>
  );
}
