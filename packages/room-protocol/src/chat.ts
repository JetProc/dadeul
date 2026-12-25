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
export const MAX_AI_MENTIONS = 3;
export const AiProfile = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(20)
      .regex(/^[^\p{Cc}\p{Cf}@]+$/u),
    color: z.number().int().min(0).max(7),
    face: z.number().int().min(0).max(7),
  })
  .strict();
export type AiProfile = z.infer<typeof AiProfile>;
export const AiTargets = z.union([
  z.literal('all'),
  z
    .array(z.string().min(1).max(64))
    .min(1)
    .max(MAX_AI_MENTIONS)
    .refine((ids) => new Set(ids).size === ids.length),
]);
export type AiTargets = z.infer<typeof AiTargets>;
export const ReplyProgress = z.object({
  roomId: z.string(),
  requestId: z.string(),
  ownerId: z.string(),
  stage: z.enum(['reading', 'calendar', 'writing', 'thinking', 'handoff', 'failed', 'done']),
});
export type ReplyProgress = z.infer<typeof ReplyProgress>;
export const MAX_MENTIONS = 20;
export const ROOM_NAME_MAX_LENGTH = 50;

/** A stored chat message as clients receive it. */
export const ChatMessage = z.object({
  id: z.string().min(1),
  room_id: z.string().min(1),
  reply_to: z.string().optional(),
  evidence: z.enum(['direct', 'calendar']).optional(),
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
  /** True for a human message that called every connected AI in the room (spec 036). */
  mention_all: z.boolean().optional(),
  /** For an AI answer inside an @모두 bundle: the original question's message id (spec 036). */
  bundle_id: z.string().min(1).optional(),
  /**
   * For an agent's post through its connection: the provider's display name (e.g. `Claude`), so
   * the speaker reads "<owner>의 AI(Claude)" (spec 022 US4.5). Never a client or product name.
   */
  provider_name: z.string().min(1).optional(),
  /** The owner confirmed this exact sentence before the server sent it (spec 055). */
  owner_confirmed: z.literal(true).optional(),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

export const RoomMember = z.object({
  user_id: z.string().min(1),
  ai_profile: AiProfile.nullable().optional(),
  display_name: z.string().nullable(),
  photo_id: z.uuid().optional(),
  /** Felt avatar color the member picked (1–8). Unset means the default color for the id. */
  avatar_color: z.number().int().min(1).max(8).optional(),
});
export type RoomMember = z.infer<typeof RoomMember>;

/** A room in the caller's room list. */
export const RoomSummary = z.object({
  id: z.string().min(1),
  name: z.string(),
  member_count: z.number().int().nonnegative(),
  preview_members: z
    .array(
      RoomMember.pick({ user_id: true, display_name: true, photo_id: true, avatar_color: true }),
    )
    .max(4)
    .optional(),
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
  ai_targets: AiTargets.optional(),
  strict_mentions: z.boolean().optional(),
  room_id: z.string().min(1),
  text: z.string().trim().min(1).max(MESSAGE_MAX_LENGTH),
  /** User ids of room members to mention. Ids that are not members are dropped. */
  mentions: z.array(z.string().min(1).max(64)).max(MAX_MENTIONS).default([]),
  client_id: z.string().min(1).max(64).optional(),
});
export type SendMessageInput = z.infer<typeof SendMessageInput>;

export const MessageHistoryInput = MessageHistoryQuery.extend({ room_id: z.string().min(1) });
export type MessageHistoryInput = z.infer<typeof MessageHistoryInput>;

/** Sender/owner-only notices around an @모두 request (spec 036). */
export const MentionAllNotice = z.object({
  room_id: z.string().min(1),
  message_id: z.string().min(1),
  code: z.enum(['no_targets', 'no_answers', 'late']),
  text: z.string().min(1).optional(),
});
export type MentionAllNotice = z.infer<typeof MentionAllNotice>;
export const MentionAllNoticeEvent = 'mention.all.notice';

/**
 * Sender-only progress for an @모두 request. `pending` is 1 while any AI is still being asked and 0
 * otherwise, never the number of AIs: that would reveal a member's room permission (spec 046).
 */
export const MentionAllProgress = z.object({
  room_id: z.string().min(1),
  message_id: z.string().min(1),
  pending: z.number().int().nonnegative(),
  done: z.boolean(),
});
export type MentionAllProgress = z.infer<typeof MentionAllProgress>;
export const MentionAllProgressEvent = 'mention.all.progress';

/** Owner-only handoff availability for one @모두 question (spec 036 FR-002). */
export const MentionAllHandoff = z.object({
  room_id: z.string().min(1),
  message_id: z.string().min(1),
  available: z.boolean(),
  provider: z.string().min(1).optional(),
  expires_at: z.iso.datetime().optional(),
});
export type MentionAllHandoff = z.infer<typeof MentionAllHandoff>;
export const MentionAllHandoffEvent = 'mention.all.handoff';

/** Owner-only signal to read the pending confirmations again. No content (spec 055 FR-004). */
export const OneTimeShareChanged = z.object({ room_id: z.string().min(1) });
export type OneTimeShareChanged = z.infer<typeof OneTimeShareChanged>;
export const OneTimeShareChangedEvent = 'one_time_share.changed';

/** Someone joined or left: read the room again. Room id only, to the people in the room. */
export const RoomMembersChanged = z.object({ room_id: z.string().min(1) });
export type RoomMembersChanged = z.infer<typeof RoomMembersChanged>;
export const RoomMembersChangedEvent = 'room.members.changed';

export const ChatErrorCode = z.enum([
  'invalid_input',
  'forbidden',
  'not_found',
  'internal',
  'ai_connection_required',
]);
export type ChatErrorCode = z.infer<typeof ChatErrorCode>;

/** Acknowledgement for client → server socket events. */
export type ChatAck<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ChatErrorCode; message: string; reconnect_url?: string } };
