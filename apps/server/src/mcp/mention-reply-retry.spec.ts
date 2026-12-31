import { randomUUID } from 'node:crypto';
import { PrepareReplyInput } from '@dadeul/room-protocol';
import { vi } from 'vitest';
import { matchesReply, replyDigest, replyHeader } from './mention-reply-retry.js';

describe('personal reply preparation', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('keeps missing headers separate from malformed or combined values', () => {
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    expect(replyHeader(undefined)).toBeUndefined();
    expect(replyHeader(id)).toBe(id);
    for (const bad of ['', id.toUpperCase(), [id, id], id + ', ' + id, 'other'])
      expect(replyHeader(bad)).toBeNull();
  });
  it('accepts only a personal reply and preserves the exact text across transports', () => {
    const input = { reply_to: 'question', text: 'same' };
    expect(PrepareReplyInput.safeParse(input).success).toBe(true);
    for (const extra of [
      { room_id: 'extra' },
      { reply_id: randomUUID() },
      { text: '' },
      { reply_to: undefined },
    ])
      expect(PrepareReplyInput.safeParse({ ...input, ...extra }).success).toBe(false);
    const id = randomUUID();
    const key = randomUUID();
    vi.stubEnv('REPLY_INTENT_SECRET', key);
    const digest = replyDigest(id, 'room', input);
    expect(digest).not.toContain(input.text);
    expect(matchesReply(digest, id, 'room', { text: input.text, reply_to: input.reply_to })).toBe(
      true,
    );
    expect(matchesReply(digest, id, 'room', { ...input, text: 'same ' })).toBe(false);
    expect(matchesReply(digest, id, 'room', { ...input, reply_to: 'other' })).toBe(false);
    expect(matchesReply(digest, id, 'other', input)).toBe(false);
    vi.stubEnv('REPLY_INTENT_SECRET', randomUUID());
    vi.stubEnv('REPLY_INTENT_SECRET_PREVIOUS', key);
    expect(matchesReply(digest, id, 'room', input)).toBe(true);
    vi.stubEnv('REPLY_INTENT_SECRET', '');
    expect(() => replyDigest(id, 'room', input)).toThrow();
  });
});
