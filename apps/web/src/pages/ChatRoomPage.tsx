import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  AiConnectionRequiredError,
  forgetRoom,
  type Member,
  type Message,
  NotConnectedError,
  type Room,
  RoomAccessError,
  recheckRoom,
  SendRefusedError,
  SessionEndedError,
  useConnection,
  useCurrentUser,
  useRoom,
  useRoomApi,
  useRoomTimeline,
} from '../api';
import { useAgentConnections } from '../api/agents';
import type { RoomTimeline, TimelineState } from '../api/chat-sync';
import { apiFetch } from '../api/http';
import { UNKNOWN_NAME } from '../api/live-room-api';
import { AiAvatar, AiBadge, aiName, hasAi } from '../components/AiAvatar';
import { Avatar } from '../components/Avatar';
import { CandidateVoteCard } from '../components/CandidateVoteCard';
import { Composer } from '../components/Composer';
import { ConfirmationCard } from '../components/ConfirmationCard';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { FeltMenu, FeltSelect } from '../components/FeltControls';
import { Icon } from '../components/Icon';
import { InvitePanel } from '../components/InvitePanel';
import { MentionHandoff } from '../components/MentionHandoff';
import type { Target } from '../components/MentionPicker';
import {
  AgentMessageRow,
  AiTextRow,
  MyMessageRow,
  PersonMessageRow,
  SystemLine,
} from '../components/MessageRow';
import { DayDivider } from '../components/MessageTime';
import { Moin } from '../components/Moin';
import { Notice } from '../components/Notice';
import { PendingReplies, useReplies } from '../components/PendingReplies';
import { ReadOnlyBanner } from '../components/ReadOnlyBanner';
import { RequestCard } from '../components/RequestCard';
import { RequestForm } from '../components/RequestForm';
import { RoomHeader } from '../components/RoomHeader';
import { SuggestionBar } from '../components/SuggestionBar';
import { WatchBar } from '../components/WatchBar';
import { useRoomAiGate } from '../features/gate/use-room-ai-gate';

const unknownMember = (id: string): Member => ({ id, name: UNKNOWN_NAME, tone: 1 });

/**
 * Members mentioned as `@name` in the text, by id (spec 015 FR-009). A name must match exactly and
 * end at a space, punctuation or the end; members sharing a name are all included.
 */
export function mentionedIds(text: string, members: readonly { id: string; name: string }[]) {
  return members
    .filter((m) => {
      const at = `@${m.name}`;
      for (let i = text.indexOf(at); i >= 0; i = text.indexOf(at, i + 1)) {
        if (/^(?:의 AI)?(?:$|[\s.,!?~)])/.test(text.slice(i + at.length))) return true;
      }
      return false;
    })
    .map((m) => m.id);
}

export const MENTION_ALL_NOTICE_TEXT = {
  no_targets: '이 방에 연결된 AI가 없어요',
  no_answers: '아직 도착한 답이 없어요',
  late: '답할 시간이 지났어요. 새로 불러 주세요',
} as const;

/** Collect each @모두 question's answers under it, in posted order (spec 036 FR-003). */
export function groupMentionAll(messages: Message[]): { message: Message; answers: Message[] }[] {
  const byBundle = new Map<string, Message[]>();
  for (const m of messages) {
    if (m.kind !== 'text' || !m.bundleId) continue;
    const list = byBundle.get(m.bundleId) ?? [];
    list.push(m);
    byBundle.set(m.bundleId, list);
  }
  const items: { message: Message; answers: Message[] }[] = [];
  const rendered = new Set<string>();
  for (const m of messages) {
    if (m.kind === 'text' && m.bundleId) continue;
    const answers = m.kind === 'text' && m.mentionAll ? (byBundle.get(m.id) ?? []) : [];
    if (m.kind === 'text' && m.mentionAll) rendered.add(m.id);
    items.push({ message: m, answers });
  }
  for (const m of messages) {
    if (m.kind !== 'text' || !m.bundleId || rendered.has(m.bundleId)) continue;
    items.push({ message: m, answers: [] });
  }
  return items;
}

