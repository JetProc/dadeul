import { z } from 'zod';

/*
 * Scheduling requests, votes and confirmation (spec 017). REST bodies and views for members.
 */

export const RequestStatus = z.enum(['open', 'voting', 'confirmed', 'cancelled']);
export type RequestStatus = z.infer<typeof RequestStatus>;

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const WallTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** The simple request form (spec 017 US1.1, #7 scope). */
export const CreateRequestInput = z.strictObject({
  title: z.string().trim().min(1).max(60),
  date_from: Day,
  date_to: Day,
  duration_minutes: z.number().int().min(30).max(1440).multipleOf(30),
  window: z.strictObject({ start: WallTime, end: WallTime }).optional(),
  time_zone: z.string().min(1).max(64),
});
export type CreateRequestInput = z.infer<typeof CreateRequestInput>;

export const VoteInput = z.strictObject({ candidate_id: z.string().min(1) });
export const ConfirmInput = z.strictObject({ candidate_id: z.string().min(1) });

/**
 * A member's computed status for a candidate as the viewer may see it (S-03). `private` when the
 * member shares no time information with the room.
 */
export const MemberSlotStatus = z.enum(['free', 'tentative', 'unavailable', 'private']);
export type MemberSlotStatus = z.infer<typeof MemberSlotStatus>;

export const CandidateView = z.object({
  id: z.string(),
  start: z.string(),
  end: z.string(),
  statuses: z.array(z.object({ user_id: z.string(), status: MemberSlotStatus })),
  /** Members who voted for this candidate themselves, shown with their names (S-03). */
  voters: z.array(z.string()),
});
export type CandidateView = z.infer<typeof CandidateView>;

export const RequestView = z.object({
  id: z.string(),
  room_id: z.string(),
  requester_id: z.string(),
  title: z.string(),
  date_from: z.string(),
  date_to: z.string(),
  duration_minutes: z.number(),
  window: z.object({ start: z.string(), end: z.string() }).optional(),
  time_zone: z.string(),
  status: RequestStatus,
  candidates: z.array(CandidateView),
  confirmed_candidate_id: z.string().optional(),
  /** Whether the viewer may confirm (requester or room owner, S-01). */
  can_confirm: z.boolean(),
  /** Requester or room owner while open or voting; same rule as the cancel endpoint (FR-008). */
  can_cancel: z.boolean(),
  /** The viewer's own calendar approval expired and may be asked again (017 S-08). */
  can_rerequest_approval: z.boolean(),
  my_vote: z.string().optional(),
  created_at: z.string(),
});
export type RequestView = z.infer<typeof RequestView>;

export const ApprovalView = z.object({
  id: z.string(),
  room_id: z.string(),
  kind: z.string(),
  summary: z.string(),
  request_id: z.string().optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'expired', 'consumed']),
  expires_at: z.string(),
});
export type ApprovalView = z.infer<typeof ApprovalView>;
