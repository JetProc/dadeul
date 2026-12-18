import type { MessageKind } from './scope.js';

/*
 * Conversation order (spec 012 rule 5, spec 021): AIs may not talk among themselves forever, and
 * unprompted AI posts are capped. Pure: the caller passes recent messages and the current time.
 */

/** AI posts allowed after the last person's message; the next one is refused (012 D-25 a). */
export const MAX_CONSECUTIVE_BOT_POSTS = 3;
/** Exception posts allowed per AI per room within `RATE_WINDOW_MS` (012 D-27). */
export const MAX_EXCEPTION_POSTS = 3;
export const RATE_WINDOW_MS = 10 * 60 * 1000;

export type OrderAuthorKind = 'human' | 'proxy' | 'agent' | 'system';

/** One recent room message, as far as conversation order is concerned. */
export interface OrderMessage {
  authorKind: OrderAuthorKind;
  kind: MessageKind;
  /** The human owner; null for system messages. */
  ownerId: string | null;
  createdAt: Date;
  /** An AI answer to a message that mentioned its owner (012 D-28): not counted for the cap. */
  mentionReply: boolean;
}

export interface OrderRequest {
  /** The AI about to speak: its owner and whether it is the proxy or the real agent. */
  ownerId: string;
  authorKind: 'proxy' | 'agent';
  /** True for an answer to a message that mentioned the owner or their AI. */
  mentionReply: boolean;
  now: Date;
  /** Recent messages of the room, oldest first. */
  recent: readonly OrderMessage[];
}

export type OrderDecision =
  | { allow: true }
  | { allow: false; rule: 'consecutive_bot' }
  | { allow: false; rule: 'rate_limit'; retryAfter: Date };

/** Server-verified reasons an AI may speak without a mention (spec 012 FR-005). */
export type UnmentionedException = 'room_wide_call' | 'pending_card_answer' | 'watch_conflict';

export type UnmentionedDecision =
  | { action: 'allow' }
  | { action: 'deny'; rule: 'unmentioned_silent' }
  /** Exception ③: tell only the owner, never post to the room. */
  | { action: 'notify_owner' };

/**
 * Default silence for an unmentioned AI post. Only exceptions ① room-wide call,
 * ② pending card answer and ③ watch-room conflict are allowed; ③ is owner-only.
 */
export function evaluateUnmentioned(exception?: UnmentionedException): UnmentionedDecision {
  if (exception === undefined) return { action: 'deny', rule: 'unmentioned_silent' };
  if (exception === 'watch_conflict') return { action: 'notify_owner' };
  return { action: 'allow' };
}

export interface RepresentativeCandidate {
  ownerId: string;
  /** Request order; earlier requests win only when no candidate was mentioned (D-29 a). */
  requestedAt?: number;
}

/**
 * Pick exactly one proxy representative for a question (012 US4.1, D-29 a): mentioned members'
 * proxies first, otherwise the earliest requester, with owner id as the deterministic tie-break.
 */
export function pickRepresentative(
  candidates: readonly RepresentativeCandidate[],
  question: { mentions: readonly string[] },
): string | null {
  if (candidates.length === 0) return null;
  const mentioned = candidates.filter((c) => question.mentions.includes(c.ownerId));
  const pool = mentioned.length > 0 ? mentioned : candidates;
  const sorted = [...pool].sort(
    (a, b) =>
      (a.requestedAt ?? 0) - (b.requestedAt ?? 0) ||
      (a.ownerId < b.ownerId ? -1 : a.ownerId > b.ownerId ? 1 : 0),
  );
  return sorted[0]?.ownerId ?? null;
}

/** Server notices and vote or confirmation cards neither count nor break a run (012 D-26 a). */
function isNeutral(m: OrderMessage): boolean {
  return (
    m.authorKind === 'system' ||
    m.kind === 'system' ||
    m.kind === 'vote' ||
    m.kind === 'confirmation'
  );
}

/** Consecutive AI posts since the last person's message. */
export function consecutiveBotPosts(recent: readonly OrderMessage[]): number {
  let count = 0;
  for (let i = recent.length - 1; i >= 0; i--) {
    const m = recent[i] as OrderMessage;
    if (isNeutral(m)) continue;
    if (m.authorKind === 'human') break;
    count++;
  }
  return count;
}

/**
 * Decide whether an AI post may go to the room. The run rule applies to every AI post; the cap
 * applies only to posts that are not mention replies (012 D-28 a), counted per AI per room.
 * The same owner's proxy and real agent share one cap bucket (012 D-27, 036 FR-004).
 */
export function judgeConversationOrder(req: OrderRequest): OrderDecision {
  if (consecutiveBotPosts(req.recent) >= MAX_CONSECUTIVE_BOT_POSTS) {
    return { allow: false, rule: 'consecutive_bot' };
  }
  if (req.mentionReply) return { allow: true };
  const since = req.now.getTime() - RATE_WINDOW_MS;
  const counted = req.recent
    .filter(
      (m) =>
        (m.authorKind === 'proxy' || m.authorKind === 'agent') &&
        m.ownerId === req.ownerId &&
        !m.mentionReply &&
        m.createdAt.getTime() > since,
    )
    .map((m) => m.createdAt.getTime())
    .sort((a, b) => a - b);
  if (counted.length >= MAX_EXCEPTION_POSTS) {
    const oldest = counted[counted.length - MAX_EXCEPTION_POSTS] as number;
    return { allow: false, rule: 'rate_limit', retryAfter: new Date(oldest + RATE_WINDOW_MS) };
  }
  return { allow: true };
}
