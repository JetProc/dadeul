import { useRooms } from '../lib/rooms';

export function ChatListPage() {
  const { data: rooms, isPending } = useRooms();

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-line bg-surface px-4 pt-[max(env(safe-area-inset-top),12px)] pb-3">
        <h1 className="text-[17px] font-semibold">채팅</h1>
      </header>

      <main className="flex-1 overflow-y-auto">
        {isPending ? null : rooms && rooms.length > 0 ? (
          <ul>
            {rooms.map((room) => (
              <li key={room.id} className="border-b border-line bg-surface px-4 py-3">
                <div className="text-[15px] font-semibold">{room.name}</div>
                {room.lastMessage ? (
                  <div className="mt-0.5 truncate text-[13px] text-sub">{room.lastMessage}</div>
                ) : null}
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
