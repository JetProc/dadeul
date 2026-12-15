import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  type Member,
  type Message,
  type Room,
  useCurrentUser,
  useMessages,
  useRoom,
  useSendMessage,
} from '../api';
import { CandidateVoteCard } from '../components/CandidateVoteCard';
import { Composer } from '../components/Composer';
import { ConfirmationCard } from '../components/ConfirmationCard';
import {
  AgentMessageRow,
  MyMessageRow,
  PersonMessageRow,
  SystemLine,
} from '../components/MessageRow';
import { RoomHeader } from '../components/RoomHeader';
import { SuggestionBar } from '../components/SuggestionBar';
import { WatchBar } from '../components/WatchBar';

const unknownMember = (id: string): Member => ({ id, name: '알 수 없음', tone: 1 });

export function roomSubtitle(room: Room): string {
  if (room.status) return room.status;
  const agents = room.members.filter((m) => m.service).length;
  return `멤버 ${room.members.length}명 · AI ${agents}개`;
}

export function ChatRoomPage() {
  const { roomId = '' } = useParams();
  return <ChatRoom key={roomId} roomId={roomId} />;
}

function ChatRoom({ roomId }: { roomId: string }) {
  const room = useRoom(roomId);
  const messages = useMessages(roomId);
  const me = useCurrentUser();
  const send = useSendMessage();
  const [draft, setDraft] = useState('');
  const [suggestionDismissed, setSuggestionDismissed] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  const messageCount = messages.data?.length ?? 0;
  useEffect(() => {
    const log = logRef.current;
    if (log && messageCount > 0) log.scrollTop = log.scrollHeight;
  }, [messageCount]);

  if (room.isError) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center">
        <p className="text-[15px] font-semibold">채팅방을 찾을 수 없어요</p>
        <Link to="/" className="text-[13px] font-semibold text-brand-ink">
          채팅 목록으로
        </Link>
      </div>
    );
  }

  const members = room.data?.members ?? [];
  const memberById = (id: string) => members.find((m) => m.id === id) ?? unknownMember(id);
  const suggestion = suggestionDismissed ? undefined : room.data?.suggestion;

  const renderMessage = (message: Message) => {
    switch (message.kind) {
      case 'system':
        return <SystemLine text={message.text} />;
      case 'text':
        return message.senderId === me.data?.id ? (
          <MyMessageRow message={message} />
        ) : (
          <PersonMessageRow message={message} sender={memberById(message.senderId)} />
        );
      case 'agent':
        return <AgentMessageRow message={message} owner={memberById(message.senderId)} />;
      case 'candidates':
        return <CandidateVoteCard message={message} members={members} />;
      case 'confirmation':
        return <ConfirmationCard message={message} />;
    }
  };

  return (
    <div className="mx-auto flex h-full w-full max-w-[640px] flex-col bg-bg text-[13px] tracking-[-0.1px]">
      <RoomHeader title={room.data?.name ?? ''} subtitle={room.data && roomSubtitle(room.data)} />
      {members.some((m) => m.service) ? <WatchBar members={members} /> : null}

      <div
        ref={logRef}
        role="log"
        aria-label="메시지"
        className="flex flex-1 flex-col gap-[9px] overflow-y-auto p-3"
      >
        {messages.data?.map((message) => (
          <div key={message.id}>{renderMessage(message)}</div>
        ))}
      </div>

      {suggestion ? (
        <SuggestionBar
          text={suggestion}
          onStart={() => {
            setDraft((d) => (d.startsWith('@다들') ? d : `@다들 ${d}`));
            setSuggestionDismissed(true);
          }}
          onDismiss={() => setSuggestionDismissed(true)}
        />
      ) : null}
      <Composer
        value={draft}
        onChange={setDraft}
        disabled={send.isPending}
        onSend={(text) => send.mutate({ roomId, text })}
      />
    </div>
  );
}
