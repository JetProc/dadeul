import { UserRound } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { type RoomSummary, useRooms } from '../api';
import { useMe } from '../api/auth';
import { toneFor } from '../api/live-room-api';
import { AppTabs } from '../components/AppTabs';
import { Avatar } from '../components/Avatar';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { Icon } from '../components/Icon';
import { MetaList } from '../components/MetaList';
import { Moin } from '../components/Moin';
import { Notice } from '../components/Notice';
import { ReadOnlyBanner } from '../components/ReadOnlyBanner';
import { RoomEntryForm, type RoomEntryMode } from '../components/RoomEntryForm';
import { useRoomAiGate } from '../features/gate/use-room-ai-gate';
import { fromState } from '../lib/navigation';
import { usePageTitle } from './RootLayout';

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
  'felt-press inline-flex size-12 shrink-0 items-center justify-center rounded-full hover:bg-fill active:bg-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink';

function SoloAvatar({ name }: { name: string }) {
  const { data: me } = useMe();
  return (
    <Avatar
      name={name}
      photoId={me?.photoId}
      tone={me ? toneFor(me.id, me.avatarColor) : 1}
      size="room"
      decorative
    />
  );
}

function RoomAvatar({ room }: { room: RoomSummary }) {
  const members = room.previewMembers ?? [];
  if (!members.length) {
    // Only the viewer is in the room: show their own felt avatar like any other room.
    return <SoloAvatar name={room.name} />;
  }
  const pair = members.length === 2;
  return (
    <span
      aria-hidden
      className={`relative grid size-12 shrink-0 ${members.length > 2 ? 'grid-cols-2 gap-0.5' : ''}`}
    >
      {members.map((member, index) => (
        <span
          key={member.id}
          className={
            pair
              ? `absolute rounded-[9px] ring-2 ring-bg ${index === 0 ? 'left-0 top-0' : 'right-0 bottom-0'}`
              : members.length === 3 && index === 0
                ? 'col-span-2 justify-self-center'
                : ''
          }
        >
          <Avatar
            name={member.name}
            photoId={member.photoId}
            tone={member.tone}
            size={members.length === 1 ? 'room' : pair ? 'pair' : 'tile'}
            decorative
          />
        </span>
      ))}
    </span>
  );
}

export function ChatListPage() {
  usePageTitle('채팅');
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
      <ul className="room-list">
        {rooms.map((room) => (
          <li key={room.id} className="room-list-item">
            <Link
              to={`/rooms/${encodeURIComponent(room.id)}`}
              state={fromState('/')}
              aria-label={`${room.name}, 멤버 ${room.memberCount}명${room.agentCount === undefined ? '' : `, AI ${room.agentCount}개`}`}
              className="flex items-start gap-3 px-4 py-3.5 transition-colors hover:bg-fill active:bg-brand-soft focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-brand-ink"
            >
              <RoomAvatar room={room} />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-baseline gap-1">
                    <span className="truncate text-base font-semibold text-ink">{room.name}</span>
                    <MetaList
                      className="shrink-0 self-center text-meta text-sub-chip tabular-nums"
                      items={[
                        <span key="people" className="inline-flex items-center gap-0.5">
                          <UserRound aria-hidden size={12} strokeWidth={2.4} />
                          {room.memberCount}
                        </span>,
                        room.agentCount === undefined ? null : `AI ${room.agentCount}`,
                      ]}
                    />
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
    <div className="felt-screen mx-auto flex h-full w-full max-w-[640px] flex-col bg-bg">
      <header className="room-list-header sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line px-2 pt-[max(env(safe-area-inset-top),12px)] pb-3">
        <div className="flex min-w-0 items-center gap-1">
          <Moin variant="mark" size={32} />
          <h1 className="truncate font-title text-title font-bold text-ink">채팅</h1>
        </div>
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            aria-label="방 만들기"
            aria-haspopup="dialog"
            disabled={gate.readOnly}
            onClick={() => setEntry('create')}
            className={`${iconButton} disabled:opacity-50`}
          >
            <Icon name="plus" size={24} />
          </button>
          <button
            type="button"
            aria-label="초대 코드로 참여"
            aria-haspopup="dialog"
            onClick={() => setEntry('join')}
            className={iconButton}
          >
            <Icon name="link" size={22} />
          </button>
        </div>
      </header>
      {gate.readOnly ? <ReadOnlyBanner /> : null}
      {entry && (entry === 'join' || !gate.readOnly) ? (
        <RoomEntryForm key={entry} mode={entry} onCancel={() => setEntry(null)} />
      ) : null}
      <ConnectionBanner />
      {rooms && isError ? (
        <p
          role="alert"
          className="flex items-center gap-2 bg-fill px-4 py-1 text-footnote text-ink"
        >
          최신 목록을 불러오지 못했어요.
          <button
            type="button"
            className="min-h-12 px-2 font-semibold text-brand-ink"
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
