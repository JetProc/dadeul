import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { useRooms } from '../api';
import { AppTabs } from '../components/AppTabs';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { Moin } from '../components/Moin';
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
  if (isPending) content = <Notice loading title="채팅방을 불러오는 중이에요" />;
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
        visual={<Moin />}
        title="아직 채팅방이 없어요"
        body="친구들과 방을 만들고 각자의 AI 비서를 데려오세요."
        action={{ label: '첫 채팅방 만들기', onClick: () => setEntry('create') }}
        secondaryAction={{ label: '초대 코드로 참여', onClick: () => setEntry('join') }}
      />
    );
  } else {
    content = (
      <ul className="divide-y divide-line bg-surface">
        {rooms.map((room) => (
          <li key={room.id} className="bg-surface">
            <Link
              to={`/rooms/${encodeURIComponent(room.id)}`}
              className="flex items-center gap-4 px-4 py-4 hover:bg-bg focus-visible:bg-bg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-ink"
            >
              <span
                aria-hidden
                className="flex size-12 flex-none items-center justify-center rounded-2xl bg-brand-soft text-base font-semibold text-brand-ink-soft"
              >
                {room.name.slice(0, 1)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className="truncate text-base font-semibold">{room.name}</span>
                  <span className="flex-none text-meta text-sub">
                    멤버 {room.memberCount}명
                    {room.agentCount === undefined ? null : ` · AI ${room.agentCount}개`}
                  </span>
                  {room.lastMessageAt ? (
                    <time
                      dateTime={room.lastMessageAt}
                      className="ml-auto flex-none text-meta tabular-nums text-sub"
                    >
                      {formatActivity(room.lastMessageAt)}
                    </time>
                  ) : null}
                </span>
                {room.lastMessage ? (
                  <span className="mt-1 block truncate text-sm text-sub">{room.lastMessage}</span>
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
      <header className="grid grid-cols-[1fr_auto] items-center gap-x-2 border-b border-line bg-surface px-4 pt-[max(env(safe-area-inset-top),16px)] pb-3">
        <h1 className="text-title font-semibold tracking-tight">채팅</h1>
        <Link
          to="/sign-out"
          className="-my-2 inline-flex min-h-11 items-center px-2 text-sm text-sub"
        >
          로그아웃
        </Link>
        <nav aria-label="채팅방 참여" className="col-span-full mt-2 flex items-center gap-2">
          <button
            type="button"
            aria-pressed={entry === 'create'}
            onClick={() => setEntry(entry === 'create' ? null : 'create')}
            className="inline-flex min-h-11 items-center rounded-xl bg-brand-soft px-4 text-sm font-semibold text-brand-ink"
          >
            방 만들기
          </button>
          <button
            type="button"
            aria-pressed={entry === 'join'}
            onClick={() => setEntry(entry === 'join' ? null : 'join')}
            className="inline-flex min-h-11 items-center rounded-xl bg-brand-soft px-4 text-sm font-semibold text-brand-ink"
          >
            코드로 참여
          </button>
        </nav>
      </header>
      {entry ? <RoomEntryForm key={entry} mode={entry} onCancel={() => setEntry(null)} /> : null}
      <ConnectionBanner />
      {rooms && isError ? (
        <p role="alert" className="flex items-center gap-2 bg-fill px-4 py-1 text-meta">
          최신 목록을 불러오지 못했어요.
          <button
            type="button"
            className="min-h-11 px-2 font-semibold text-brand-ink"
            onClick={() => refetch()}
          >
            다시 시도
          </button>
        </p>
      ) : null}
      <main className="min-h-0 flex-1 overflow-y-auto bg-surface">{content}</main>
      <AppTabs />
    </div>
  );
}
