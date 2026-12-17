import { AiProfile, SendMessageInput } from '@dadeul/room-protocol';
import { expect, it } from 'vitest';

it('validates AI targets independently of people and drops claimed evidence', () => {
  const send = (ai_targets: unknown) =>
    SendMessageInput.safeParse({
      room_id: 'r',
      text: 'question',
      mentions: ['a', 'b', 'c', 'd'],
      ai_targets,
      evidence: 'calendar',
    });
  expect(send(['a', 'b', 'c']).success).toBe(true);
  expect(send(['a', 'b', 'c', 'd']).success).toBe(false);
  expect(send(['a', 'a']).success).toBe(false);
  expect(send({ all: true, ids: ['a'] }).success).toBe(false);
  expect(send('all').data).not.toHaveProperty('evidence');
});
it('limits saved profile choices to the eight approved expressions and colors', () => {
  const profile = { name: '보리', color: 7, face: 0 };
  expect(AiProfile.safeParse(profile).success).toBe(true);
  for (const change of [{ color: 8 }, { face: -1 }, { face: 1.5 }, { name: ' ' }])
    expect(AiProfile.safeParse({ ...profile, ...change }).success).toBe(false);
});

import { toChatMessage } from './chat-room.js';

it('only attaches trusted evidence for the same owner, room and answer', () => {
  const msg = {
    id: 'a',
    userId: 'owner',
    roomId: 'room',
    authorKind: 'agent',
    text: '직접 확인했어요',
    agentProvider: 'claude',
    protectionLabels: [],
    mentions: [],
    createdAt: new Date(),
  } as unknown as Parameters<typeof toChatMessage>[0];
  const check = { ownerId: 'owner', roomId: 'room', messageId: 'a', kind: 'calendar' } as const;
  expect(toChatMessage(msg)).not.toHaveProperty('evidence');
  for (const other of [{ roomId: 'other' }, { messageId: 'other' }, { ownerId: 'other' }])
    expect(toChatMessage(msg, undefined, { ...check, ...other })).not.toHaveProperty('evidence');
  for (const kind of ['direct', 'calendar'] as const)
    expect(toChatMessage(msg, undefined, { ...check, kind }).evidence).toBe(kind);
  expect(toChatMessage({ ...msg, authorKind: 'proxy' }, undefined, check)).not.toHaveProperty(
    'evidence',
  );
});
