import {
  type AnswerBasis,
  type CoarsenedCard,
  type DisclosureLevels,
  type FixedQuestion,
  filterForScope,
  hasPublicItem,
  isClosedQuestion,
  type PublicCard,
  publicFixedCard,
  publicSituationAnswer,
  resolveScope,
  ruleAnswerBasis,
} from '@dadeul/privacy-guard';
import { Interval } from '@dadeul/room-protocol';
import type { Prisma } from '../generated/prisma/client.js';
import {
  userHasAgentRoomAccess,
  userHasHumanRoomAccess,
} from '../personal-ai-gate/personal-ai-gate.service.js';
import { memberPrivacy } from '../privacy/privacy-settings.service.js';
import { questionStart } from '../privacy/question-start.js';

const weekdays = ['일', '월', '화', '수', '목', '금', '토'];

function classifyFixedQuestion(text: string): FixedQuestion | null {
  if (/^못 먹는 (?:거|음식) 있어\?$/u.test(text)) return { kind: 'food_list' };
  const food = /^([가-힣a-zA-Z0-9]+(?: [가-힣a-zA-Z0-9]+){0,4}) 먹을 수 있어\?$/u.exec(text)?.[1];
  if (food) return { kind: 'food', name: food === '매운 거' ? '매운 음식' : food };

  const dateRange =
    /^한국 시간 (\d{4}-\d{2}-\d{2}) ([0-2]\d:[0-5]\d)부터 ([0-2]\d:[0-5]\d)까지 돼\?$/u.exec(text);
  if (dateRange) {
    const [, date, from, to] = dateRange;
    const window = Interval.safeParse({
      start: `${date}T${from}+09:00`,
      end: `${date}T${to}+09:00`,
    });
    if (window.success) return { kind: 'availability', window: window.data };
  }

  const routine =
    /^([일월화수목금토])요일 ((?:[01]\d|2[0-3]):[0-5]\d)부터 ((?:[01]\d|2[0-3]):[0-5]\d)까지 생활 리듬 괜찮아\?$/u.exec(
      text,
    );
  if (!routine) return null;
  const [, weekday, start, end] = routine;
  if (!weekday || !start || !end || start === end) return null;
  return { kind: 'routine', day: weekdays.indexOf(weekday), start, end };
}

export interface DirectSituationReplyInput {
  roomId: string;
  ownerId: string;
  sourceId: string;
  grantId?: string;
  callerUserId?: string;
}

export interface FixedQuestionContext {
  question: FixedQuestion;
  levels: DisclosureLevels;
  /**
   * `delegated` while the owner's AI card is valid, otherwise `manual`. `answers` holds only the
   * fields the room may hear. Null when there is no card. Whether a private part has anything in
   * it is not known here on purpose (spec 055 FR-002).
   */
  card: {
    kind: 'delegated' | 'manual';
    answers: PublicCard<string | null>;
    validUntil: Date | null;
  } | null;
  /** Changes with the card or the owner's settings, so a waiting sentence can be dropped. */
  cardVersion: string;
  snapshot: string;
}

/**
 * Read one fixed-form question to exactly one person (spec 041 R1–R3, 055). `other` means the
 * question is not one of them; `silent` means it is, but nothing may be said about it now.
 */
export async function fixedQuestionContext(
  tx: Prisma.TransactionClient,
  input: DirectSituationReplyInput,
  now: Date,
): Promise<FixedQuestionContext | 'other' | 'silent'> {
  const { roomId, ownerId, sourceId } = input;
  const source = await tx.message.findFirst({
    where: {
      id: sourceId,
      roomId,
      authorKind: 'human',
      kind: 'chat',
      mentionAll: false,
      userId: { not: ownerId },
      mentions: { equals: [ownerId] },
    },
    select: {
      text: true,
      userId: true,
      kind: true,
      mentions: true,
      authorKind: true,
      createdAt: true,
    },
  });
  if (!source?.userId) return 'other';
  const owner = await tx.user.findUnique({
    where: { id: ownerId },
    select: { displayName: true },
  });
  const mention = owner?.displayName ? `@${owner.displayName} ` : '';
  const text =
    mention && source.text.startsWith(mention) ? source.text.slice(mention.length) : source.text;
  const question = classifyFixedQuestion(text.trim());
  if (!question) return 'other';
  const asked = { userId: ownerId, agentId: ownerId };
  if (isClosedQuestion(source, asked, await questionStart(tx, roomId, ownerId))) return 'silent';

  if (
    input.callerUserId !== undefined &&
    !(await userHasHumanRoomAccess(tx, input.callerUserId, roomId, now))
  )
    return 'silent';
  if (!(await userHasAgentRoomAccess(tx, ownerId, roomId, now, input.grantId))) return 'silent';
  // The room lock serializes normal membership edits. These locks also cover cascading
  // account deletion, which can remove a membership without acquiring the room lock.
  const members = await tx.$queryRaw<{ user_id: string; joined_at: Date }[]>`
    SELECT user_id, joined_at
    FROM room_members
    WHERE room_id = ${roomId} AND user_id IN (${source.userId}, ${ownerId})
    ORDER BY user_id
    FOR KEY SHARE
  `;
  if (members.length !== 2) return 'silent';
  const room = await tx.room.findUnique({
    where: { id: roomId },
    select: { ownerId: true, delegationMembershipVersion: true },
  });
  if (!room) return 'silent';
  const { settings, policy, displayName } = await memberPrivacy(tx, roomId, ownerId);
  if (
    !filterForScope([source], resolveScope(settings, policy), { userId: ownerId, agentId: ownerId })
      .length
  ) {
    return 'silent';
  }
  const grant = await tx.agentGrant.findUnique({
    where: { userId: ownerId },
    select: { id: true, version: true },
  });
  if (!grant) return 'silent';
  const { card, cardVersion } = await publicCardState(tx, roomId, ownerId, now);
  const snapshot = JSON.stringify({
    source,
    members,
    room,
    settings,
    policy,
    displayName,
    grant,
    callerUserId: input.callerUserId ?? null,
    targetGrantId: input.grantId ?? null,
    cardVersion,
  });
  return { question, levels: settings.levels, card, cardVersion, snapshot };
}

