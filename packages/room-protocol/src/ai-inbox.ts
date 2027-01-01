import { z } from 'zod';

/** What the server knows about a question the owner can hand to their AI (spec 063 FR-007). */
export const AiInboxState = z.enum([
  'available',
  'waiting_proxy',
  'handed_off',
  'needs_review',
  'answered',
]);
export type AiInboxState = z.infer<typeof AiInboxState>;

/** One question for the signed-in owner only. Never sent to an AI or another member. */
export const AiInboxItem = z.strictObject({
  kind: z.enum(['mention_all', 'mention']),
  room_id: z.string().min(1),
  room_name: z.string(),
  message_id: z.string().min(1),
  /** Null when the person deleted their account or has no name yet. */
  sender_name: z.string().nullable(),
  text: z.string(),
  sent_at: z.iso.datetime(),
  /** When the item leaves the list. */
  expires_at: z.iso.datetime(),
  provider: z.string().min(1),
  state: AiInboxState,
  answer_message_id: z.string().min(1).optional(),
});
export type AiInboxItem = z.infer<typeof AiInboxItem>;

/** `GET /ai-inbox`. Items that leave first come first. */
export const AiInbox = z.strictObject({
  items: z.array(AiInboxItem),
  /** Older unanswered personal mentions exist beyond the newest 100. */
  has_more: z.boolean(),
});
export type AiInbox = z.infer<typeof AiInbox>;
