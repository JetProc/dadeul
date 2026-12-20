import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { useRooms } from '../api';
import { AppTabs } from '../components/AppTabs';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { Icon } from '../components/Icon';
import { Moin } from '../components/Moin';
import { Notice } from '../components/Notice';
import { ReadOnlyBanner } from '../components/ReadOnlyBanner';
import { RoomEntryForm, type RoomEntryMode } from '../components/RoomEntryForm';
import { useRoomAiGate } from '../features/gate/use-room-ai-gate';

const timeFormat = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });

/** Today's time, "어제", this year's date, or the full date for older activity. */
export function formatActivity(iso: string, now = new Date()): string {
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return '';
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = new Date(at.getFullYear(), at.getMonth(), at.getDate());
  const days = Math.round((today.getTime() - day.getTime()) / 86_400_000);
  if (days === 0) return timeFormat.format(at);
  if (days === 1) return '어제';
  if (at.getFullYear() === now.getFullYear()) return `${at.getMonth() + 1}월 ${at.getDate()}일`;
  return `${at.getFullYear()}. ${at.getMonth() + 1}. ${at.getDate()}.`;
}

const iconButton =
  'felt-control felt-round felt-press inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink';

export function ChatListPage() {
  const { data: rooms, isPending, isError, refetch, isFetching } = useRooms();
  const [entry, setEntry] = useState<RoomEntryMode | null>(null);
  const gate = useRoomAiGate();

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
        action={
          gate.readOnly
            ? undefined
            : { label: '첫 채팅방 만들기', onClick: () => setEntry('create') }
        }
        secondaryAction={
          gate.readOnly ? undefined : { label: '초대 코드로 참여', onClick: () => setEntry('join') }
        }
      />
    );
  } else {
    content = (
      <ul className="room-list mx-3 mt-3 overflow-hidden rounded-card border border-line bg-surface">
        {rooms.map((room) => (
          <li key={room.id} className="room-list-item">
            <Link
              to={`/rooms/${encodeURIComponent(room.id)}`}
              aria-label={`${room.name}, 멤버 ${room.memberCount}명${room.agentCount === undefined ? '' : `, AI ${room.agentCount}개`}`}
              className="flex items-center gap-3 px-3.5 py-3 transition-colors hover:bg-fill/60 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-brand-ink"
            >
              <span
                aria-hidden
                className="felt-room-avatar felt-soft-brand flex size-12 flex-none items-center justify-center rounded-card border border-line bg-brand-soft text-base font-semibold text-brand-ink"
              >
                {room.name.slice(0, 1)}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-baseline gap-1">
                    <span className="truncate text-base font-semibold text-ink">{room.name}</span>
                    <span className="shrink-0 text-meta text-sub-chip tabular-nums">
                      {room.memberCount}
                      {room.agentCount === undefined ? '' : ` · AI ${room.agentCount}`}
                    </span>
                  </span>
                  {room.lastMessageAt ? (
                    <time
                      dateTime={room.lastMessageAt}
                      className="flex-none text-meta text-sub-chip tabular-nums"
                    >
                      {formatActivity(room.lastMessageAt)}
                    </time>
                  ) : null}
                </span>
                {room.lastMessage ? (
                  <span className="block truncate text-sm text-sub-chip">{room.lastMessage}</span>
                ) : null}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="felt-screen mx-auto flex h-full w-full max-w-[640px] flex-col">
      <header className="room-list-header sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line px-4 pt-[max(env(safe-area-inset-top),12px)] pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <Moin variant="mark" size={36} />
          <h1 className="truncate font-title text-title font-bold text-ink">채팅</h1>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="방 만들기"
            aria-pressed={entry === 'create'}
            disabled={gate.readOnly}
            onClick={() => setEntry(entry === 'create' ? null : 'create')}
            className={`${iconButton} disabled:opacity-50 ${entry === 'create' ? 'felt-brand text-on-brand' : 'text-ink'}`}
          >
            <Icon name="plus" size={20} />
          </button>
          <button
            type="button"
            aria-label="코드로 참여"
            aria-pressed={entry === 'join'}
            disabled={gate.readOnly}
            onClick={() => setEntry(entry === 'join' ? null : 'join')}
            className={`${iconButton} disabled:opacity-50 ${entry === 'join' ? 'felt-brand text-on-brand' : 'text-ink'}`}
          >
            <Icon name="link" size={19} />
          </button>
        </div>
      </header>
      {gate.readOnly ? <ReadOnlyBanner /> : null}
      {entry && !gate.readOnly ? (
        <RoomEntryForm key={entry} mode={entry} onCancel={() => setEntry(null)} />
      ) : null}
      <ConnectionBanner />
      {rooms && isError ? (
        <p role="alert" className="flex items-center gap-2 bg-fill px-4 py-1 text-meta text-ink">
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
      <main className="min-h-0 flex-1 overflow-y-auto">{content}</main>
      <AppTabs />
    </div>
  );
}
