import { createHmac } from 'node:crypto';
import { PreparedReply, type PrepareReplyInput } from '@dadeul/room-protocol';
import { safeEqual } from '../auth/crypto.js';

export const REPLY_HEADER = 'dadeul-reply-id';
export type ReplyInput = PrepareReplyInput;

/** Missing is legacy. A present but invalid or repeated value must never select legacy posting. */
export function replyHeader(raw: string | string[] | undefined) {
  if (raw === undefined) return undefined;
  return PreparedReply.shape.reply_id.safeParse(raw).data ?? null;
}

function currentKey() {
  const key = process.env.REPLY_INTENT_SECRET?.trim();
  if (!key || key.length < 32) throw new Error('Reply preparation unavailable');
  return key;
}

export function replyDigest(id: string, roomId: string, input: ReplyInput, key = currentKey()) {
  return createHmac('sha256', key)
    .update(JSON.stringify(['reply-v1', id, roomId, input.reply_to, input.text]))
    .digest('base64url');
}

export function matchesReply(digest: string, id: string, roomId: string, input: ReplyInput) {
  if (safeEqual(digest, replyDigest(id, roomId, input))) return true;
  const previous = process.env.REPLY_INTENT_SECRET_PREVIOUS?.trim();
  return (
    !!previous &&
    previous.length >= 32 &&
    safeEqual(digest, replyDigest(id, roomId, input, previous))
  );
}
