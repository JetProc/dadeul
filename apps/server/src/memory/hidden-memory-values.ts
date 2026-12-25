import type { Prisma } from '../generated/prisma/client.js';

type HiddenMemoryDb = Pick<Prisma.TransactionClient, 'memoryCandidate' | 'memoryItem'>;

export interface HiddenMemoryValue {
  ownerId: string;
  value: string;
}

/** Owner-only memories and pending candidates of the members of `roomId`. */
export async function memoryHiddenValues(
  db: HiddenMemoryDb,
  roomId: string,
  now: Date,
): Promise<HiddenMemoryValue[]> {
  const owner = { memberships: { some: { roomId } } };
  // A confirmation moves a candidate into private memory. Read candidates first so
  // the move cannot fall between two lookups and disappear from both results.
  const candidates = await db.memoryCandidate.findMany({
    where: { owner, expiresAt: { gt: now } },
    select: { ownerId: true, sourceMessage: { select: { text: true } } },
  });
  const privateItems = await db.memoryItem.findMany({
    where: { owner, visibility: 'owner_only' },
    select: { ownerId: true, content: true },
  });
  return [
    ...privateItems.map(({ ownerId, content }) => ({ ownerId, value: content })),
    ...candidates.map(({ ownerId, sourceMessage }) => ({ ownerId, value: sourceMessage.text })),
  ].filter(({ value }) => value.trim().length > 0);
}
