import * as Menu from '@radix-ui/react-dropdown-menu';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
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
import {
  fetchRoomAiAccess,
  roomAiAccessKey,
  useAgentConnections,
  useRoomAiAccess,
} from '../api/agents';
import { useMe } from '../api/auth';
import type { RoomTimeline, TimelineState } from '../api/chat-sync';
import { apiFetch } from '../api/http';
import { UNKNOWN_NAME } from '../api/live-room-api';
import { ActionSheet } from '../components/ActionSheet';
import { AiAvatar, aiName, hasAi } from '../components/AiAvatar';
import { Avatar } from '../components/Avatar';
import { CandidateVoteCard } from '../components/CandidateVoteCard';
import { Composer } from '../components/Composer';
import { ConfirmationCard } from '../components/ConfirmationCard';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { FeltSelect } from '../components/FeltControls';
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
import { MentionNamesProvider } from '../components/MessageText';
import { DayDivider } from '../components/MessageTime';
import { MetaList } from '../components/MetaList';
import { Moin } from '../components/Moin';
import { Notice } from '../components/Notice';
import { GroupReceipt, PendingReplies, useReplies } from '../components/PendingReplies';
import { ReadOnlyBanner } from '../components/ReadOnlyBanner';
import { RequestCard } from '../components/RequestCard';
import { RoomHeader } from '../components/RoomHeader';
import { SuggestionBar } from '../components/SuggestionBar';
import { Toast } from '../components/Toast';
import { WatchBar } from '../components/WatchBar';
import { AnswerBasisLine } from '../features/disclosure/AnswerBasisLine';
import { useAnswerBasis } from '../features/disclosure/answer-basis';
import { useRoomAiGate } from '../features/gate/use-room-ai-gate';
import { OneTimeShareCard } from '../features/one-time-share/OneTimeShareCard';
import { useOneTimeShares } from '../features/one-time-share/use-one-time-shares';
import { AskedMeLink, RoomReviewBar, useRoomReview } from '../features/review/RoomReview';
import { type FromState, fromState, popOverlay } from '../lib/navigation';
import { usePageTitle } from './RootLayout';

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
  usePageTitle(denied ? '채팅방을 찾을 수 없어요' : (room.data?.name ?? '채팅방'));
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
      roomConfirmed={room.isSuccess && !room.isFetching}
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

function SoloRoomNotice({ roomId, memberId }: { roomId: string; memberId: string }) {
  const api = useRoomApi();
  const account = useMe();
  const confirmed =
    account.isSuccess && account.data?.id === memberId && account.data.aiGate?.connected === true;
  const access = useQuery({
    queryKey: [...roomAiAccessKey(roomId), ...api.scope, memberId],
    queryFn: () => fetchRoomAiAccess(roomId),
    enabled: confirmed,
    retry: false,
    staleTime: 0,
  });
  const off =
    confirmed &&
    access.isSuccess &&
    access.fetchStatus === 'idle' &&
    access.data.room_id === roomId &&
    access.data.allowed === false;
  const invite = '채팅방 메뉴에서 ‘초대하기’를 눌러 친구를 초대해 보세요.';
  return (
    <Notice
      visual={<Moin />}
      title="아직 대화가 없어요"
      body={
        <>
          {invite}
          {off && (
            <span className="mt-2 block">
              이 방에서 내 AI 허용이 꺼져 있어요. 채팅방 메뉴의 ‘공개 설정’에서 켤 수 있어요.
            </span>
          )}
        </>
      }
    />
  );
}

