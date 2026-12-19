import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ClarificationRequest, judgeClarification } from './clarification.js';

const request: ClarificationRequest = {
  roomId: 'room',
  ownerId: 'owner',
  originalId: 'message',
  eligible: true,
  need: 'common',
  isRepresentative: true,
};

afterEach(() => vi.useRealTimers());

describe('037 FR-001, FR-002 and FR-007', () => {
  it.each([
    [{ need: 'none' }, 'answer'],
    [{ need: 'common' }, 'ask_room'],
    [{ need: 'common', isRepresentative: false }, 'silent'],
    [{ need: 'personal', isRepresentative: false }, 'ask_owner'],
    [{ eligible: false }, 'silent'],
  ] as const)('routes %j to %s', (overrides, expected) => {
    expect(judgeClarification({ ...request, ...overrides }, [], new Date())).toBe(expected);
  });

  it('deduplicates the original across dates and combines both audiences at Seoul midnight', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T14:59:59Z'));
    const { roomId, ownerId, originalId } = request;
    const history = [
      { roomId, ownerId, originalId, deliveredAt: new Date() },
      { roomId, ownerId, originalId: 'second', deliveredAt: new Date() },
    ];
    const next = { ...request, need: 'personal' as const, originalId: 'third' };
    expect(judgeClarification(next, history, new Date())).toBe('silent');
    expect(judgeClarification({ ...next, ownerId: 'other' }, history, new Date())).toBe(
      'ask_owner',
    );
    expect(judgeClarification({ ...next, roomId: 'other' }, history, new Date())).toBe('ask_owner');
    vi.advanceTimersByTime(1000);
    expect(judgeClarification(request, history, new Date())).toBe('silent');
    expect(judgeClarification({ ...request, ownerId: 'other' }, history, new Date())).toBe(
      'silent',
    );
    expect(judgeClarification(next, history, new Date())).toBe('ask_owner');
  });
});
