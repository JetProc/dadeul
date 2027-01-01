import {
  BudgetDisclosure,
  DEFAULT_DISCLOSURE_LEVELS,
  DEFAULT_VISIBILITY_SCOPE,
  type DisclosureLevels,
  FoodDisclosure,
  LocationDisclosure,
  MemorySharedFields,
  RememberDisclosure,
  RoutinesDisclosure,
  TastesDisclosure,
  TimeDisclosure,
  VisibilityScope,
} from './policy.js';

/*
 * Visibility scope (docs/product-spec.md §6 rule 2): how much of a room an owner's agent may
 * read through room.read, and the per-owner, per-room settings that decide it (rule 1 + 2).
 */

/**
 * What a room message is, as far as visibility is concerned.
 * - `chat`: ordinary conversation.
 * - `request`, `vote`, `confirmation`: scheduling signals (a planning request, a vote card, a
 *   confirmed plan).
 * - `system`: server notices, e.g. "someone turned on full-room reading".
 */
export const MessageKind = ['chat', 'request', 'vote', 'confirmation', 'system'] as const;
export type MessageKind = (typeof MessageKind)[number];

const SIGNAL_KINDS: ReadonlySet<MessageKind> = new Set([
  'request',
  'vote',
  'confirmation',
  'system',
]);

/** The fields `filterForScope` needs. Server message types only have to be assignable to it. */
export interface ScopedMessage {
  kind: MessageKind;
  /** Ids of the members and agents the message mentions. */
  mentions: readonly string[];
  /** True when the message called every connected AI in the room (spec 036). */
  mentionAll?: boolean;
}

/** The owner whose agent is reading, and that agent. Mentioning either counts. */
export interface AgentOwner {
  userId: string;
  agentId: string;
}

/**
 * Keep only the messages an agent may read at the given scope.
 * - `mentions`: messages that mention the owner or their agent.
 * - `schedule_signals`: scheduling requests, votes, confirmations, system notices, an @모두
 *   question (spec 036) and mentions; no ordinary chat.
 * - `full_room`: everything.
 *
 * Pass the scope from `resolveScope`, never a stored scope directly: `full_room` is only valid
 * with the owner's consent and while the room owner allows it.
 *
 * Order is preserved and the input is not mutated.
 */
export function filterForScope<M extends ScopedMessage>(
  messages: readonly M[],
  scope: VisibilityScope,
  owner: AgentOwner,
): M[] {
  const mentionsOwner = (m: M) =>
    m.mentions.includes(owner.userId) || m.mentions.includes(owner.agentId);
  switch (scope) {
    case 'mentions':
      return messages.filter(mentionsOwner);
    case 'schedule_signals':
      return messages.filter(
        (m) => SIGNAL_KINDS.has(m.kind) || m.mentionAll === true || mentionsOwner(m),
      );
    case 'full_room':
      return [...messages];
  }
}

/** The fields that tell whether a message asks an owner's AI something, and when. */
export interface AskedMessage {
  authorKind: string;
  mentions: readonly string[];
  mentionAll?: boolean;
  createdAt: Date;
}

/**
 * Whether the message is a question the owner's AI no longer takes: a person mentioned the owner
 * or called @모두 at or before `questionsFrom`, the time the owner turned AI access on again
 * (spec 063 FR-001). Null means the owner never turned it off. This only narrows what an agent
 * gets; it does not change `filterForScope`, which the other-room check also uses.
 */
export function isClosedQuestion(
  message: AskedMessage,
  owner: AgentOwner,
  questionsFrom: Date | null,
): boolean {
  return (
    questionsFrom !== null &&
    message.authorKind === 'human' &&
    (message.mentionAll === true ||
      message.mentions.includes(owner.userId) ||
      message.mentions.includes(owner.agentId)) &&
    message.createdAt.getTime() <= questionsFrom.getTime()
  );
}

/** One owner's privacy settings for one room (rules 1 and 2). */
export interface RoomPrivacySettings {
  levels: DisclosureLevels;
  scope: VisibilityScope;
  /**
   * When the owner consented to `full_room`, as an ISO timestamp. Required for `full_room` to take
   * effect; cleared when they leave `full_room`.
   */
  fullRoomConsentAt: string | null;
}

/** Room-wide policy set by the room owner. */
export interface RoomScopePolicy {
  /** The room owner can forbid `full_room` for everyone in the room. */
  fullRoomForbidden: boolean;
}

