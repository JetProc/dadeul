/**
 * View models the web app renders. The server client maps its wire types
 * (from @dadeul/room-protocol) to these, so screens do not change when the
 * mock is replaced. All names and data in mocks are made up.
 */

/** AI services an owner can bring into a room. */
export type ServiceId = 'dots' | 'duet';

export const serviceLabel: Record<ServiceId, string> = {
  dots: 'Dots',
  duet: 'Duet',
};

/** Felt avatar color slot. 1–4 are the id-derived defaults; 5–8 can only be picked. */
export type PersonTone = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface Member {
  photoId?: string;
  profile?: import('@dadeul/room-protocol').AiProfile | null;
  id: string;
  name: string;
  tone: PersonTone;
  /** The AI this member brought into the room, if any. */
  service?: ServiceId;
}

export interface CurrentUser {
  id: string;
  name: string;
}

export interface RoomSummary {
  id: string;
  name: string;
  memberCount: number;
  previewMembers?: Pick<Member, 'id' | 'name' | 'tone' | 'photoId'>[];
  /** Number of AIs in the room. Omitted when the server does not say, so screens hide it. */
  agentCount?: number;
  lastMessage?: string;
  /** ISO 8601 timestamp with offset. */
  lastMessageAt?: string;
}

export interface Room {
  id: string;
  name: string;
  members: Member[];
  /** Status line under the title, e.g. "약속 잡기 진행 중". Defaults to member and AI counts. */
  status?: string;
  /** Synthetic personal reminder task for the suggestion preview. */
  suggestion?: { id: string; question: string; task: string };
  /** Number of AIs in the room. Omitted when unknown, so the subtitle does not invent one. */
  agentCount?: number;
}

export type ChipVariantName = 'fact' | 'guard' | 'mute';

export interface MessageChip {
  variant: ChipVariantName;
  label: string;
}

/** A person typed this, or an AI spoke for `senderId` without service details. */
export interface TextMessage {
  kind: 'text';
  id: string;
  senderId: string;
  text: string;
  sentAt: string;
  /** Member IDs confirmed by the server for a human message. */
  mentions?: string[];
  /** True for a human message that called every connected AI (spec 036). */
  mentionAll?: boolean;
  /** For an AI answer inside an @모두 bundle: the original question id (spec 036). */
  bundleId?: string;
  /**
   * Set when the owner's proxy or real agent wrote it. The room server does not say which
   * service, so screens show only who answered, without a badge or chips.
   */
  answeredBy?: 'proxy' | 'agent';
  /** For an agent's post: the provider's display name, e.g. `Claude` (spec 022 US4.5). */
  providerName?: string;
  replyTo?: string;
  evidence?: 'direct' | 'calendar';
  /** The owner confirmed this exact sentence before it was sent (spec 055). */
  ownerConfirmed?: true;
}

/**
 * An AI spoke for its owner. `senderId` is the owner. The proxy answers
 * instantly from the delegation card; the owner's real agent may follow up.
 */
export interface AgentMessage {
  kind: 'agent';
  id: string;
  senderId: string;
  service: ServiceId;
  answeredBy: 'proxy' | 'agent';
  text: string;
  /** Blue fact chips, green guard chips, grey notes. */
  chips: MessageChip[];
  /** Follow-up note under the bubble, e.g. "회사 일정은 Duet이 다음 확인 때 다시 볼게요". */
  pendingNote?: string;
  sentAt: string;
}

/** Centered system line, e.g. a day divider. */
export interface SystemMessage {
  kind: 'system';
  id: string;
  text: string;
  sentAt: string;
}

export interface CandidateOption {
  id: string;
  label: string;
  /** Member ids who can make it. */
  availableMemberIds: string[];
  /** Button text when this is the best option, e.g. "토요일 오후 6시로 정하기". */
  actionLabel?: string;
}

/** Top time candidates computed by the server, shown as a vote card. */
export interface CandidatesMessage {
  kind: 'candidates';
  id: string;
  title: string;
  /** e.g. "AI 4개가 확인". */
  caption?: string;
  options: CandidateOption[];
  sentAt: string;
}

export interface ConfirmationStat {
  value: string;
  label: string;
}

/** A confirmed plan. */
export interface ConfirmationMessage {
  kind: 'confirmation';
  id: string;
  when: string;
  place?: string;
  stats: ConfirmationStat[];
  sentAt: string;
}

/** A server vote or confirmation card for a scheduling request (spec 017), loaded by id. */
export interface RequestCardMessage {
  kind: 'request-card';
  id: string;
  requestId: string;
  card: 'vote' | 'confirmation';
  text: string;
  sentAt: string;
}

export type Message =
  | TextMessage
  | AgentMessage
  | SystemMessage
  | CandidatesMessage
  | ConfirmationMessage
  | RequestCardMessage;

export interface SendMessageInput {
  aiTargets?: import('@dadeul/room-protocol').AiTargets;
  roomId: string;
  text: string;
  /** Member ids mentioned with `@name` (spec 015 FR-009). The server keeps current members only. */
  mentions?: string[];
}

/** One page of history, oldest first. */
export interface MessagePage {
  messages: Message[];
  /** Pass the first message's id as `before` to load the previous page. */
  hasMore: boolean;
}

/**
 * The chat connection of this session.
 * - `connecting`: not ready yet in this session.
 * - `ready`: the server has joined this connection to all of the user's rooms.
 * - `reconnecting`: the connection dropped and reconnects on its own.
 * - `stopped`: the server closed it or refused the session; it does not reconnect on its own.
 */
export type ConnectionStatus = 'connecting' | 'ready' | 'reconnecting' | 'stopped';

export interface ConnectionState {
  status: ConnectionStatus;
  /** Increments on every `ready`, so a screen can tell a new connection from the one it saw. */
  readyCount: number;
}
