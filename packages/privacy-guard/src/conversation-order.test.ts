import { describe, expect, it } from 'vitest';
import {
  evaluateUnmentioned,
  judgeConversationOrder,
  type OrderMessage,
  type OrderRequest,
  pickRepresentative,
  RATE_WINDOW_MS,
} from './conversation-order.js';

const T0 = new Date('2026-12-16T09:00:00Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const human = (min: number, ownerId = 'u_b'): OrderMessage => ({
  authorKind: 'human',
  kind: 'chat',
  ownerId,
  createdAt: at(min),
  mentionReply: false,
});
const bot = (min: number, ownerId = 'u_a', extra: Partial<OrderMessage> = {}): OrderMessage => ({
  authorKind: 'agent',
  kind: 'chat',
  ownerId,
  createdAt: at(min),
  mentionReply: false,
  ...extra,
});
const req = (recent: OrderMessage[], extra: Partial<OrderRequest> = {}): OrderRequest => ({
  ownerId: 'u_a',
  authorKind: 'agent',
  mentionReply: false,
  now: at(5),
  recent,
  ...extra,
});

describe('judgeConversationOrder (012 US2, 021 US2)', () => {
  it('allows the third AI post after a person and refuses the fourth (D-25 a)', () => {
    expect(judgeConversationOrder(req([human(0), bot(1, 'u_b'), bot(2, 'u_c')]))).toEqual({
      allow: true,
    });
    expect(
      judgeConversationOrder(req([human(0), bot(1, 'u_b'), bot(2, 'u_c'), bot(3, 'u_d')])),
    ).toEqual({ allow: false, rule: 'consecutive_bot' });
  });

  it('resets the run when a person speaks', () => {
    const recent = [bot(0, 'u_b'), bot(1, 'u_c'), bot(2, 'u_d'), human(3)];
    expect(judgeConversationOrder(req(recent))).toEqual({ allow: true });
  });

  it('neither counts nor breaks on system messages and vote or confirmation cards (D-26 a)', () => {
    const card = (min: number, kind: 'vote' | 'confirmation' | 'system'): OrderMessage => ({
      authorKind: 'system',
      kind,
      ownerId: null,
      createdAt: at(min),
      mentionReply: false,
    });
    const recent = [
      human(0),
      bot(1, 'u_b'),
      card(1, 'vote'),
      bot(2, 'u_c'),
      card(2, 'system'),
      bot(3, 'u_d'),
    ];
    expect(judgeConversationOrder(req(recent))).toEqual({ allow: false, rule: 'consecutive_bot' });
  });

  it('caps unprompted posts at three per AI per room in ten minutes, with a retry time', () => {
    const recent = [
      bot(-12),
      human(-11),
      bot(-9),
      human(-8),
      bot(-4),
      human(-3),
      bot(-2),
      human(-1),
    ];
    const decision = judgeConversationOrder(req(recent, { now: at(0) }));
    expect(decision).toEqual({
      allow: false,
      rule: 'rate_limit',
      retryAfter: new Date(at(-9).getTime() + RATE_WINDOW_MS),
    });
    expect(judgeConversationOrder(req(recent, { now: at(1.01) }))).toEqual({ allow: true });
  });

  it('does not count other AIs or mention replies, but shares the cap between proxy and agent', () => {
    const recent = [
      bot(-3, 'u_b'),
      human(-2.9),
      bot(-2.5, 'u_a', { authorKind: 'proxy' }),
      human(-2.4),
      bot(-2, 'u_a', { mentionReply: true }),
      human(-1.9),
      bot(-1),
      human(-0.5),
      bot(0),
      human(0.5),
    ];
    expect(judgeConversationOrder(req(recent))).toEqual({
      allow: false,
      rule: 'rate_limit',
      retryAfter: new Date(at(-2.5).getTime() + RATE_WINDOW_MS),
    });
  });

  it('shares one 3-post bucket between a proxy and the agent of the same owner (036 FR-004)', () => {
    const recent = [
      bot(-4, 'u_a', { authorKind: 'agent' }),
      human(-3.5),
      bot(-3, 'u_a', { authorKind: 'proxy' }),
      human(-2.5),
      bot(-2, 'u_a', { authorKind: 'agent' }),
      human(-1),
    ];
    for (const authorKind of ['proxy', 'agent'] as const) {
      expect(judgeConversationOrder(req(recent, { authorKind }))).toEqual({
        allow: false,
        rule: 'rate_limit',
        retryAfter: new Date(at(-4).getTime() + RATE_WINDOW_MS),
      });
    }
  });

  it('does not count another AI owner in the shared bucket', () => {
    const recent = [
      bot(-4, 'u_a', { authorKind: 'agent' }),
      human(-3.5),
      bot(-3, 'u_a', { authorKind: 'proxy' }),
      human(-2.5),
      bot(-2, 'u_b', { authorKind: 'agent' }),
      human(-1),
    ];
    expect(judgeConversationOrder(req(recent))).toEqual({ allow: true });
  });

  it('exempts a mention reply from the cap but not from the run rule (D-28 a)', () => {
    const capped = [bot(-4), human(-3.5), bot(-3), human(-2.5), bot(-2), human(-1)];
    expect(judgeConversationOrder(req(capped, { mentionReply: true }))).toEqual({ allow: true });
    const run = [human(0), bot(1, 'u_b'), bot(2, 'u_c'), bot(3, 'u_d')];
    expect(judgeConversationOrder(req(run, { mentionReply: true }))).toEqual({
      allow: false,
      rule: 'consecutive_bot',
    });
  });

  it('is deterministic for the same input', () => {
    const input = req([human(0), bot(1)]);
    expect(judgeConversationOrder(input)).toEqual(judgeConversationOrder(input));
  });
});

describe('unmentioned silence and representative (012 US3, US4)', () => {
  it('denies an unmentioned post by default (US3.1)', () => {
    expect(evaluateUnmentioned()).toEqual({ action: 'deny', rule: 'unmentioned_silent' });
  });

  it('allows room-wide calls and pending card answers (exceptions 1 and 2)', () => {
    expect(evaluateUnmentioned('room_wide_call')).toEqual({ action: 'allow' });
    expect(evaluateUnmentioned('pending_card_answer')).toEqual({ action: 'allow' });
  });

  it('sends watch-room conflicts to the owner only (exception 3)', () => {
    expect(evaluateUnmentioned('watch_conflict')).toEqual({ action: 'notify_owner' });
  });

  it('picks one deterministic representative, preferring mentioned members and IDs on ties', () => {
    const candidates = [
      { ownerId: 'u_c', requestedAt: 2 },
      { ownerId: 'u_a', requestedAt: 1 },
      { ownerId: 'u_b', requestedAt: 1 },
    ];
    expect(pickRepresentative(candidates, { mentions: ['u_c', 'u_a'] })).toBe('u_a');
    expect(pickRepresentative(candidates, { mentions: ['u_c'] })).toBe('u_c');
    expect(pickRepresentative(candidates, { mentions: [] })).toBe('u_a');
    expect(pickRepresentative([], { mentions: ['u_a'] })).toBeNull();
    const reversed = [...candidates].reverse();
    expect(pickRepresentative(reversed, { mentions: [] })).toBe('u_a');
  });
});
