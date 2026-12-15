/**
 * Compile-time checks for specs/016-candidate-times US3.4 (T018). Not run by Vitest:
 * `pnpm --filter @dadeul/server typecheck` fails if any `@ts-expect-error` stops erroring.
 */
import type { CoarsenedCard, PrivateCard, PublicCard } from '@dadeul/privacy-guard';
import type { DelegationCard } from '@dadeul/room-protocol';
import { type CandidateMember, toCandidateCard } from '../src/scheduling/candidates.js';

declare const publicPart: PublicCard;
declare const privatePart: PrivateCard;
declare const raw: DelegationCard;
declare const coarsened: CoarsenedCard;

export const rejected: CandidateMember[] = [
  // @ts-expect-error a whole public part must be narrowed with toCandidateCard
  { member_id: 'a', card: publicPart },
  // @ts-expect-error a private part is never candidate input
  { member_id: 'b', card: privatePart },
  // @ts-expect-error a raw delegation card is never candidate input
  { member_id: 'c', card: raw },
];

// @ts-expect-error toCandidateCard refuses a private part
toCandidateCard(privatePart);
// @ts-expect-error toCandidateCard refuses a raw delegation card
toCandidateCard(raw);

export const accepted: CandidateMember[] = [
  { member_id: 'd', card: toCandidateCard(publicPart) },
  { member_id: 'e', card: toCandidateCard(coarsened.public) },
  { member_id: 'f', card: null },
];
