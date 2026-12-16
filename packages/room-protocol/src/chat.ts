import { z } from 'zod';

/**
 * Rooms and chat messages: the REST bodies and socket.io events between clients and the room
 * server. Field names are snake_case like the rest of the protocol.
 */

/** Who actually spoke: the person, their in-room proxy, their real agent, or the server. */
export const AuthorKind = z.enum(['human', 'proxy', 'agent', 'system']);
export type AuthorKind = z.infer<typeof AuthorKind>;

/**
 * What a message is. Same values as `MessageKind` in `@dadeul/privacy-guard`, whose scope filter
 * decides which messages an owner's agent may see.
 */
export const MessageKind = z.enum(['chat', 'request', 'vote', 'confirmation', 'system']);
export type MessageKind = z.infer<typeof MessageKind>;

export const MESSAGE_MAX_LENGTH = 2000;
export const MAX_MENTIONS = 20;
export const ROOM_NAME_MAX_LENGTH = 50;

/** A stored chat message as clients receive it. */
export const ChatMessage = z.object({
  id: z.string().min(1),
  room_id: z.string().min(1),
  author_kind: AuthorKind,
  kind: MessageKind,
  /** The human owner the message is attributed to; null for system messages. */
  user_id: z.string().min(1).nullable(),
  text: z.string(),
  /** Ids of mentioned members (and later their agents). */
  mentions: z.array(z.string().min(1)),
  /** ISO 8601 in UTC, e.g. `2026-12-15T09:30:00.000Z`. */
  created_at: z.iso.datetime(),
  /**
   * Labels for the green "server protected" chip, present when the server's output filter
   * replaced text in a proxy or agent message (spec 011).
   */
  protection_labels: z.array(z.string().min(1)).optional(),
  /** Echo of the sender's `client_id`, so a client can match its optimistic message. */
  client_id: z.string().max(64).optional(),
  /** For `request`, `vote` and `confirmation` messages: the scheduling request (spec 017). */
  request_id: z.string().min(1).optional(),
  /**
   * For an agent's post through its connection: the provider's display name (e.g. `Claude`), so
   * the speaker reads "<owner>의 AI(Claude)" (spec 022 US4.5). Never a client or product name.
   */
  provider_name: z.string().min(1).optional(),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

export const RoomMember = z.object({
  user_id: z.string().min(1),
  display_name: z.string().nullable(),
});
export type RoomMember = z.infer<typeof RoomMember>;

/** A room in the caller's room list. */
export const RoomSummary = z.object({
  id: z.string().min(1),
  name: z.string(),
  member_count: z.number().int().nonnegative(),
  last_message: ChatMessage.nullable(),
});
export type RoomSummary = z.infer<typeof RoomSummary>;

/** A room as seen by one of its members. */
export const RoomDetail = z.object({
  id: z.string().min(1),
  name: z.string(),
  /** Share this so friends can join with `POST /rooms/join`. */
  invite_code: z.string().min(1),
  members: z.array(RoomMember),
  created_at: z.iso.datetime(),
});
export type RoomDetail = z.infer<typeof RoomDetail>;

// ---- REST bodies ----

export const CreateRoomInput = z.object({
  name: z.string().trim().min(1).max(ROOM_NAME_MAX_LENGTH),
});
export type CreateRoomInput = z.infer<typeof CreateRoomInput>;

export const JoinRoomInput = z.object({
  invite_code: z.string().trim().min(1).max(64),
});
export type JoinRoomInput = z.infer<typeof JoinRoomInput>;

/** Page through history from newest to oldest. Omit `before` for the latest page. */
export const MessageHistoryQuery = z.object({
  before: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type MessageHistoryQuery = z.infer<typeof MessageHistoryQuery>;

export const MessageHistoryPage = z.object({
  /** Oldest first, so a page can be prepended as is. */
  messages: z.array(ChatMessage),
  /** Pass the first message's id as `before` to load the previous page. */
  has_more: z.boolean(),
});
export type MessageHistoryPage = z.infer<typeof MessageHistoryPage>;

// ---- socket.io ----

/** Event names on the chat socket. Client → server events reply through the ack callback. */
export const ChatEvent = {
  /** Server → client, once per connection: the socket now receives all of the caller's rooms. */
  Ready: 'ready',
  /** Client → server: post a message. Ack: `ChatAck<ChatMessage>`. */
  MessageSend: 'message.send',
  /** Client → server: load a history page. Ack: `ChatAck<MessageHistoryPage>`. */
  MessageHistory: 'message.history',
  /** Server → client: a new message in one of the caller's rooms. Payload: `ChatMessage`. */
  MessageNew: 'message.new',
} as const;
export type ChatEvent = (typeof ChatEvent)[keyof typeof ChatEvent];

export const SendMessageInput = z.object({
  room_id: z.string().min(1),
  text: z.string().trim().min(1).max(MESSAGE_MAX_LENGTH),
  /** User ids of room members to mention. Ids that are not members are dropped. */
  mentions: z.array(z.string().min(1).max(64)).max(MAX_MENTIONS).default([]),
  client_id: z.string().min(1).max(64).optional(),
});
export type SendMessageInput = z.infer<typeof SendMessageInput>;

export const MessageHistoryInput = MessageHistoryQuery.extend({ room_id: z.string().min(1) });
export type MessageHistoryInput = z.infer<typeof MessageHistoryInput>;

export const ChatErrorCode = z.enum(['invalid_input', 'forbidden', 'not_found', 'internal']);
export type ChatErrorCode = z.infer<typeof ChatErrorCode>;

/** Acknowledgement for client → server socket events. */
export type ChatAck<T> =
  { ok: true; data: T } | { ok: false; error: { code: ChatErrorCode; message: string } };
