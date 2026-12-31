import { z } from 'zod';
import { RoomPostInput } from './tools.js';

// Optional REST preparation only. This does not add a tool or extend room.post.
export const PrepareReplyInput = RoomPostInput.pick({ reply_to: true, text: true })
  .required()
  .strict();
export type PrepareReplyInput = z.infer<typeof PrepareReplyInput>;
export const PreparedReply = z.strictObject({
  reply_id: z.uuidv4().lowercase(),
  expires_at: z.iso.datetime(),
});
export type PreparedReply = z.infer<typeof PreparedReply>;
