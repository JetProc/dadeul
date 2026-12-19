const seoulDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' });

export interface ClarificationRequest {
  roomId: string;
  ownerId: string;
  originalId: string;
  /** Result of the existing scope, conversation order and action eligibility checks. */
  eligible: boolean;
  need: 'none' | 'common' | 'personal';
  isRepresentative: boolean;
}

interface DeliveredClarification {
  roomId: string;
  ownerId: string;
  originalId: string;
  deliveredAt: Date;
}

/**
 * Spec 037 FR-001, FR-002 and FR-007. The caller must serialize the check and successful delivery
 * record by original question and by room/owner, retaining IDs independently of the daily counter.
 */
export function judgeClarification(
  request: ClarificationRequest,
  delivered: readonly DeliveredClarification[],
  now: Date,
): 'answer' | 'ask_room' | 'ask_owner' | 'silent' {
  if (!request.eligible) return 'silent';
  if (request.need === 'none') return 'answer';
  if (request.need === 'common' && !request.isRepresentative) return 'silent';

  const prior = delivered.filter(
    (entry) => entry.roomId === request.roomId && entry.ownerId === request.ownerId,
  );
  const today = seoulDate.format(now);
  if (
    delivered.some(
      (entry) => entry.roomId === request.roomId && entry.originalId === request.originalId,
    ) ||
    prior.filter((entry) => seoulDate.format(entry.deliveredAt) === today).length >= 2
  ) {
    return 'silent';
  }
  return request.need === 'personal' ? 'ask_owner' : 'ask_room';
}