function RoomView({
  room,
  roomConfirmed,
  timeline,
  onAccessLost,
  onRecheck,
}: {
  room: Room;
  roomConfirmed: boolean;
  timeline: TimelineState & { timeline: RoomTimeline | null };
  onAccessLost: () => void;
  onRecheck: () => Promise<Room>;
}) {
  const api = useRoomApi();
  const queryClient = useQueryClient();
  const location = useLocation();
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
  const [leave, setLeave] = useState<LeaveState>('idle');
  const sending = useRef(false);
  const alive = useRef(true);
  const logRef = useRef<HTMLDivElement>(null);
  const leaveButtonRef = useRef<HTMLButtonElement>(null);
  const roomId = room.id;
  const replies = useReplies(api, roomId, timeline.messages);
  const review = useRoomReview(
    roomId,
    `${timeline.messages.length}:${replies.rows.length}`,
    me.data?.name,
  );
  const session = useRef(0);
  const [successor, setSuccessor] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [hasChips, setHasChips] = useState(false);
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
  const aiAccess = useRoomAiAccess(roomId, handoffEnabled && timeline.messages.some(mentioned));
  // Questions from before the owner turned AI access back on stay closed (spec 063 US2.6).
  const closed = (message: Message) =>
    Boolean(
      aiAccess.data?.questions_from &&
        Date.parse(message.sentAt) <= Date.parse(aiAccess.data.questions_from),
    );
  const answerBasis = useAnswerBasis(
    roomId,
    memberId,
    timeline.messages.flatMap((m) =>
      m.kind === 'text' && m.answeredBy === 'proxy' && !m.ownerConfirmed && m.senderId === memberId
        ? [m.id]
        : [],
    ),
  );
  const oneTimeShares = useOneTimeShares(roomId, handoffEnabled ? memberId : undefined);
  const [shareResult, setShareResult] = useState<string | null>(null);
  const mentionAllCount = timeline.messages.filter(
    (m) => m.kind === 'text' && m.mentionAll === true,
  ).length;
  // A socket update that arrived after a list read began wins for that question only.
  const handoffUpdates = useRef(new Set<string>());
  const handoffQuery = useQuery({
    queryKey: [
      'mention-all-handoffs',
      ...api.scope,
      roomId,
      memberId,
      connection.readyCount,
      timeline.status,
      mentionAllCount,
    ],
    queryFn: async () => {
      handoffUpdates.current = new Set();
      return api.listMentionAllHandoffs(roomId);
    },
    enabled: Boolean(handoffEnabled && memberId && !readOnly && connection.status === 'ready'),
    gcTime: 0,
    structuralSharing: false,
    staleTime: 0,
    retry: false,
  });
  useEffect(() => {
    if (!handoffQuery.data) return;
    const updates = handoffUpdates.current;
    const snapshot = Object.fromEntries(
      handoffQuery.data.handoffs.map((h) => [
        h.message_id,
        {
          provider: h.provider,
          ...(h.expires_at ? { expiresAt: Date.parse(h.expires_at) } : {}),
        },
      ]),
    );
    setHandoffs((previous) => {
      const next: typeof previous = { ...snapshot };
      for (const id of updates) {
        const latest = previous[id];
        if (latest) next[id] = latest;
        else delete next[id];
      }
      return next;
    });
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: clear all session-bound actions whenever the account, socket or write permission changes.
  useEffect(() => {
    session.current++;
    replies.clear();
    setAllSent({});
    setHandoffs({});
    setNotices({});
  }, [readOnly, memberId, connection.readyCount, connection.status, replies.clear]);

  const hasMessages = timeline.messages.length > 0;
  // Keep the last message visible when the draft grows or late cards (votes, confirmations)
  // finish loading, without moving readers who scrolled up into history.
  useEffect(() => {
    const log = logRef.current;
    if (!hasMessages || !log || typeof ResizeObserver === 'undefined') return;
    let pinned = true;
    const onScroll = () => {
      pinned = log.scrollHeight - log.clientHeight - log.scrollTop <= 24;
    };
    const observer = new ResizeObserver(() => {
      if (pinned) log.scrollTop = log.scrollHeight;
    });
    observer.observe(log);
    for (const child of Array.from(log.children)) observer.observe(child);
    const added = new MutationObserver((records) => {
      for (const r of records)
        for (const n of Array.from(r.addedNodes)) {
          if (n instanceof Element) observer.observe(n);
        }
    });
    added.observe(log, { childList: true });
    log.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      added.disconnect();
      log.removeEventListener('scroll', onScroll);
    };
  }, [hasMessages]);

  const messageCount = timeline.messages.length;
  useEffect(() => {
    const log = logRef.current;
    if (log && messageCount > 0) log.scrollTop = log.scrollHeight;
  }, [messageCount]);
  useEffect(() => {
    const offNotice = api.subscribeMentionAll?.((notice) => {
      if (notice.room_id !== roomId || notice.code === 'no_targets') return;
      const text = MENTION_ALL_NOTICE_TEXT[notice.code];
      setNotices((prev) => ({ ...prev, [notice.message_id]: text }));
    });
    const offHandoff = api.subscribeMentionAllHandoff?.((handoff) => {
      if (handoff.room_id !== roomId || readOnly || !memberId || connection.status !== 'ready')
        return;
      handoffUpdates.current.add(handoff.message_id);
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
    return () => {
      offNotice?.();
      offHandoff?.();
    };
  }, [api, roomId, readOnly, memberId, connection.status]);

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
    const sentAt = Date.now();
    const sentSession = session.current;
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
        if (sentSession === session.current && aiTargets === 'all') {
          setAllSent((prev) => ({
            ...prev,
            [message.id]: sentAt + 5 * 60 * 1000,
          }));
        } else if (sentSession === session.current && ids.length) {
          replies.register(message.id, ids, sentAt);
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
      if (!alive.current) return;
      // Drop the confirm dialog's history step, then return to the list without leaving the left
      // room behind in system back.
      void popOverlay().then(() => {
        if ((location.state as FromState | null)?.from === '/') navigate(-1);
        else navigate('/', { replace: true });
      });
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
  const suggestion = me.data && timeline.status === 'ready' ? room.suggestion : undefined;
  const suggestionId = JSON.stringify([me.data?.id, roomId, suggestion?.id]);
  const ready = connection.status === 'ready';

  const renderMessage = (message: Message) => {
    switch (message.kind) {
      case 'system':
        return (
          <>
            <SystemLine text={message.text} />
            {review.asksMe(message.text) ? <AskedMeLink roomId={roomId} /> : null}
          </>
        );
      case 'text':
        if (message.answeredBy) {
          const basis = message.senderId === memberId ? answerBasis.get(message.id) : undefined;
          return (
            <AiTextRow
              message={{ ...message, answeredBy: message.answeredBy }}
              owner={memberById(message.senderId)}
              basis={
                basis ? (
                  <AnswerBasisLine
                    roomId={roomId}
                    text={message.text}
                    basis={basis}
                    readOnly={readOnly}
                  />
                ) : undefined
              }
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
      if (readOnly || !ready || memberId === undefined) return null;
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
    if (mentioned(message) && !closed(message))
      return (
        <MentionHandoff
          key={agentConnections.data?.[0]?.id}
          roomId={roomId}
          messageId={message.id}
          provider={agentConnections.data?.[0]?.provider}
          connectionPending={agentConnections.isPending || aiAccess.isPending}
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
    log =
      roomConfirmed &&
      timeline.recovery === 'idle' &&
      memberId &&
      members.length === 1 &&
      gate.canWrite &&
      gate.connected ? (
        <SoloRoomNotice roomId={roomId} memberId={memberId} />
      ) : (
        <Notice visual={<Moin />} title="아직 대화가 없어요" body="첫 메시지를 보내 보세요." />
      );
  } else {
    const items = groupMentionAll(timeline.messages);
    const disabled = !ready || readOnly || send === 'sending' || !!draft;
    const groups = new Map(replies.groups.map((q) => [q.requestId, q]));
    log = items.map(({ message, answers }, index) => {
      const group = groups.get(message.id);
      return (
        <div key={message.id}>
          <DayDivider sentAt={message.sentAt} previous={items[index - 1]?.message.sentAt} />
          {renderMessage(message)}
          {message.kind === 'text' &&
          message.mentionAll &&
          (notices[message.id] === MENTION_ALL_NOTICE_TEXT.late ||
            (!answers.length && (notices[message.id] || allSent[message.id]))) ? (
            <p role="status" className="mt-1 ml-auto w-fit max-w-full text-meta text-sub">
              {notices[message.id] ?? '질문을 보냈어요'}
            </p>
          ) : null}
          {group && (
            <GroupReceipt
              question={group}
              member={memberById}
              disabled={disabled}
              retry={replies.retryGroup}
            />
          )}
          {message.kind === 'text' && message.mentionAll && answers.length > 0 ? (
            <details className="mt-2 ml-10 w-fit max-w-[calc(100%-2.5rem)] rounded-lg border border-line bg-surface px-3 text-sm">
              <summary className="min-h-12 cursor-pointer py-3 font-semibold text-brand-ink">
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
              disabled={disabled}
              retry={replies.retry}
            />
          )}
          {oneTimeShares
            .filter((share) => memberId !== undefined && share.source_message_id === message.id)
            .map((share) => (
              <OneTimeShareCard
                key={share.id}
                roomId={roomId}
                ownerId={memberId ?? ''}
                share={share}
                readOnly={readOnly}
                onDone={setShareResult}
              />
            ))}
          {handoffFor(message)}
        </div>
      );
    });
  }

  return (
    <div className="chat-room mx-auto flex h-full w-full max-w-[640px] flex-col text-sm tracking-[-0.1px]">
      <RoomHeader
        info={
          <div className="min-w-0">
            <h1 className="sr-only">{room.name}</h1>
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`참가자 목록 열기, ${room.members.length}명${room.agentCount !== undefined ? `, AI ${room.agentCount}` : ''}`}
              onClick={() => setMembersOpen(true)}
              className="room-info-summary flex min-h-12 w-full min-w-0 flex-col justify-center rounded-lg px-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
            >
              <span
                aria-hidden="true"
                className="block w-full truncate text-headline leading-tight font-semibold text-ink"
              >
                {room.name}
              </span>
              <span
                aria-hidden="true"
                className="mt-0.5 flex min-w-0 items-center gap-1 text-meta text-sub-chip tabular-nums"
              >
                <MetaList
                  items={[
                    room.status ? (
                      <span key="status" className="truncate">
                        {room.status}
                      </span>
                    ) : null,
                    <span key="people" className="shrink-0">
                      {room.members.length}명
                    </span>,
                    room.agentCount !== undefined ? (
                      <span key="ai" className="shrink-0">
                        AI {room.agentCount}
                      </span>
                    ) : null,
                  ]}
                />
                <Icon name="chevron-down" size={12} className="shrink-0 text-sub-chip" />
              </span>
            </button>
          </div>
        }
        menu={
          <Menu.Root open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
            <Menu.Trigger
              ref={leaveButtonRef}
              aria-label="채팅방 메뉴"
              className="room-icon-button inline-flex size-12 items-center justify-center rounded-full text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
            >
              <Icon name="menu" size={20} />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content
                aria-label="채팅방 메뉴"
                align="end"
                sideOffset={4}
                collisionPadding={8}
                loop
                className="felt-menu z-30 w-48 p-1.5 shadow-soft outline-none"
                onFocus={(event) => {
                  if (event.target === event.currentTarget)
                    event.currentTarget.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
                }}
                onCloseAutoFocus={(event) => {
                  if (leave === 'confirming') event.preventDefault();
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Tab') {
                    event.preventDefault();
                    setMenuOpen(false);
                    leaveButtonRef.current?.focus();
                  }
                }}
              >
                <Menu.Item
                  className="room-menu-action"
                  onSelect={() => setInviteOpen((open) => !open)}
                >
                  초대하기
                </Menu.Item>
                <Menu.Item asChild>
                  <Link
                    className="room-menu-action"
                    to={`/rooms/${roomId}/privacy`}
                    state={fromState(`/rooms/${roomId}`)}
                  >
                    공개 설정
                  </Link>
                </Menu.Item>
                <Menu.Separator className="my-1 h-px bg-line" />
                <Menu.Item
                  className="room-menu-action room-menu-action-danger"
                  disabled={leave !== 'idle' && leave !== 'failed'}
                  onSelect={() => {
                    setSuccessor('');
                    setLeave('confirming');
                  }}
                >
                  나가기
                </Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
        }
      />
      {membersOpen ? (
        <ActionSheet title="참가자" busy={false} onDismiss={() => setMembersOpen(false)}>
          <p className="-mt-2 mb-3 text-footnote text-sub tabular-nums">
            <MetaList
              items={[
                `${room.members.length}명`,
                room.agentCount === undefined ? null : `AI ${room.agentCount}`,
              ]}
            />
          </p>
          <ul aria-label="참가자" className="room-members-panel -mx-2 max-h-[60vh] overflow-y-auto">
            {room.members.map((m) => (
              <li
                key={m.id}
                className="room-member-row flex min-h-12 items-center justify-between gap-2 rounded-xl px-2 py-2"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar name={m.name} photoId={m.photoId} tone={m.tone} size="sm" decorative />
                  <span className="truncate text-sm font-semibold text-ink">{m.name}</span>
                  {m.id === me.data?.id ? <span className="room-tag">나</span> : null}
                </div>
                {hasAi(m) ? (
                  <span className="inline-flex max-w-[48%] shrink-0 items-center gap-1.5 rounded-full border border-ai-line/70 bg-ai-surface py-0.5 pl-1 pr-2.5 text-meta font-medium text-sub">
                    <AiAvatar profile={m.profile} size={18} />
                    <span className="truncate">{aiName(m)}</span>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </ActionSheet>
      ) : null}
      <main className="flex min-h-0 flex-1 flex-col">
        {members.some((m) => m.service) ? <WatchBar members={members} /> : null}
        {readOnly ? <ReadOnlyBanner /> : null}
        <RoomReviewBar roomId={roomId} count={review.count} />
        {inviteOpen ? <InvitePanel roomId={roomId} onClose={() => setInviteOpen(false)} /> : null}
        <ConnectionBanner />
        {leave === 'confirming' || leave === 'leaving' ? (
          <ConfirmDialog
            title="이 방에서 나갈까요?"
            description="모든 기기에서 대화를 더 볼 수 없어요."
            action={leave === 'leaving' ? '나가는 중' : '나가기'}
            busy={leave === 'leaving'}
            destructive
            onCancel={() => setLeave('idle')}
            onConfirm={confirmLeave}
            returnFocus={() => leaveButtonRef.current?.focus()}
          >
            {ownership.data?.isOwner && (
              <label htmlFor="leave-successor" className="w-full text-sm text-sub">
                다음 방장{' '}
                <FeltSelect
                  id="leave-successor"
                  className="mt-1 rounded-action"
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
          </ConfirmDialog>
        ) : null}
        {leave === 'failed' ? (
          <p role="alert" className="bg-fill px-4 py-2 text-footnote">
            아직 이 방에 있어요. 나가지 못했으니 다시 시도해 주세요.
          </p>
        ) : null}
        {timeline.recovery === 'recovering' ? (
          <p role="status" className="bg-fill px-4 py-2 text-footnote">
            놓친 대화를 불러오는 중이에요.
          </p>
        ) : null}
        {timeline.recovery === 'failed' ? (
          <p role="alert" className="flex items-center gap-2 bg-fill px-4 py-1 text-footnote">
            놓친 대화를 불러오지 못했어요.
            <button
              type="button"
              className="min-h-12 px-2 font-semibold text-brand-ink"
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
          <MentionNamesProvider
            names={members.flatMap((m) => (m.profile ? [m.name, m.profile.name] : [m.name]))}
          >
            {log}
          </MentionNamesProvider>
        </div>

        {suggestion && !hasChips ? (
          <SuggestionBar
            key={suggestionId}
            id={suggestionId}
            task={suggestion.task}
            question={suggestion.question}
          />
        ) : null}
        <Composer
          sentCount={sentCount}
          readOnly={readOnly}
          members={members}
          value={draft}
          onChipsChange={setHasChips}
          onChange={(value) => {
            setDraft(value);
            if (send === 'invalid' || send === 'failed' || send === 'offline') setSend('idle');
          }}
          disabled={!ready || timeline.status !== 'ready' || leave === 'leaving'}
          sending={send === 'sending'}
          error={sendErrors[send] ?? null}
          onSend={onSend}
        />
        {shareResult ? (
          <Toast
            key={shareResult}
            message={shareResult}
            tone="neutral"
            onClose={() => setShareResult(null)}
          />
        ) : null}
      </main>
    </div>
  );
}
