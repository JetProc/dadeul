import {
  type CoarsenedCard,
  coarsenCard,
  type PrivateCard,
  type PublicCard,
  restoreCard,
} from './coarsen.js';
import type { DisclosureLevels } from './policy.js';

/** 041 FR-003: an existing projection can only lose new-field visibility. */
function limitSituationDisclosure(
  stored: Pick<PublicCard, 'tastes' | 'routines' | 'remember'>,
  levels: DisclosureLevels,
): DisclosureLevels {
  return {
    ...levels,
    tastes: stored.tastes ? levels.tastes : 'none',
    routines: stored.routines ? levels.routines : 'none',
    remember: stored.remember ? levels.remember : 'none',
  };
}

/** Split a stored agent card again under new levels (spec 014 E3, 041 FR-003). */
export function reprojectDelegatedCard<Expiry extends string | null>(
  stored: CoarsenedCard<Expiry>,
  levels: DisclosureLevels,
): CoarsenedCard<Expiry> {
  return coarsenCard(
    restoreCard(stored.public, stored.private),
    limitSituationDisclosure(stored.public as PublicCard<never>, levels),
  );
}

/** Split a stored manual card again: widening waits until the owner saves the card. */
export function reprojectManualCard<Expiry extends string | null>(
  stored: CoarsenedCard<Expiry>,
  levels: DisclosureLevels,
): CoarsenedCard<Expiry> {
  const pub: PublicCard<Expiry> = stored.public;
  const priv: PrivateCard<Expiry> = stored.private;
  return coarsenCard(restoreCard(pub, priv), {
    ...limitSituationDisclosure(pub as PublicCard<never>, levels),
    time:
      levels.time === 'none' || !(pub.availability || pub.busy || pub.busy_reasons)
        ? 'none'
        : levels.time === 'details' && !pub.busy_reasons
          ? 'availability'
          : levels.time,
    food: pub.food ? levels.food : 'none',
  });
}
