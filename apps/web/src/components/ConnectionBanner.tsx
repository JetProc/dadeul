import { useConnection, useRoomApi } from '../api';
import { useSessionCheck } from '../api/session-check';

/** Says when the chat connection is not ready, and offers to reconnect once it stopped. */
export function ConnectionBanner() {
  const api = useRoomApi();
  const { status, readyCount } = useConnection();
  const { check } = useSessionCheck();
  if (status === 'ready') return null;

  let text: string;
  let reconnect = false;
  if (status === 'connecting' && readyCount === 0)
    text = '연결하는 중이에요. 잠시 후 보낼 수 있어요.';
  else if (status === 'stopped') {
    if (check === 'ok') {
      text = '연결이 끊겼어요. 다시 연결해 주세요.';
      reconnect = true;
    } else text = '연결 상태를 확인하는 중이에요.';
  } else text = '연결이 끊겼어요. 다시 연결하는 중이에요. 그동안은 보낼 수 없어요.';

  return (
    <div className="felt-strip flex items-center gap-2 border-b border-line px-4 py-1 text-footnote text-sub-chip">
      <p role="status" className="flex-1 break-keep">
        {text}
      </p>
      {reconnect ? (
        <button
          type="button"
          onClick={() => api.connection.reconnect()}
          className="felt-brand felt-press min-h-12 flex-none rounded-action bg-brand px-3 text-sm font-semibold text-on-brand hover:bg-brand-ink"
        >
          다시 연결
        </button>
      ) : null}
    </div>
  );
}
