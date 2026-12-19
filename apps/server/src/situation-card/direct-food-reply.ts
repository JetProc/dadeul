import {
  coarsenCard,
  filterForScope,
  type PrivateCard,
  type PublicCard,
  resolveScope,
  restoreCard,
} from '@dadeul/privacy-guard';
import type { Prisma } from '../generated/prisma/client.js';
import { memberPrivacy } from '../privacy/privacy-settings.service.js';
import { localSituationRuleAnswer } from './rule-answer.js';

export interface DirectFoodReplyInput {
  roomId: string;
  ownerId: string;
  sourceId: string;
}

export async function directFoodReplyContext(
  tx: Prisma.TransactionClient,
  input: DirectFoodReplyInput,
  now: Date,
) {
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
    select: { id: true, roomId: true, version: true },
  });
  if (grant && (grant.roomId === null || grant.roomId === roomId)) return null;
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
  // Recognize only a direct food question. Action requests and other question kinds stay silent.
  const match = /^([가-힣a-zA-Z0-9]+(?: [가-힣a-zA-Z0-9]+){0,4}) 먹을 수 있어\?$/u.exec(
    text.trim(),
  );
  const name = match?.[1];
  if (!name) return null;
  const snapshot = JSON.stringify({
    source,
    members,
    room,
    settings,
    policy,
    displayName,
    grant,
    cardVersion: stored.manualVersion,
  });
  return { source, name: name === '매운 거' ? '매운 음식' : name, stored, publicPart, snapshot };
}

export async function checkDirectFoodReply(
  tx: Prisma.TransactionClient,
  input: DirectFoodReplyInput,
  context: NonNullable<Awaited<ReturnType<typeof directFoodReplyContext>>>,
  now: Date,
) {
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
    { kind: 'food', name: context.name },
    context.source.text,
    roomPrivateCards,
  );
  return result.status === 'checked' && result.rule === 'R2' ? result.text : null;
}
