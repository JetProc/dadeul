import { describe, expect, it } from 'vitest';
import {
  ChatMessage,
  CreateRoomInput,
  MentionAllNotice,
  MentionAllProgress,
  MessageHistoryInput,
  ReplyProgress,
  SendMessageInput,
} from './index.js';

describe('chat schemas', () => {
  it('trims and bounds message text', () => {
    expect(SendMessageInput.parse({ room_id: 'r1', text: '  안녕 ' }).text).toBe('안녕');
    expect(SendMessageInput.safeParse({ room_id: 'r1', text: '   ' }).success).toBe(false);
    expect(SendMessageInput.safeParse({ room_id: 'r1', text: 'a'.repeat(2001) }).success).toBe(
      false,
    );
  });

  it('defaults and bounds mentions', () => {
    expect(SendMessageInput.parse({ room_id: 'r1', text: 'a' }).mentions).toEqual([]);
    const many = Array.from({ length: 21 }, (_, i) => `u${i}`);
    expect(SendMessageInput.safeParse({ room_id: 'r1', text: 'a', mentions: many }).success).toBe(
      false,
    );
  });

  it('061 preserves legacy progress shapes for older servers', () => {
    const source = { room_id: 'r1', message_id: 'm1' };
    const progress = { ...source, pending: 1, done: false };
    const notice = { ...source, code: 'no_targets' };
    const stage = { roomId: 'r1', requestId: 'm1', ownerId: 'u1', stage: 'handoff' };
    expect(MentionAllNotice.parse(notice)).toEqual(notice);
    expect(MentionAllProgress.parse(progress)).toEqual(progress);
    expect(ReplyProgress.parse(stage)).toEqual(stage);
  });

  it('requires a room name', () => {
    expect(CreateRoomInput.safeParse({ name: ' ' }).success).toBe(false);
    expect(CreateRoomInput.parse({ name: ' 금요일 저녁 ' }).name).toBe('금요일 저녁');
  });

  it('defaults and caps the history page size', () => {
    expect(MessageHistoryInput.parse({ room_id: 'r1' }).limit).toBe(50);
    expect(MessageHistoryInput.parse({ room_id: 'r1', limit: '20' }).limit).toBe(20);
    expect(MessageHistoryInput.safeParse({ room_id: 'r1', limit: 500 }).success).toBe(false);
  });

  it('records who actually spoke', () => {
    const base = {
      id: 'm1',
      room_id: 'r1',
      user_id: 'u1',
      kind: 'chat',
      mentions: [],
      text: 'hi',
      created_at: '2026-12-15T09:30:00.000Z',
    };
    expect(ChatMessage.safeParse({ ...base, author_kind: 'proxy' }).success).toBe(true);
    expect(ChatMessage.safeParse({ ...base, author_kind: 'bot' }).success).toBe(false);
  });
});
