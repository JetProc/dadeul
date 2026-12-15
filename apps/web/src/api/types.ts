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

/** Avatar color slot (mockup v4 uses four person colors). */
export type PersonTone = 1 | 2 | 3 | 4;

export interface Member {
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
  agentCount: number;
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
  /** Suggestion shown above the input, e.g. "약속 잡기를 시작할까요?". */
  suggestion?: string;
}

export type ChipVariantName = 'fact' | 'guard' | 'mute';

export interface MessageChip {
  variant: ChipVariantName;
  label: string;
}

/** A person typed this. */
export interface TextMessage {
  kind: 'text';
  id: string;
  senderId: string;
  text: string;
  sentAt: string;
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

export type Message =
  TextMessage | AgentMessage | SystemMessage | CandidatesMessage | ConfirmationMessage;

export interface SendMessageInput {
  roomId: string;
  text: string;
}
