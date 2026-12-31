import type {
  AgentVoteNoticeView,
  ApprovalView,
  CreateRequestInput,
  RequestView,
} from '@dadeul/room-protocol';
import type { HeldMessage } from './review';
import type {
  ConnectionState,
  CurrentUser,
  Message,
  MessagePage,
  Room,
  RoomSummary,
  SendMessageInput,
} from './types';

export interface RoomConnection {
  getState(): ConnectionState;
  /** Called on every state change. Returns an unsubscribe function. */
  subscribe(listener: (state: ConnectionState) => void): () => void;
  /** Try again after the connection stopped. */
  reconnect(): void;
}

/**
 * Everything the screens need from the room server. `RoomLayout.tsx` provides the live client
 * from `live-room-api.ts` for the signed-in account; tests use the mock in `mock-api.ts`.
 */
export interface RoomApi {
  retryMention?: (
    p: Pick<import('@dadeul/room-protocol').ReplyProgress, 'roomId' | 'requestId' | 'ownerId'>,
  ) => Promise<boolean>;
  subscribeProgress?: (
    listener: (p: import('@dadeul/room-protocol').ReplyProgress) => void,
  ) => () => void;
  /** Owner/sender-only notices for @모두 requests (spec 036). */
  subscribeMentionAll?: (
    listener: (p: import('@dadeul/room-protocol').MentionAllNotice) => void,
  ) => () => void;
  /** Sender-only aggregate @모두 progress (count only; no per-owner state). */
  subscribeMentionAllProgress?: (
    listener: (p: import('@dadeul/room-protocol').MentionAllProgress) => void,
  ) => () => void;
  /** Owner-only @모두 handoff availability. */
  subscribeMentionAllHandoff?: (
    listener: (p: import('@dadeul/room-protocol').MentionAllHandoff) => void,
  ) => () => void;
  /** My waiting one-time sentences changed; read them again (spec 055). */
  subscribeOneTimeShares?: (
    listener: (p: import('@dadeul/room-protocol').OneTimeShareChanged) => void,
  ) => () => void;
  /** Someone joined or left a room I am in; read its members again (N11). */
  subscribeRoomMembers?: (
    listener: (p: import('@dadeul/room-protocol').RoomMembersChanged) => void,
  ) => () => void;
  /** Server-allowed @모두 handoffs for the current user, restored on load/reconnect. */
  listMentionAllHandoffs: (roomId: string) => Promise<{
    handoffs: { message_id: string; provider: string; expires_at?: string }[];
  }>;
  /**
   * Query key prefix for this account and session. Every chat query lives under it, so the next
   * account never sees this one's cache and late results land in a dropped scope.
   */
  readonly scope: readonly unknown[];
  getCurrentUser(): Promise<CurrentUser>;
  listRooms(): Promise<RoomSummary[]>;
  /** Throws `RoomAccessError` for rooms that do not exist or the user is not in. */
  getRoom(roomId: string): Promise<Room>;
  /** A page of history, oldest first. Omit `before` for the latest page. */
  listMessages(roomId: string, page?: { before?: string; limit?: number }): Promise<MessagePage>;
  /**
   * Resolves with the stored message. Throws `SendRefusedError` when the server refused it and
   * `SendUncertainError` when the result is unknown (no reply in time, or the connection
   * dropped). Never retries on its own: the server does not deduplicate.
   */
  sendMessage(input: SendMessageInput): Promise<Message>;
  /** Create a room with the user as its first member (spec 020 US1). */
  createRoom(name: string): Promise<Room>;
  /**
   * Join with an invite code; joining a room again returns the same room (spec 020 US3). Throws
   * `InviteCodeNotFoundError` for unknown codes.
   */
  joinRoom(inviteCode: string): Promise<Room>;
  /**
   * The room's invite code, for members only (spec 020 US2). Kept out of `Room` and the query
   * cache so it shows only where a member asked for it.
   */
  getInviteCode(roomId: string): Promise<string>;
  /** Start a scheduling request with the simple form (spec 017 US1.1). */
  createRequest(roomId: string, input: CreateRequestInput): Promise<RequestView>;
  getRequest(requestId: string): Promise<RequestView>;
  vote(requestId: string, candidateId: string): Promise<RequestView>;
  /** Remove the user's own vote, theirs or their AI's (spec 024 FR-006). */
  clearVote(requestId: string): Promise<RequestView>;
  /** The user's own notices of votes their AI cast (spec 024 FR-008). */
  listVoteNotices(): Promise<AgentVoteNoticeView[]>;
  /** Requester or room owner only (S-01). */
  confirmRequest(requestId: string, candidateId: string): Promise<RequestView>;
  /** Requester or room owner only, while the request is still open or voting. */
  cancelRequest(requestId: string): Promise<RequestView>;
  /** Ask again after the caller's own calendar approval expired (017 S-08). */
  rerequestApproval(requestId: string): Promise<ApprovalView>;
  /** The signed-in user's own approvals (012). */
  listApprovals(): Promise<ApprovalView[]>;
  /** The signed-in user's own held AI messages in a room (011). */
  listHeld(roomId: string): Promise<HeldMessage[]>;
  decideApproval(approvalId: string, approve: boolean): Promise<ApprovalView>;
  /** The confirmed time as an ICS file, after the user's own approval (spec 017 US2.5). */
  downloadIcs(requestId: string): Promise<Blob>;
  /** Called with the request id when a request in the room changes. Returns an unsubscribe. */
  subscribeToRequests(roomId: string, onChange: (requestId: string) => void): () => void;
  /** Leave the room for good (all devices). */
  leaveRoom(roomId: string, successorId?: string): Promise<void>;
  /**
   * Called for every new message in the room (from anyone, including the current user).
   * Returns an unsubscribe function.
   */
  subscribeToRoom(roomId: string, onMessage: (message: Message) => void): () => void;
  /** Called for every new message in any of the user's rooms. Returns an unsubscribe function. */
  subscribeToAll(onMessage: (roomId: string, message: Message) => void): () => void;
  readonly connection: RoomConnection;
}