export function ChatRoomPage() {
  const { roomId = '' } = useParams();
  return <ChatRoom key={roomId} roomId={roomId} />;
}

const unavailable = (
  <Notice
    role="alert"
    title="채팅방을 찾을 수 없어요"
    body="없는 방이거나 참여하지 않은 방이에요."
    link={{ label: '채팅 목록으로', to: '/' }}
  />
);

/**
 * One room for this screen. The room detail doubles as the access check; once it or the history
 * says no access, everything about the room is dropped and only the notice remains.
 */
function ChatRoom({ roomId }: { roomId: string }) {
  const api = useRoomApi();
  const queryClient = useQueryClient();
  const [denied, setDenied] = useState(false);
  const room = useRoom(roomId, !denied);
  const timeline = useRoomTimeline(roomId, !denied);
  const accessLost =
    denied || room.error instanceof RoomAccessError || timeline.status === 'denied';

  useEffect(() => {
    if (!accessLost) return;
    setDenied(true);
    forgetRoom(queryClient, api, roomId);
  }, [accessLost, queryClient, api, roomId]);

  if (accessLost) return <Wrapper>{unavailable}</Wrapper>;
  if (room.isPending) {
    return (
      <Wrapper>
        <Notice loading title="채팅방을 불러오는 중이에요" />
      </Wrapper>
    );
  }
  if (!room.data) {
    return (
      <Wrapper>
        <Notice
          role="alert"
          title="채팅방을 불러오지 못했어요"
          body="잠시 후 다시 시도해 주세요."
          action={{ label: '다시 시도', onClick: () => void room.refetch() }}
          link={{ label: '채팅 목록으로', to: '/' }}
        />
      </Wrapper>
    );
  }
  return (
    <RoomView
      room={room.data}
      timeline={timeline}
      onAccessLost={() => setDenied(true)}
      onRecheck={() => recheckRoom(queryClient, api, roomId)}
    />
  );
}

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <div className="chat-room mx-auto flex h-full w-full max-w-[640px] flex-col text-sm">
      {children}
    </div>
  );
}

type SendState = 'idle' | 'sending' | 'invalid' | 'failed' | 'uncertain' | 'offline';

const sendErrors: Partial<Record<SendState, string>> = {
  invalid: '보낼 수 없는 내용이에요. 고친 뒤 다시 보내 주세요.',
  failed: '보내지 못했어요. 잠시 후 다시 보내 주세요.',
  uncertain:
    '전송 결과를 확인하지 못했어요. 대화를 다시 불러왔으니 글이 보이지 않을 때만 다시 보내 주세요.',
  offline: '연결이 끊겨 보내지 않았어요. 다시 연결되면 보내 주세요.',
};

type LeaveState = 'idle' | 'confirming' | 'leaving' | 'checking' | 'failed' | 'check-failed';

