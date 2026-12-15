import { z } from 'zod';
import { Timestamp } from './time.js';

/**
 * Events the room server emits to wake agents (MCP Events for Dots, owner push for Duet).
 * See docs/product-spec.md §2 and §4.
 */
export const EventName = {
  RoomMention: 'room.mention',
  RequestCreated: 'request.created',
  RequestUpdated: 'request.updated',
} as const;
export type EventName = (typeof EventName)[keyof typeof EventName];

const base = {
  room_id: z.string().min(1),
  occurred_at: Timestamp,
};

export const RoomMentionEvent = z.object({
  type: z.literal(EventName.RoomMention),
  ...base,
  message_id: z.string().min(1),
});
export type RoomMentionEvent = z.infer<typeof RoomMentionEvent>;

export const RequestCreatedEvent = z.object({
  type: z.literal(EventName.RequestCreated),
  ...base,
  request_id: z.string().min(1),
});
export type RequestCreatedEvent = z.infer<typeof RequestCreatedEvent>;

export const RequestUpdatedEvent = z.object({
  type: z.literal(EventName.RequestUpdated),
  ...base,
  request_id: z.string().min(1),
  status: z.enum(['open', 'voting', 'confirmed', 'cancelled']),
});
export type RequestUpdatedEvent = z.infer<typeof RequestUpdatedEvent>;

/**
 * Any room event. Payloads deliberately carry ids only, never message text or
 * card contents: the agent must call `room.read` / `request.list`, which go
 * through the server's visibility and disclosure rules.
 */
export const RoomEvent = z.discriminatedUnion('type', [
  RoomMentionEvent,
  RequestCreatedEvent,
  RequestUpdatedEvent,
]);
export type RoomEvent = z.infer<typeof RoomEvent>;
