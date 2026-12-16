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

/** Who cast a vote: the member themselves or their AI (spec 024 FR-003). */
export const VoteSource = z.enum(['member', 'agent']);
export type VoteSource = z.infer<typeof VoteSource>;

export const CandidateView = z.object({
  id: z.string(),
  start: z.string(),
  end: z.string(),
  statuses: z.array(z.object({ user_id: z.string(), status: MemberSlotStatus })),
  /** Members whose vote is on this candidate, shown with their names (S-03). */
  voters: z.array(z.string()),
  /**
   * The same votes with who cast them (spec 024 FR-007): the member, or their AI with the
   * provider's display name only (e.g. Claude). No connection or client data.
   */
  votes: z.array(
    z.object({
      user_id: z.string(),
      by: VoteSource,
      provider_name: z.string().optional(),
    }),
  ),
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
  /** Who cast the viewer's own vote (spec 024 US3.1). */
  my_vote_by: VoteSource.optional(),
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

/**
 * The owner's own notice that their AI voted for them (spec 024 FR-008, US1.3). Owner-only, like
 * approvals; never posted to the room.
 */
export const AgentVoteNoticeView = z.object({
  id: z.string(),
  room_id: z.string(),
  request_id: z.string(),
  request_title: z.string(),
  candidate_id: z.string(),
  candidate_start: z.string(),
  provider_name: z.string(),
  created_at: z.string(),
});
export type AgentVoteNoticeView = z.infer<typeof AgentVoteNoticeView>;
