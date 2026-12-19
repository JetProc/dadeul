import { describe, expect, it } from 'vitest';
import { confirmDelegation, grantsToStop, judgeDelegatedExecution } from './permissions.js';

const now = Date.UTC(2026, 11, 20);
const current = {
  roomId: 'room',
  versions: { permission: 'permission', membership: 'members', card: 'card' },
  cardExpiresAt: now + 60 * 60_000,
  publicFields: ['availability'],
};
const candidate = {
  id: 'candidate',
  ownerId: 'owner',
  createdAt: now,
  versions: current.versions,
  scope: {
    roomId: 'room',
    topic: 'dinner',
    mode: 'once',
    actions: ['vote'],
    publicFields: [],
    expiresAt: now + 30 * 60_000,
  },
};
const decision = {
  candidateId: candidate.id,
  ownerId: candidate.ownerId,
  source: 'owner_confirmation',
  previousDelegationConfirmed: false,
} as const;
const execution = {
  ownerId: candidate.ownerId,
  topic: 'dinner',
  actions: ['vote'],
  fields: [],
  externalAction: false,
};

describe('037 FR-003–006 owner confirmation', () => {
  it('allows a single vote only after owner confirmation', () => {
    expect(judgeDelegatedExecution(null, execution, current, now)).toBe('deny');
    const grant = confirmDelegation(candidate, decision, current, now);
    expect(judgeDelegatedExecution(grant, execution, current, now)).toBe('consume_once');
  });

  it('denies non-owner, indirect, stale, expired and consumed candidates', () => {
    expect(
      confirmDelegation(candidate, { ...decision, ownerId: 'other' }, current, now),
    ).toBeNull();
    expect(confirmDelegation(candidate, { ...decision, source: 'other' }, current, now)).toBeNull();
    expect(
      confirmDelegation(candidate, { ...decision, candidateId: 'old' }, current, now),
    ).toBeNull();
    expect(confirmDelegation(candidate, decision, current, now + 10 * 60_000)).toBeNull();
    expect(confirmDelegation(null, decision, current, now)).toBeNull();
    for (const version of ['permission', 'membership', 'card'] as const) {
      const changed = { ...current, versions: { ...current.versions, [version]: 'new' } };
      expect(confirmDelegation(candidate, decision, changed, now)).toBeNull();
    }
  });

  it('requires a separate confirmed recurring scope with an explicit end date', () => {
    const recurring = { ...candidate, scope: { ...candidate.scope, mode: 'recurring' } };
    const returning = { ...decision, previousDelegationConfirmed: true };
    expect(confirmDelegation(recurring, decision, current, now)).toBeNull();
    const noEnd = { ...recurring, scope: { ...recurring.scope, expiresAt: undefined } };
    expect(confirmDelegation(noEnd, returning, current, now)).toBeNull();
    const grant = confirmDelegation(recurring, returning, current, now);
    expect(judgeDelegatedExecution(grant, execution, current, now)).toBe('allow');
  });

  it.each([
    { actions: [] },
    { actions: ['payment'] },
    { publicFields: ['hidden'] },
    { expiresAt: now },
  ])('denies an out-of-bounds candidate %j', (scope) => {
    expect(
      confirmDelegation(
        { ...candidate, scope: { ...candidate.scope, ...scope } },
        decision,
        current,
        now,
      ),
    ).toBeNull();
  });
});

describe('037 FR-005, FR-006 and FR-008 execution and stop', () => {
  const grant = confirmDelegation(candidate, decision, current, now);

  it.each([
    { ownerId: 'other' },
    { topic: 'travel' },
    { actions: ['vote', 'write'] },
    { actions: ['share_public'] },
    { fields: ['hidden'] },
    { externalAction: true },
  ])('denies execution outside the confirmed scope %j', (request) => {
    expect(judgeDelegatedExecution(grant, { ...execution, ...request }, current, now)).toBe('deny');
  });

  it('rechecks card expiry, grant expiry and current versions', () => {
    expect(judgeDelegatedExecution(grant, execution, current, candidate.scope.expiresAt)).toBe(
      'deny',
    );
    expect(judgeDelegatedExecution(grant, execution, { ...current, cardExpiresAt: now }, now)).toBe(
      'deny',
    );
    expect(judgeDelegatedExecution(grant, execution, { ...current, roomId: 'other' }, now)).toBe(
      'deny',
    );
    for (const version of ['permission', 'membership', 'card'] as const) {
      const changed = { ...current, versions: { ...current.versions, [version]: 'new' } };
      expect(judgeDelegatedExecution(grant, execution, changed, now)).toBe('deny');
    }
  });

  it('limits clear revocations to the exact scope and ambiguous stops to the owner', () => {
    if (!grant) throw new Error('Expected a grant');
    const anotherScope = { ...grant, id: 'different', scope: { ...grant.scope, topic: 'travel' } };
    const otherOwner = { ...grant, id: 'other', ownerId: 'other' };
    const active = [grant, anotherScope, otherOwner];
    expect(grantsToStop(active, grant.ownerId, { roomId: 'room', topic: 'dinner' })).toEqual([
      grant.id,
    ]);
    expect(grantsToStop(active, grant.ownerId, null)).toEqual([grant.id, anotherScope.id]);
    expect(judgeDelegatedExecution(null, execution, current, now)).toBe('deny');
  });
});
