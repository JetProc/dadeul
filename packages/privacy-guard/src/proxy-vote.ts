import type { DelegationCard } from '@dadeul/room-protocol';

/*
 * Whether an owner's AI may vote for them on a candidate time (spec 024 FR-002). Pure: the server
 * passes the stored card (both parts restored), the candidate and the current time. Only the
 * yes/no result may leave the server; the card's times must never be output.
 */

export type ProxyVoteScope = 'within' | 'out_of_card_scope' | 'no_card';

/**
 * - No card, or the card expired (`valid_until <= now`): `no_card`.
 * - The whole candidate `[start, end)` must lie in one `free` availability slot. `tentative`
 *   slots mean "ask before confirming", so they do not allow a proxy vote.
 * - The candidate must not overlap any busy window (half-open, touching ends do not overlap).
 */
export function judgeProxyVote(
  card: Pick<DelegationCard, 'valid_until' | 'availability' | 'busy_reasons'> | null,
  candidate: { start: string; end: string },
  now: Date,
): ProxyVoteScope {
  if (!card || Date.parse(card.valid_until) <= now.getTime()) return 'no_card';
  const start = Date.parse(candidate.start);
  const end = Date.parse(candidate.end);
  if (!(start < end)) return 'out_of_card_scope';
  const inSlot = (card.availability ?? []).some(
    (s) => s.status === 'free' && Date.parse(s.start) <= start && end <= Date.parse(s.end),
  );
  if (!inSlot) return 'out_of_card_scope';
  const busy = (card.busy_reasons ?? []).some(
    (b) => Date.parse(b.start) < end && start < Date.parse(b.end),
  );
  return busy ? 'out_of_card_scope' : 'within';
}
