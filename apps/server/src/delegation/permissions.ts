import { z } from 'zod';

const action = z.enum(['vote', 'write', 'share_public']);
const scopeSchema = z.strictObject({
  roomId: z.string().min(1),
  topic: z.string().min(1),
  actions: z.array(action).min(1),
  publicFields: z.array(z.string().min(1)),
  mode: z.enum(['once', 'recurring']),
  expiresAt: z.number().finite(),
});

type Scope = z.infer<typeof scopeSchema>;

interface Versions {
  permission: string;
  membership: string;
  card: string;
}

interface Candidate {
  id: string;
  ownerId: string;
  scope: unknown;
  versions: Versions;
  createdAt: number;
}

interface CurrentContext {
  roomId: string;
  versions: Versions;
  cardExpiresAt: number;
  /** Fields the existing disclosure rules permit for the current card. */
  publicFields: readonly string[];
}

export interface DelegationGrant {
  id: string;
  ownerId: string;
  scope: Scope;
  versions: Versions;
}

const CANDIDATE_LIFETIME_MS = 10 * 60 * 1000;

function sameVersions(a: Versions, b: Versions): boolean {
  return a.permission === b.permission && a.membership === b.membership && a.card === b.card;
}

/**
 * Spec 037 FR-003–006. Read the candidate and current versions under the same lock, then consume
 * the candidate and write the grant together. Each current version comes from server state.
 */
export function confirmDelegation(
  candidate: Candidate | null,
  decision: {
    candidateId: string;
    ownerId: string;
    source: 'owner_confirmation' | 'other';
    previousDelegationConfirmed: boolean;
  },
  current: CurrentContext,
  now: number,
): DelegationGrant | null {
  if (
    !candidate ||
    decision.source !== 'owner_confirmation' ||
    decision.candidateId !== candidate.id ||
    decision.ownerId !== candidate.ownerId ||
    now < candidate.createdAt ||
    now >= candidate.createdAt + CANDIDATE_LIFETIME_MS ||
    !sameVersions(candidate.versions, current.versions) ||
    !(current.cardExpiresAt > now)
  ) {
    return null;
  }

  const parsed = scopeSchema.safeParse(candidate.scope);
  if (!parsed.success) return null;
  const scope = parsed.data;
  if (
    scope.roomId !== current.roomId ||
    scope.expiresAt <= now ||
    (scope.mode === 'recurring' && !decision.previousDelegationConfirmed) ||
    !scope.publicFields.every((field) => current.publicFields.includes(field))
  ) {
    return null;
  }
  return { id: candidate.id, ownerId: candidate.ownerId, scope, versions: current.versions };
}

/**
 * Spec 037 FR-005, FR-006 and FR-008. Pass only the current active grant, read under the same
 * lock as revocation. Commit one-time consumption and the execution record atomically.
 */
export function judgeDelegatedExecution(
  grant: DelegationGrant | null,
  request: {
    ownerId: string;
    topic: string;
    actions: readonly string[];
    fields: readonly string[];
    externalAction: boolean;
  },
  current: CurrentContext,
  now: number,
): 'deny' | 'allow' | 'consume_once' {
  if (
    !grant ||
    grant.ownerId !== request.ownerId ||
    grant.scope.roomId !== current.roomId ||
    grant.scope.topic !== request.topic ||
    !(grant.scope.expiresAt > now && current.cardExpiresAt > now) ||
    !sameVersions(grant.versions, current.versions) ||
    request.externalAction ||
    request.actions.length === 0 ||
    !request.actions.every((action) => grant.scope.actions.some((allowed) => action === allowed)) ||
    !request.fields.every(
      (field) => grant.scope.publicFields.includes(field) && current.publicFields.includes(field),
    ) ||
    (request.fields.length > 0 && !request.actions.includes('share_public'))
  ) {
    return 'deny';
  }
  return grant.scope.mode === 'once' ? 'consume_once' : 'allow';
}

/** An ambiguous owner stop suspends all plausible targets before asking about scope. */
export function grantsToStop(
  grants: readonly DelegationGrant[],
  ownerId: string,
  target: { roomId: string; topic: string } | null,
): string[] {
  return grants
    .filter(
      (grant) =>
        grant.ownerId === ownerId &&
        (!target || (grant.scope.roomId === target.roomId && grant.scope.topic === target.topic)),
    )
    .map((grant) => grant.id);
}
