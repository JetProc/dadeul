import { Link } from 'react-router';
import { useRooms } from '../api';

const timeFormat = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });

export function ChatListPage() {
  const { data: rooms, isPending } = useRooms();

  return (
    <div className="mx-auto flex h-full w-full max-w-[640px] flex-col">
      <header className="border-b border-line bg-surface px-4 pt-[max(env(safe-area-inset-top),12px)] pb-3">
        <h1 className="text-[17px] font-semibold">채팅</h1>
      </header>

      <main className="flex-1 overflow-y-auto">
        {isPending ? null : rooms && rooms.length > 0 ? (
          <ul>
            {rooms.map((room) => (
              <li key={room.id} className="border-b border-line bg-surface">
                <Link
                  to={`/rooms/${room.id}`}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-bg focus-visible:bg-bg focus-visible:outline-none"
                >
                  <span
                    aria-hidden
                    className="flex size-11 flex-none items-center justify-center rounded-2xl bg-brand-soft text-[15px] font-semibold text-brand-ink"
                  >
                    {room.name.slice(0, 1)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-1.5">
                      <span className="truncate text-[15px] font-semibold">{room.name}</span>
                      <span className="flex-none text-[12px] text-sub">
                        멤버 {room.memberCount}명 · AI {room.agentCount}개
                      </span>
                      {room.lastMessageAt ? (
                        <time
                          dateTime={room.lastMessageAt}
                          className="ml-auto flex-none text-[11px] text-sub"
                        >
                          {timeFormat.format(new Date(room.lastMessageAt))}
                        </time>
                      ) : null}
                    </span>
                    {room.lastMessage ? (
                      <span className="mt-0.5 block truncate text-[13px] text-sub">
                        {room.lastMessage}
                      </span>
                    ) : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-1 px-8 text-center">
            <p className="text-[15px] font-semibold">아직 채팅방이 없어요</p>
            <p className="text-[13px] leading-relaxed text-sub">
              친구들과 방을 만들고 각자의 AI 비서를 데려오세요.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
