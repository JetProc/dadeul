import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { useRooms } from '../api';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { Notice } from '../components/Notice';
import { RoomEntryForm, type RoomEntryMode } from '../components/RoomEntryForm';

const timeFormat = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
const dateFormat = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric' });

/** Time for today's messages, the date for older ones. */
export function formatActivity(iso: string, now = new Date()): string {
  const at = new Date(iso);
  return at.toDateString() === now.toDateString() ? timeFormat.format(at) : dateFormat.format(at);
}

export function ChatListPage() {
  const { data: rooms, isPending, isError, refetch, isFetching } = useRooms();
  const [entry, setEntry] = useState<RoomEntryMode | null>(null);

  let content: ReactNode;
  if (isPending) content = <Notice title="채팅방을 불러오는 중이에요" />;
  else if (!rooms) {
    content = (
      <Notice
        role="alert"
        title="채팅방을 불러오지 못했어요"
        body="잠시 후 다시 시도해 주세요."
        action={{ label: isFetching ? '다시 불러오는 중' : '다시 시도', onClick: () => refetch() }}
      />
    );
  } else if (rooms.length === 0) {
    content = (
      <Notice
        title="아직 채팅방이 없어요"
        body="친구들과 방을 만들고 각자의 AI 비서를 데려오세요."
      />
    );
  } else {
    content = (
      <ul>
        {rooms.map((room) => (
          <li key={room.id} className="border-b border-line bg-surface">
            <Link
              to={`/rooms/${encodeURIComponent(room.id)}`}
              className="flex items-center gap-3.5 px-4 py-4 hover:bg-bg focus-visible:bg-bg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-ink"
            >
              <span
                aria-hidden
                className="flex size-12 flex-none items-center justify-center rounded-2xl bg-brand-soft text-[15px] font-semibold text-brand-ink-soft"
              >
                {room.name.slice(0, 1)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-1.5">
                  <span className="truncate text-base font-semibold">{room.name}</span>
                  <span className="flex-none text-[12px] text-sub">
                    멤버 {room.memberCount}명
                    {room.agentCount === undefined ? null : ` · AI ${room.agentCount}개`}
                  </span>
                  {room.lastMessageAt ? (
                    <time
                      dateTime={room.lastMessageAt}
                      className="ml-auto flex-none text-[11px] text-sub"
                    >
                      {formatActivity(room.lastMessageAt)}
                    </time>
                  ) : null}
                </span>
                {room.lastMessage ? (
                  <span className="mt-1 block truncate text-[13px] text-sub">
                    {room.lastMessage}
                  </span>
                ) : null}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-[640px] flex-col bg-surface">
      <header className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-x-1 border-b border-line bg-surface px-4 pt-[max(env(safe-area-inset-top),12px)] pb-3">
        <h1 className="text-2xl font-bold">채팅</h1>
        <Link
          to="/settings/agents"
          className="-my-2 ml-auto inline-flex min-h-11 items-center px-2 text-[13px] text-sub"
        >
          내 AI 연결
        </Link>
        <Link
          to="/settings/account"
          className="-my-2 inline-flex min-h-11 items-center px-2 text-[13px] text-sub"
        >
          계정
        </Link>
        <Link
          to="/sign-out"
          className="-my-2 inline-flex min-h-11 items-center px-2 text-[13px] text-sub"
        >
          로그아웃
        </Link>
        <nav aria-label="채팅방 참여" className="col-span-full mt-2 flex items-center gap-2">
          {' '}
          <button
            type="button"
            aria-pressed={entry === 'create'}
            onClick={() => setEntry(entry === 'create' ? null : 'create')}
            className="-my-2 inline-flex min-h-11 items-center px-2 text-[13px] font-semibold text-brand-ink"
          >
            방 만들기
          </button>
          <button
            type="button"
            aria-pressed={entry === 'join'}
            onClick={() => setEntry(entry === 'join' ? null : 'join')}
            className="-my-2 inline-flex min-h-11 items-center px-2 text-[13px] font-semibold text-brand-ink"
          >
            코드로 참여
          </button>
        </nav>
      </header>
      {entry ? <RoomEntryForm key={entry} mode={entry} onCancel={() => setEntry(null)} /> : null}
      <ConnectionBanner />
      {rooms && isError ? (
        <p role="alert" className="flex items-center gap-2 bg-fill px-4 py-2 text-[12px]">
          최신 목록을 불러오지 못했어요.
          <button type="button" className="font-semibold text-brand-ink" onClick={() => refetch()}>
            다시 시도
          </button>
        </p>
      ) : null}
      <main className="flex flex-1 flex-col overflow-y-auto">{content}</main>
    </div>
  );
}
