import {
  type AnswerBasis,
  coarsenCard,
  filterForScope,
  type PrivateCard,
  type PublicCard,
  resolveScope,
  restoreCard,
  ruleAnswerBasis,
} from '@dadeul/privacy-guard';
import { Interval } from '@dadeul/room-protocol';
import type { Prisma } from '../generated/prisma/client.js';
import {
  userHasAgentRoomAccess,
  userHasHumanRoomAccess,
} from '../personal-ai-gate/personal-ai-gate.service.js';
import { memberPrivacy } from '../privacy/privacy-settings.service.js';
import { localSituationRuleAnswer } from './rule-answer.js';

const weekdays = ['일', '월', '화', '수', '목', '금', '토'];

function classifyFixedQuestion(
  text: string,
): Parameters<typeof localSituationRuleAnswer>[1] | null {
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

export async function directSituationReplyContext(
  tx: Prisma.TransactionClient,
  input: DirectSituationReplyInput,
  now: Date,
) {
  const { roomId, ownerId, sourceId } = input;
  if (
    input.callerUserId !== undefined &&
    !(await userHasHumanRoomAccess(tx, input.callerUserId, roomId, now))
  )
    return null;
  if (!(await userHasAgentRoomAccess(tx, ownerId, roomId, now, input.grantId))) return null;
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
    select: { text: true, userId: true, kind: true, mentions: true },
  });
  if (!source?.userId) return null;
  // The room lock serializes normal membership edits. These locks also cover cascading
  // account deletion, which can remove a membership without acquiring the room lock.
  const members = await tx.$queryRaw<{ user_id: string; joined_at: Date }[]>`
    SELECT user_id, joined_at
    FROM room_members
    WHERE room_id = ${roomId} AND user_id IN (${source.userId}, ${ownerId})
    ORDER BY user_id
    FOR KEY SHARE
  `;
  if (members.length !== 2) return null;
  const room = await tx.room.findUnique({
    where: { id: roomId },
    select: { ownerId: true, delegationMembershipVersion: true },
  });
  if (!room) return null;
  const { settings, policy, displayName } = await memberPrivacy(tx, roomId, ownerId);
  if (
    !filterForScope([source], resolveScope(settings, policy), { userId: ownerId, agentId: ownerId })
      .length
  ) {
    return null;
  }
  const grant = await tx.agentGrant.findUnique({
    where: { userId: ownerId },
    select: { id: true, version: true },
  });
  if (!grant) return null;
  const stored = await tx.delegationCard.findUnique({
    where: { roomId_userId: { roomId, userId: ownerId } },
  });
  if (
    !stored?.manualVersion ||
    !stored.manualPublicPart ||
    !stored.manualPrivatePart ||
    (stored.validUntil && stored.validUntil > now)
  )
    return null;
  const publicPart = stored.manualPublicPart as unknown as PublicCard<null>;
  // No raw 041 values can be shared here before the 040 visibility intersection is available.
  // The existing 010 levels for legacy fields still determine if there is a room-visible basis.
  const levels = settings.levels;
  if (
    !(
      (levels.time !== 'none' &&
        (publicPart.availability?.length ||
          publicPart.busy?.length ||
          publicPart.busy_reasons?.length)) ||
      (levels.food === 'preferences' &&
        (publicPart.food?.avoid.length || publicPart.food?.like.length))
    )
  )
    return null;
  const mention = displayName ? `@${displayName} ` : '';
  const text =
    mention && source.text.startsWith(mention) ? source.text.slice(mention.length) : source.text;
  const question = classifyFixedQuestion(text.trim());
  if (!question) return null;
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
    cardVersion: stored.manualVersion,
  });
  return { source, question, stored, publicPart, levels, snapshot };
}

export async function checkDirectSituationReply(
  tx: Prisma.TransactionClient,
  input: DirectSituationReplyInput,
  context: NonNullable<Awaited<ReturnType<typeof directSituationReplyContext>>>,
  now: Date,
): Promise<{ text: string; basis: AnswerBasis | null } | null> {
  const rows = await tx.delegationCard.findMany({
    where: {
      roomId: input.roomId,
      OR: [{ validUntil: { gt: now } }, { manualOwnerId: { not: null } }],
    },
    select: {
      userId: true,
      validUntil: true,
      privatePart: true,
      manualPublicPart: true,
      manualPrivatePart: true,
    },
  });
  const roomPrivateCards: PrivateCard<string | null>[] = [];
  for (const row of rows) {
    if (row.validUntil && row.validUntil > now)
      roomPrivateCards.push(row.privatePart as unknown as PrivateCard);
    if (row.userId !== input.ownerId && row.manualPublicPart && row.manualPrivatePart) {
      roomPrivateCards.push(
        restoreCard(
          row.manualPublicPart as unknown as PublicCard<null>,
          row.manualPrivatePart as unknown as PrivateCard<null>,
        ),
      );
    }
  }
  const card = coarsenCard(
    restoreCard(
      context.publicPart,
      context.stored.manualPrivatePart as unknown as PrivateCard<null>,
    ),
    { time: 'none', location: 'none', budget: 'none', food: 'none' },
  );
  const result = localSituationRuleAnswer(
    card,
    context.question,
    context.source.text,
    roomPrivateCards,
  );
  return result.status === 'checked' && ['R1', 'R2', 'R3'].includes(result.rule)
    ? { text: result.text, basis: ruleAnswerBasis(result.rule, card, context.levels) }
    : null;
}
