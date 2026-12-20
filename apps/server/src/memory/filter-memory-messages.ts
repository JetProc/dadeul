import { checkMemoryInput } from '@dadeul/privacy-guard';
import type { Prisma } from '../generated/prisma/client.js';

/** Apply the memory visibility gate after room scope and before sending message text. */
export async function filterMemoryMessages<T extends { text: string }>(
  db: Prisma.TransactionClient,
  roomId: string,
  messages: T[],
): Promise<T[]> {
  if (messages.length === 0) return messages;
  const owner = { memberships: { some: { roomId } } };
  // A confirmation moves a candidate into private memory. Read candidates first so
  // the move cannot fall between two lookups and disappear from both results.
  const candidates = await db.memoryCandidate.findMany({
    where: { owner, expiresAt: { gt: new Date() } },
    select: { sourceMessage: { select: { text: true } } },
  });
  const privateItems = await db.memoryItem.findMany({
    where: { owner, visibility: 'owner_only' },
    select: { content: true },
  });
  const hiddenValues = [
    ...privateItems.map((item) => item.content),
    ...candidates.map(({ sourceMessage }) => sourceMessage.text),
  ];
  return hiddenValues.length
    ? messages.filter(
        (row) =>
          !checkMemoryInput(row.text, hiddenValues).matches.some(
            ({ code }) => code === 'hidden_value',
          ),
      )
    : messages;
}