export const DEFAULT_ROOM_PRIVACY_SETTINGS: Readonly<RoomPrivacySettings> = Object.freeze({
  levels: DEFAULT_DISCLOSURE_LEVELS,
  scope: DEFAULT_VISIBILITY_SCOPE,
  fullRoomConsentAt: null,
});

// Require a timezone and reject calendar overflow that Date.parse silently normalizes.
function isConsentTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const date = value.slice(0, 10);
  if (
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
      value,
    )
  )
    return false;
  return Number.isFinite(Date.parse(value)) && new Date(date).toISOString().startsWith(date);
}

/**
 * The scope that actually applies. `full_room` without consent, or in a room whose owner forbids
 * it, falls back to the default (`schedule_signals`). The room owner's ban always wins.
 */
export function resolveScope(
  settings: Pick<RoomPrivacySettings, 'scope' | 'fullRoomConsentAt'>,
  policy: RoomScopePolicy,
): VisibilityScope {
  if (settings.scope !== 'full_room') return settings.scope;
  if (policy.fullRoomForbidden || !isConsentTimestamp(settings.fullRoomConsentAt))
    return DEFAULT_VISIBILITY_SCOPE;
  return 'full_room';
}

export type ScopeChange =
  | {
      ok: true;
      settings: RoomPrivacySettings;
      /** True when `full_room` was just turned on: post a system message every member can see. */
      notifyMembers: boolean;
    }
  | { ok: false; reason: 'full_room_forbidden' | 'consent_required' };

/**
 * Apply an owner's request to change their scope in a room.
 * Turning on `full_room` needs explicit consent (`consentAt`, the time they confirmed) and is
 * refused while the room owner forbids it. Leaving `full_room` clears the consent.
 */
export function changeScope(
  current: RoomPrivacySettings,
  requested: VisibilityScope,
  policy: RoomScopePolicy,
  consentAt?: string,
): ScopeChange {
  if (requested !== 'full_room') {
    return {
      ok: true,
      settings: {
        ...current,
        levels: { ...current.levels },
        scope: requested,
        fullRoomConsentAt: null,
      },
      notifyMembers: false,
    };
  }
  if (policy.fullRoomForbidden) return { ok: false, reason: 'full_room_forbidden' };
  if (!isConsentTimestamp(consentAt)) return { ok: false, reason: 'consent_required' };
  const wasOn = resolveScope(current, policy) === 'full_room';
  return {
    ok: true,
    settings: {
      ...current,
      levels: { ...current.levels },
      scope: 'full_room',
      fullRoomConsentAt: consentAt,
    },
    notifyMembers: !wasOn,
  };
}

/**
 * Build settings from untrusted input (a stored row or a settings form): unknown values fall
 * back to the defaults, so a bad value can only make sharing narrower, never wider.
 * `full_room` is kept only together with a consent timestamp.
 */
export function parseRoomPrivacySettings(input: unknown): RoomPrivacySettings {
  const obj = isRecord(input) ? input : {};
  const levelsIn = isRecord(obj.levels) ? obj.levels : {};
  const pick = <T extends string>(allowed: readonly T[], value: unknown, fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;

  const levels: DisclosureLevels = {
    time: pick(TimeDisclosure, levelsIn.time, DEFAULT_DISCLOSURE_LEVELS.time),
    location: pick(LocationDisclosure, levelsIn.location, DEFAULT_DISCLOSURE_LEVELS.location),
    budget: pick(BudgetDisclosure, levelsIn.budget, DEFAULT_DISCLOSURE_LEVELS.budget),
    food: pick(FoodDisclosure, levelsIn.food, DEFAULT_DISCLOSURE_LEVELS.food),
    tastes: pick(TastesDisclosure, levelsIn.tastes, 'none'),
    routines: pick(RoutinesDisclosure, levelsIn.routines, 'none'),
    remember: pick(RememberDisclosure, levelsIn.remember, 'none'),
  };
  for (const field of MemorySharedFields) {
    levels[field] = levelsIn[field] === 'shared' ? 'shared' : 'none';
  }
  const consent = isConsentTimestamp(obj.fullRoomConsentAt) ? obj.fullRoomConsentAt : null;
  let scope = pick(VisibilityScope, obj.scope, DEFAULT_VISIBILITY_SCOPE);
  if (scope === 'full_room' && !consent) scope = DEFAULT_VISIBILITY_SCOPE;
  return { levels, scope, fullRoomConsentAt: scope === 'full_room' ? consent : null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