/** The owner's card without its private columns, and a version that covers the settings too. */
export async function publicCardState(
  tx: Prisma.TransactionClient,
  roomId: string,
  ownerId: string,
  now: Date,
): Promise<Pick<FixedQuestionContext, 'card' | 'cardVersion'>> {
  const { settings } = await memberPrivacy(tx, roomId, ownerId);
  const stored = await tx.delegationCard.findUnique({
    where: { roomId_userId: { roomId, userId: ownerId } },
    select: {
      publicPart: true,
      validUntil: true,
      updatedAt: true,
      manualPublicPart: true,
      manualVersion: true,
    },
  });
  const state = (
    kind: 'delegated' | 'manual' | null,
    part: unknown,
    version: string | null,
    validUntil: Date | null = null,
  ) => ({
    card: kind && {
      kind,
      answers: publicFixedCard(part as PublicCard<string | null>, settings.levels),
      validUntil,
    },
    cardVersion: JSON.stringify([kind, version, settings.levels, settings.scope]),
  });
  if (stored?.validUntil && stored.validUntil > now)
    return state('delegated', stored.publicPart, stored.updatedAt.toISOString(), stored.validUntil);
  if (stored?.manualVersion && stored.manualPublicPart)
    return state('manual', stored.manualPublicPart, stored.manualVersion);
  return state(null, null, null);
}

/**
 * What happens to a question in the room, decided from the public part alone:
 * `answer` the server answers now, `model` the public item exists and the model answers as
 * before, `ask_owner` only the fixed notice goes out, whether or not anything private exists.
 */
export function fixedQuestionRoute(
  context: FixedQuestionContext,
): 'answer' | 'model' | 'ask_owner' {
  const { card, question } = context;
  if (!card) return 'ask_owner';
  if (card.kind === 'delegated')
    return hasPublicItem(card.answers, question) ? 'model' : 'ask_owner';
  return publicSituationAnswer(card.answers, question) ? 'answer' : 'ask_owner';
}

/** The context of a question the server can answer from the public part, otherwise null. */
export async function directSituationReplyContext(
  tx: Prisma.TransactionClient,
  input: DirectSituationReplyInput,
  now: Date,
) {
  const context = await fixedQuestionContext(tx, input, now);
  if (typeof context === 'string' || !context.card || fixedQuestionRoute(context) !== 'answer')
    return null;
  const answer = publicSituationAnswer(context.card.answers, context.question);
  return answer && { ...context, answer };
}

/** The owner's record of a public answer (spec 051). Read after the answer is decided. */
export async function directSituationReplyBasis(
  tx: Prisma.TransactionClient,
  input: DirectSituationReplyInput,
  context: NonNullable<Awaited<ReturnType<typeof directSituationReplyContext>>>,
): Promise<AnswerBasis | null> {
  const card = await wholeCard(tx, input.roomId, input.ownerId, 'manual');
  return card && ruleAnswerBasis(context.answer.rule, card, context.levels);
}

/** Both parts of the stored card. Never call this before the room has its answer or notice. */
export async function wholeCard(
  tx: Prisma.TransactionClient,
  roomId: string,
  ownerId: string,
  kind: 'delegated' | 'manual',
): Promise<CoarsenedCard<string | null> | null> {
  const stored = await tx.delegationCard.findUnique({
    where: { roomId_userId: { roomId, userId: ownerId } },
    select: {
      publicPart: true,
      privatePart: true,
      manualPublicPart: true,
      manualPrivatePart: true,
    },
  });
  const parts =
    kind === 'delegated'
      ? { public: stored?.publicPart, private: stored?.privatePart }
      : { public: stored?.manualPublicPart, private: stored?.manualPrivatePart };
  return parts.public && parts.private ? (parts as unknown as CoarsenedCard<string | null>) : null;
}