function RoomView({
  room,
  timeline,
  onAccessLost,
  onRecheck,
}: {
  room: Room;
  timeline: TimelineState & { timeline: RoomTimeline | null };
  onAccessLost: () => void;
  onRecheck: () => Promise<Room>;
}) {
  const api = useRoomApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const me = useCurrentUser();
  const gate = useRoomAiGate(room.id);
  const readOnly = gate.readOnly;
  const connection = useConnection();
  const [sentCount, markSent] = useState(0);
  const [draft, setDraft] = useState('');
  const [send, setSend] = useState<SendState>('idle');
  const [notices, setNotices] = useState<Record<string, string>>({});
  const [allSent, setAllSent] = useState<Record<string, number>>({});
  const [handoffs, setHandoffs] = useState<
    Record<string, { provider?: string; expiresAt?: number }>
  >({});
  const [allProgress, setAllProgress] = useState<
    Record<string, { pending: number; done: boolean }>
  >({});
  const [leave, setLeave] = useState<LeaveState>('idle');
  const [suggestionDismissed, setSuggestionDismissed] = useState(false);
  const sending = useRef(false);
  const alive = useRef(true);
  const logRef = useRef<HTMLDivElement>(null);
  const leaveButtonRef = useRef<HTMLButtonElement>(null);
  const cancelLeaveRef = useRef<HTMLButtonElement>(null);
  const returnFocusToLeave = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const roomId = room.id;
  const replies = useReplies(api, roomId, timeline.messages);
  const wasReadOnly = useRef(false);
  const [successor, setSuccessor] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const memberId = room.members.find((member) => member.id === me.data?.id)?.id;
  const mentioned = (message: Message) =>
    memberId !== undefined &&
    message.kind === 'text' &&
    !message.answeredBy &&
    message.mentions?.includes(memberId);
  const handoffEnabled =
    timeline.status === 'ready' &&
    leave !== 'leaving' &&
    leave !== 'checking' &&
    leave !== 'check-failed';
  const agentConnections = useAgentConnections({
    ownerId: memberId,
    enabled: handoffEnabled && timeline.messages.some(mentioned),
  });
  const mentionAllCount = timeline.messages.filter(
    (m) => m.kind === 'text' && m.mentionAll === true,
  ).length;
  const handoffQuery = useQuery({
    queryKey: [
      'mention-all-handoffs',
      roomId,
      memberId,
      connection.readyCount,
      timeline.status,
      mentionAllCount,
    ],
    queryFn: () => api.listMentionAllHandoffs(roomId),
    enabled: Boolean(handoffEnabled && memberId && timeline.status === 'ready'),
    staleTime: 0,
    retry: false,
  });
  useEffect(() => {
    if (!handoffQuery.data) return;
    setHandoffs(
      Object.fromEntries(
        handoffQuery.data.handoffs.map((h) => [
          h.message_id,
          {
            provider: h.provider,
            ...(h.expires_at ? { expiresAt: Date.parse(h.expires_at) } : {}),
          },
        ]),
      ),
    );
  }, [handoffQuery.data]);
  const ownership = useQuery({
    queryKey: ['leave-owner', roomId, me.data?.id],
    queryFn: () => apiFetch<{ isOwner: boolean }>(`/rooms/${encodeURIComponent(roomId)}/privacy`),
    enabled: leave === 'confirming',
    retry: false,
    gcTime: 0,
  });

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // The leave confirmation is modal: focus moves into it on open and back to
  // the trigger when it is cancelled (spec 009 FR-005).
  useEffect(() => {
    if (leave === 'confirming') cancelLeaveRef.current?.focus();
    else if (leave === 'idle' && returnFocusToLeave.current) {
      returnFocusToLeave.current = false;
      leaveButtonRef.current?.focus();
    }
  }, [leave]);

  const cancelLeave = () => {
    returnFocusToLeave.current = true;
    setLeave('idle');
  };
  useEffect(() => {
    if (readOnly) {
      wasReadOnly.current = true;
      setRequestOpen(false);
      return;
    }
    if (wasReadOnly.current) {
      wasReadOnly.current = false;
      replies.clear();
    }
  }, [readOnly, replies.clear]);

  // Close the room menu on an outside tap or Escape, returning focus to its trigger.
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      setMenuOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      leaveButtonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  // WAI-ARIA menu button: focus the first item whenever the menu opens.
  useEffect(() => {
    if (!menuOpen) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [menuOpen]);

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'),
    );
    if (!items.length) return;
    if (event.key === 'Tab') {
      event.preventDefault();
      setMenuOpen(false);
      leaveButtonRef.current?.focus();
      return;
    }
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next: number | undefined;
    if (event.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % items.length;
    else if (event.key === 'ArrowUp') next = current <= 0 ? items.length - 1 : current - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    if (next === undefined) return;
    event.preventDefault();
    items[next]?.focus();
  };

  const onLeaveDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (leave === 'confirming') cancelLeave();
      return;
    }
    if (event.key !== 'Tab') return;
    const buttons = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        'button:not(:disabled),select:not(:disabled)',
      ),
    ];
    const first = buttons[0];
    const last = buttons.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const messageCount = timeline.messages.length;
  useEffect(() => {
    const log = logRef.current;
    if (log && messageCount > 0) log.scrollTop = log.scrollHeight;
  }, [messageCount]);
  useEffect(() => {
    const offNotice = api.subscribeMentionAll?.((notice) => {
      if (notice.room_id !== roomId) return;
      setNotices((prev) => ({
        ...prev,
        [notice.message_id]:
          notice.text ??
          (notice.code === 'no_targets'
            ? MENTION_ALL_NOTICE_TEXT.no_targets
            : notice.code === 'no_answers'
              ? MENTION_ALL_NOTICE_TEXT.no_answers
              : MENTION_ALL_NOTICE_TEXT.late),
      }));
    });
    const offHandoff = api.subscribeMentionAllHandoff?.((handoff) => {
      if (handoff.room_id !== roomId) return;
      setHandoffs((prev) => {
        const next = { ...prev };
        if (handoff.available) {
          next[handoff.message_id] = {
            ...((handoff.provider ?? prev[handoff.message_id]?.provider)
              ? { provider: handoff.provider ?? prev[handoff.message_id]?.provider }
              : {}),
            ...(handoff.expires_at
              ? { expiresAt: Date.parse(handoff.expires_at) }
              : prev[handoff.message_id]?.expiresAt !== undefined
                ? { expiresAt: prev[handoff.message_id]?.expiresAt }
                : {}),
          };
        } else delete next[handoff.message_id];
        return next;
      });
    });
    const offProgress = api.subscribeMentionAllProgress?.((progress) => {
      if (progress.room_id !== roomId) return;
      setAllProgress((prev) => ({
        ...prev,
        [progress.message_id]: { pending: progress.pending, done: progress.done },
      }));
    });
    return () => {
      offNotice?.();
      offHandoff?.();
      offProgress?.();
    };
  }, [api, roomId]);

  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    let changed = false;
    const next = { ...handoffs };
    for (const [id, entry] of Object.entries(handoffs)) {
      if (entry.expiresAt === undefined) continue;
      const wait = entry.expiresAt - Date.now();
      if (wait <= 0) {
        delete next[id];
        changed = true;
      } else {
        timers.push(
          setTimeout(() => {
            setHandoffs((prev) => {
              if (!(id in prev)) return prev;
              const copy = { ...prev };
              delete copy[id];
              return copy;
            });
          }, wait),
        );
      }
    }
    if (changed) setHandoffs(next);
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [handoffs]);

  useEffect(() => {
    setHandoffs((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const m of timeline.messages) {
        if (
          m.kind === 'text' &&
          m.bundleId &&
          memberId &&
          m.senderId === memberId &&
          next[m.bundleId]
        ) {
          delete next[m.bundleId];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [timeline.messages, memberId]);

  useEffect(() => {
    const ids = Object.keys(allSent);
    if (!ids.length) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (const id of ids) {
      if (timeline.messages.some((m) => m.kind === 'text' && m.bundleId === id)) {
        setAllSent((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        continue;
      }
      if (notices[id]) continue;
      const wait = Math.max(0, (allSent[id] ?? 0) - Date.now());
      const fire = () =>
        setNotices((prev) =>
          prev[id] ? prev : { ...prev, [id]: MENTION_ALL_NOTICE_TEXT.no_answers },
        );
      if (wait === 0) fire();
      else timers.push(setTimeout(fire, wait));
    }
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [allSent, timeline.messages, notices]);

  const loseAccess = useCallback(() => {
    // Access lost: drop the draft rather than keep it (spec, edge cases).
    setDraft('');
    onAccessLost();
  }, [onAccessLost]);

  const onSend = (text: string, targets: Target[] = [], plain = text) => {
    if (sending.current) return;
    const current = timeline.timeline;
    sending.current = true;
    setSend('sending');
    const ids = targets.filter((t) => t.kind === 'ai').map((t) => t.id);
    const aiTargets = targets.some((t) => t.kind === 'all') ? 'all' : ids.length ? ids : undefined;
    const mentions = [
      ...new Set([
        ...mentionedIds(plain, members),
        ...targets.filter((t) => t.kind === 'person').map((t) => t.id),
      ]),
    ];
    api.sendMessage({ roomId, text, mentions, ...(aiTargets ? { aiTargets } : {}) }).then(
      (message) => {
        sending.current = false;
        if (!alive.current) return;
        current?.add(message);
        if (targets.some((t) => t.kind === 'all')) {
          setAllSent((prev) => ({
            ...prev,
            [message.id]: Date.now() + 5 * 60 * 1000,
          }));
          if (!room.members.some(hasAi))
            setNotices((prev) => ({
              ...prev,
              [message.id]: MENTION_ALL_NOTICE_TEXT.no_targets,
            }));
        }
        setDraft('');
        markSent((n) => n + 1);
        setSend('idle');
      },
      (error: unknown) => {
        sending.current = false;
        if (!alive.current) return;
        if (error instanceof AiConnectionRequiredError) {
          setSend('idle');
          gate.refresh();
        } else if (error instanceof SendRefusedError) {
          if (error.reason === 'access') return loseAccess();
          setSend(error.reason);
        } else if (error instanceof NotConnectedError) setSend('offline');
        else if (error instanceof SessionEndedError) setSend('failed');
        else {
          // Unknown result: read the room again and let the user decide. Never resend on our own.
          setSend('uncertain');
          current?.resync();
        }
      },
    );
  };

  const confirmLeave = () => {
    setLeave('leaving');
    const left = () => {
      forgetRoom(queryClient, api, roomId);
      if (alive.current) navigate('/', { replace: true });
    };
    (successor && ownership.data?.isOwner
      ? api.leaveRoom(roomId, successor)
      : api.leaveRoom(roomId)
    ).then(left, (error: unknown) => {
      if (error instanceof RoomAccessError) return left();
      if (!alive.current || error instanceof SessionEndedError) return;
      recheckMembership();
    });
  };

  const recheckMembership = () => {
    // The result is unknown: hide the room until the server says whether we are still in it.
    setLeave('checking');
    onRecheck().then(
      () => alive.current && setLeave('failed'),
      (error: unknown) => {
        if (!alive.current) return;
        if (error instanceof RoomAccessError) loseAccess();
        else setLeave('check-failed');
      },
    );
  };

  if (leave === 'checking') {
    return (
      <Wrapper>
        <Notice loading title="나가기 결과를 확인하는 중이에요" />
      </Wrapper>
    );
  }
  if (leave === 'check-failed') {
    return (
      <Wrapper>
        <Notice
          role="alert"
          title="나가기 결과를 확인하지 못했어요"
          body="확인될 때까지 대화를 숨겨 둘게요."
          action={{ label: '다시 확인', onClick: recheckMembership }}
          link={{ label: '채팅 목록으로', to: '/' }}
        />
      </Wrapper>
    );
  }

  const members = room.members;
  const memberById = (id: string) => members.find((m) => m.id === id) ?? unknownMember(id);
  const suggestion = suggestionDismissed ? undefined : room.suggestion;
  const ready = connection.status === 'ready';

  const renderMessage = (message: Message) => {
    switch (message.kind) {
      case 'system':
        return <SystemLine text={message.text} />;
      case 'text':
        if (message.answeredBy) {
          return (
            <AiTextRow
              message={{ ...message, answeredBy: message.answeredBy }}
              owner={memberById(message.senderId)}
            />
          );
        }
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
      case 'request-card':
        return (
          <RequestCard
            requestId={message.requestId}
            roomId={roomId}
            members={members}
            card={message.card}
            readOnly={readOnly}
          />
        );
    }
  };

  const handoffFor = (message: Message) => {
    if (!handoffEnabled || message.kind !== 'text') return null;
    if (message.mentionAll) {
      if (memberId === undefined) return null;
      const entry = handoffs[message.id];
      if (!entry) return null;
      if (
        timeline.messages.some(
          (m) => m.kind === 'text' && m.bundleId === message.id && m.senderId === memberId,
        )
      )
        return null;
      const provider = entry.provider ?? agentConnections.data?.[0]?.provider;
      if (!provider) return null;
      return (
        <MentionHandoff
          key={`${message.id}:${provider}`}
          roomId={roomId}
          messageId={message.id}
          provider={provider}
          connectionPending={false}
          retryConnection={undefined}
        />
      );
    }
    if (mentioned(message))
      return (
        <MentionHandoff
          key={agentConnections.data?.[0]?.id}
          roomId={roomId}
          messageId={message.id}
          provider={agentConnections.data?.[0]?.provider}
          connectionPending={agentConnections.isPending}
          retryConnection={agentConnections.isError ? agentConnections.refetch : undefined}
        />
      );
    return null;
  };

  let log: ReactNode;
  if (timeline.status === 'loading' || !me.data)
    log = <Notice loading title="대화를 불러오는 중이에요" />;
  else if (timeline.status === 'error') {
    log = (
      <Notice
        role="alert"
        title="대화를 불러오지 못했어요"
        body="잠시 후 다시 시도해 주세요."
        action={{ label: '다시 시도', onClick: () => timeline.timeline?.retry() }}
      />
    );
  } else if (timeline.messages.length === 0) {
    log = <Notice visual={<Moin />} title="아직 대화가 없어요" body="첫 메시지를 보내 보세요." />;
  } else {
    const items = groupMentionAll(timeline.messages);
    log = items.map(({ message, answers }, index) => (
      <div key={message.id}>
        <DayDivider sentAt={message.sentAt} previous={items[index - 1]?.message.sentAt} />
        {renderMessage(message)}
        {message.kind === 'text' && message.mentionAll && notices[message.id] ? (
          <p
            role="status"
            className="mt-1 ml-10 w-fit max-w-[calc(100%-2.5rem)] text-meta text-sub"
          >
            {notices[message.id]}
          </p>
        ) : null}
        {message.kind === 'text' &&
        message.mentionAll &&
        answers.length === 0 &&
        allProgress[message.id] &&
        !allProgress[message.id]?.done &&
        (allProgress[message.id]?.pending ?? 0) > 0 ? (
          <p
            role="status"
            className="mt-1 ml-10 w-fit max-w-[calc(100%-2.5rem)] text-meta text-sub"
          >
            AI {allProgress[message.id]?.pending}개에 물어보는 중이에요
          </p>
        ) : null}
        {message.kind === 'text' && message.mentionAll && answers.length > 0 ? (
          <details className="mt-2 ml-10 w-fit max-w-[calc(100%-2.5rem)] rounded-lg border border-line bg-surface px-3 text-sm">
            <summary className="min-h-11 cursor-pointer py-3 font-semibold text-brand-ink">
              AI 답변 {answers.length}개
            </summary>
            <div className="flex flex-col gap-3 pb-3">
              {answers.map((answer) => (
                <div key={answer.id}>{renderMessage(answer)}</div>
              ))}
            </div>
          </details>
        ) : null}
        {message.kind === 'text' && (
          <PendingReplies
            rows={replies.rows.filter((r) => r.requestId === message.id)}
            member={memberById}
            disabled={!ready || readOnly || send === 'sending' || !!draft}
            retry={replies.retry}
          />
        )}
        {handoffFor(message)}
      </div>
    ));
  }

  return (
    <div className="chat-room mx-auto flex h-full w-full max-w-[640px] flex-col text-sm tracking-[-0.1px]">
      <RoomHeader
        info={
          <details className="room-members relative min-w-0">
            <summary className="room-info-summary flex min-h-11 cursor-pointer list-none flex-col justify-center rounded-lg px-1 text-left [&::-webkit-details-marker]:hidden">
              <h1 className="truncate text-[17px] leading-tight font-semibold text-ink">
                {room.name}
              </h1>
              <span className="mt-0.5 flex min-w-0 items-center gap-1 truncate text-meta text-sub-chip tabular-nums">
                {room.status ? (
                  <>
                    <span className="truncate">{room.status}</span>
                    <span aria-hidden="true"> · </span>
                  </>
                ) : null}
                <span className="shrink-0">
                  {room.members.length}명
                  {room.agentCount !== undefined && ` · AI ${room.agentCount}`}
                </span>
                <Icon name="chevron-down" size={12} className="shrink-0 text-sub-chip" />
                <span className="sr-only"> 참가자 목록 열기</span>
              </span>
            </summary>
            <div className="room-members-panel absolute top-full left-0 z-30 mt-2 w-[min(20rem,calc(100vw-4rem))] overflow-hidden rounded-2xl">
              <div className="flex items-center justify-between border-b border-line px-3 py-2">
                <p className="text-meta font-semibold text-sub-chip">참가자</p>
                <span className="text-meta text-sub-chip tabular-nums">
                  {room.members.length}명 · AI {room.agentCount ?? 0}
                </span>
              </div>
              <ul className="max-h-72 overflow-y-auto p-1.5">
                {room.members.map((m) => (
                  <li
                    key={m.id}
                    className="room-member-row flex items-center gap-3 rounded-xl px-2 py-2"
                  >
                    <Avatar name={m.name} tone={m.tone} size="sm" decorative />
                    <div className="min-w-0 flex-1">
                      <p className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-ink">{m.name}</span>
                        {m.id === me.data?.id ? <span className="room-tag">나</span> : null}
                      </p>
                      {hasAi(m) ? (
                        <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 text-meta text-sub">
                          <AiAvatar profile={m.profile} size={18} />
                          <AiBadge />
                          <span className="truncate">{aiName(m)}</span>
                          {m.id === me.data?.id ? (
                            <span className="room-tag room-tag-ai">내 AI</span>
                          ) : null}
                        </p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
              <div className="border-t border-line p-1.5">
                <Link
                  to={`/rooms/${roomId}/privacy`}
                  className="room-panel-link flex min-h-11 items-center justify-between gap-2 rounded-xl px-3 text-sm font-semibold text-brand-ink"
                >
                  <span>방 정보·공개 설정</span>
                  <Icon name="chevron-right" size={16} />
                </Link>
              </div>
            </div>
          </details>
        }
        menu={
          <div className="relative shrink-0">
            <button
              ref={leaveButtonRef}
              type="button"
              aria-label="채팅방 메뉴"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls="room-menu"
              onClick={() => setMenuOpen((open) => !open)}
              className="room-icon-button inline-flex size-11 items-center justify-center rounded-full text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
            >
              <Icon name="menu" size={20} />
            </button>
            {menuOpen ? (
              <FeltMenu
                ref={menuRef}
                id="room-menu"
                role="menu"
                aria-label="채팅방 메뉴"
                onKeyDown={onMenuKeyDown}
                className="absolute top-full right-0 z-30 mt-1 w-48 rounded-card p-2 shadow-soft"
              >
                <button
                  type="button"
                  role="menuitem"
                  className="felt-menu-item flex min-h-11 w-full items-center rounded-md px-3 text-left text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
                  onClick={() => {
                    setInviteOpen((open) => !open);
                    setMenuOpen(false);
                  }}
                >
                  초대하기
                </button>
                <Link
                  role="menuitem"
                  to={`/rooms/${roomId}/privacy`}
                  className="felt-menu-item flex min-h-11 w-full items-center rounded-md px-3 text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
                  onClick={() => setMenuOpen(false)}
                >
                  공개 설정
                </Link>
                <button
                  type="button"
                  role="menuitem"
                  disabled={leave !== 'idle' && leave !== 'failed'}
                  className="felt-menu-item flex min-h-11 w-full items-center rounded-md px-3 text-left text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink disabled:opacity-50"
                  onClick={() => {
                    setMenuOpen(false);
                    setSuccessor('');
                    setLeave('confirming');
                  }}
                >
                  나가기
                </button>
              </FeltMenu>
            ) : null}
          </div>
        }
      />
      <main className="flex min-h-0 flex-1 flex-col">
        {members.some((m) => m.service) ? <WatchBar members={members} /> : null}
        {readOnly ? <ReadOnlyBanner /> : null}
        {requestOpen && !readOnly ? (
          <RequestForm roomId={roomId} onDone={() => setRequestOpen(false)} readOnly={readOnly} />
        ) : null}
        {inviteOpen ? <InvitePanel roomId={roomId} onClose={() => setInviteOpen(false)} /> : null}
        <ConnectionBanner />
        {leave === 'confirming' || leave === 'leaving' ? (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="leave-title"
            onKeyDown={onLeaveDialogKeyDown}
            className="felt-strip flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 text-sm text-ink"
          >
            <p id="leave-title" className="flex-1">
              이 방에서 나갈까요? 모든 기기에서 대화를 더 볼 수 없어요.
            </p>
            {ownership.data?.isOwner && (
              <label htmlFor="leave-successor" className="w-full text-meta text-sub">
                다음 방장{' '}
                <FeltSelect
                  id="leave-successor"
                  className="mt-1"
                  value={successor}
                  disabled={leave === 'leaving'}
                  onChange={(e) => setSuccessor(e.target.value)}
                >
                  <option value="">지정하지 않음 (방장 없이 유지)</option>
                  {members
                    .filter((m) => m.id !== me.data?.id && !m.service)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </FeltSelect>
              </label>
            )}
            <button
              ref={cancelLeaveRef}
              type="button"
              onClick={cancelLeave}
              disabled={leave === 'leaving'}
              className="felt-control felt-press min-h-11 rounded-md px-3 text-sm text-sub-chip"
            >
              취소
            </button>
            <button
              type="button"
              onClick={confirmLeave}
              disabled={leave === 'leaving'}
              className="felt-brand felt-press min-h-11 rounded-md bg-brand px-3 font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50"
            >
              {leave === 'leaving' ? '나가는 중' : '나가기'}
            </button>
          </div>
        ) : null}
        {leave === 'failed' ? (
          <p role="alert" className="bg-fill px-4 py-2 text-meta">
            아직 이 방에 있어요. 나가지 못했으니 다시 시도해 주세요.
          </p>
        ) : null}
        {timeline.recovery === 'recovering' ? (
          <p role="status" className="bg-fill px-4 py-2 text-meta">
            놓친 대화를 불러오는 중이에요.
          </p>
        ) : null}
        {timeline.recovery === 'failed' ? (
          <p role="alert" className="flex items-center gap-2 bg-fill px-4 py-1 text-meta">
            놓친 대화를 불러오지 못했어요.
            <button
              type="button"
              className="min-h-11 px-2 font-semibold text-brand-ink"
              onClick={() => timeline.timeline?.retry()}
            >
              다시 시도
            </button>
          </p>
        ) : null}

        <div
          ref={logRef}
          role="log"
          aria-label="메시지"
          className="room-log flex flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-3"
        >
          {log}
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
          sentCount={sentCount}
          expanded={requestOpen}
          onAdd={() => {
            if (!readOnly) setRequestOpen((open) => !open);
          }}
          readOnly={readOnly}
          members={members}
          value={draft}
          onChange={(value) => {
            setDraft(value);
            if (send === 'invalid' || send === 'failed' || send === 'offline') setSend('idle');
          }}
          disabled={!ready || timeline.status !== 'ready' || leave === 'leaving'}
          sending={send === 'sending'}
          error={sendErrors[send] ?? null}
          onSend={onSend}
        />
      </main>
    </div>
  );
}
