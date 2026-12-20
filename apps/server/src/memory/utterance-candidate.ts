import { filterForScope, resolveScope } from '@dadeul/privacy-guard';
import type { Message, Prisma } from '../generated/prisma/client.js';
import { lockRoom, memberPrivacy } from '../privacy/privacy-settings.service.js';

const DAY_MS = 24 * 60 * 60_000;

/** Recognize the food-preference statement in 040 without interpreting other chat or quotations. */
export function foodUtterance(text: string): boolean {
  return (
    text.length <= 200 &&
    /^나 요즘 [가-힣A-Za-z]+(?: [가-힣A-Za-z]+){0,3} 끊었어[.]?$/u.test(text.trim())
  );
}

type Source = Pick<
  Message,
  | 'userId'
  | 'authorKind'
  | 'kind'
  | 'roomId'
  | 'mentions'
  | 'mentionAll'
  | 'text'
  | 'replyToId'
  | 'bundleId'
>;

export async function mayReadFoodUtterance(
  tx: Prisma.TransactionClient,
  source: Source,
  ownerId: string,
) {
  if (
    source.userId !== ownerId ||
    source.authorKind !== 'human' ||
    source.kind !== 'chat' ||
    source.mentionAll ||
    source.replyToId ||
    source.bundleId ||
    !foodUtterance(source.text)
  )
    return false;

  const member = await tx.roomMember.findUnique({
    where: { roomId_userId: { roomId: source.roomId, userId: ownerId } },
    select: { roomId: true },
  });
  if (!member) return false;
  const { settings, policy } = await memberPrivacy(tx, source.roomId, ownerId);
  return (
    filterForScope([source], resolveScope(settings, policy), { userId: ownerId, agentId: ownerId })
      .length > 0
  );
}

/** Stage a reference to a committed human message. Never store its text before confirmation. */
export async function stageFoodUtterance(tx: Prisma.TransactionClient, source: Message) {
  const ownerId = source.userId;
  if (!ownerId) return;
  await lockRoom(tx, source.roomId);
  if (!(await mayReadFoodUtterance(tx, source, ownerId))) return;
  const suppressed = await tx.memoryCandidateSuppression.findFirst({
    where: {
      ownerId,
      sourceMessageId: source.id,
      sourceMessageVersion: source.version,
      expiresAt: { gt: source.createdAt },
    },
    select: { id: true },
  });
  if (suppressed) return;
  await tx.memoryCandidate.create({
    data: {
      ownerId,
      roomId: source.roomId,
      category: 'food',
      sourceMessageId: source.id,
      sourceMessageVersion: source.version,
      expiresAt: new Date(source.createdAt.getTime() + 7 * DAY_MS),
    },
  });
}
