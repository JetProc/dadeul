import type { ReplyProgress } from '@dadeul/room-protocol';
import { useCallback, useEffect, useState } from 'react';
import type { Member, Message, RoomApi } from '../api';
import { AiBadge, aiName } from './AiAvatar';
import { Moin } from './Moin';

const labels = {
  reading: '방 읽는 중',
  calendar: '일정 확인 중',
  writing: '답 쓰는 중',
  thinking: '생각 중…',
  failed: '답을 받지 못했어요',
  handoff: '주인 실행 대기',
  done: '',
};
export type Waiting = ReplyProgress & { since: number };
export function useReplies(api: RoomApi, roomId: string, messages: Message[]) {
  const [rows, set] = useState<Waiting[]>([]);
  useEffect(
    () =>
      api.subscribeProgress?.((p) => {
        if (p.roomId !== roomId) return;
        const now = Date.now();
        set((old) => {
          const same = (r: Waiting) => r.requestId === p.requestId && r.ownerId === p.ownerId;
          const rest = old.filter((r) => !same(r));
          return p.stage === 'done'
            ? rest
            : [
                ...rest,
                {
                  ...p,
                  since: old.find(same)?.stage === 'failed' ? now : (old.find(same)?.since ?? now),
                },
              ];
        });
      }),
    [api, roomId],
  );
  useEffect(() => {
    set((old) =>
      old.filter(
        (r) =>
          !messages.some(
            (m) =>
              m.kind === 'text' &&
              (m.replyTo === r.requestId || m.bundleId === r.requestId) &&
              m.senderId === r.ownerId,
          ),
      ),
    );
  }, [messages]);
  const clear = useCallback(() => set([]), []);
  return {
    rows,
    clear,
    retry: async (row: Waiting) => {
      if (!(await api.retryMention?.(row))) set((old) => old.filter((r) => r !== row));
    },
  };
}
function Delay({ since }: { since: number }) {
  const [slow, set] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => set(true), Math.max(0, since + 30000 - Date.now()));
    return () => clearTimeout(timer);
  }, [since]);
  return slow ? <small className="text-footnote text-sub-chip">조금 걸려요</small> : null;
}
export function PendingReplies({
  rows,
  member,
  retry,
  disabled,
}: {
  rows: Waiting[];
  member: (id: string) => Member;
  retry: (row: Waiting) => void;
  disabled: boolean;
}) {
  if (!rows.length) return null;
  return (
    <div className="mt-3 flex items-start gap-2">
      <Moin variant="avatar" size={36} />
      <div
        role="status"
        className="felt-bubble felt-bubble-ai flex min-w-0 flex-col gap-2 rounded-bubble rounded-tl-[4px] border border-ai-line border-l-2 border-l-ai-accent bg-ai-surface px-4 py-3 text-sm text-on-ai-surface [overflow-wrap:anywhere]"
      >
        {rows.map((row) => (
          <div key={row.ownerId} className="flex flex-wrap items-center gap-2">
            <AiBadge />
            <strong className="font-semibold">{aiName(member(row.ownerId))}</strong>
            <span className="text-footnote text-sub-chip">{labels[row.stage]}</span>
            {row.stage === 'failed' ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() => retry(row)}
                className="min-h-12 px-1 text-sm font-semibold text-brand-ink disabled:opacity-50"
              >
                다시 요청
              </button>
            ) : row.stage === 'handoff' ? null : (
              <Delay since={row.since} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