/** No room has this invite code. The message never repeats the code. */
export class InviteCodeNotFoundError extends Error {
  constructor() {
    super('invite code not found');
    this.name = 'InviteCodeNotFoundError';
  }
}

/** The room does not exist or the user is not a member. Screens show the same notice for both. */
export class RoomAccessError extends Error {
  constructor(roomId: string) {
    super(`no access to room: ${roomId}`);
    this.name = 'RoomAccessError';
  }
}

/** Why the server refused a message. `access` means the user is no longer in the room. */
export type SendRefusal = 'invalid' | 'failed' | 'access';

export class SendRefusedError extends Error {
  constructor(readonly reason: SendRefusal) {
    super(`message refused: ${reason}`);
    this.name = 'SendRefusedError';
  }
}

/** A write was refused because the personal AI connection gate is closed (spec 046). */
export class AiConnectionRequiredError extends Error {
  constructor() {
    super('ai connection required');
    this.name = 'AiConnectionRequiredError';
  }
}

export function errorBody(error: unknown): Record<string, unknown> {
  if (!error || typeof error !== 'object' || !('body' in error)) return {};
  const body = (error as { body?: unknown }).body;
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

/** The message may or may not have been stored. */
export class SendUncertainError extends Error {
  constructor() {
    super('message result unknown');
    this.name = 'SendUncertainError';
  }
}

/** Sending was blocked because the connection is not ready. Nothing was sent. */
export class NotConnectedError extends Error {
  constructor() {
    super('chat connection is not ready');
    this.name = 'NotConnectedError';
  }
}

/** The session ended (401). */
export class SessionEndedError extends Error {
  constructor() {
    super('session ended');
    this.name = 'SessionEndedError';
  }
}
