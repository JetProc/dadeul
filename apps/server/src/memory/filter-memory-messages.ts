import { checkMemoryInput } from '@dadeul/privacy-guard';
import type { Prisma } from '../generated/prisma/client.js';

/** Fixed placeholder returned instead of a hidden request title or room name. */
export const HIDDEN_MEMORY_PLACEHOLDER = '[비공개]';

type MemoryFilterDb = Pick<Prisma.TransactionClient, 'memoryCandidate' | 'memoryItem'>;

/** Owner-only memories and pending candidates visible to members of `roomId`. */
export async function memoryHiddenValues(
  db: MemoryFilterDb,
  roomId: string,
  now: Date = new Date(),
): Promise<string[]> {
  const owner = { memberships: { some: { roomId } } };
  // A confirmation moves a candidate into private memory. Read candidates first so
  // the move cannot fall between two lookups and disappear from both results.
  const candidates = await db.memoryCandidate.findMany({
    where: { owner, expiresAt: { gt: now } },
    select: { sourceMessage: { select: { text: true } } },
  });
  const privateItems = await db.memoryItem.findMany({
    where: { owner, visibility: 'owner_only' },
    select: { content: true },
  });
  return [
    ...privateItems.map((item) => item.content),
    ...candidates.map(({ sourceMessage }) => sourceMessage.text),
  ].filter((value) => value.trim().length > 0);
}

/** True when text repeats a hidden memory or pending candidate value. */
export function isMemoryHiddenText(text: string, hiddenValues: readonly string[]): boolean {
  return (
    hiddenValues.length > 0 &&
    checkMemoryInput(text, hiddenValues).matches.some(({ code }) => code === 'hidden_value')
  );
}

/** Hide a request title or room name that would repeat a hidden memory value. */
export function hideMemoryText(text: string, hiddenValues: readonly string[]): string {
  return isMemoryHiddenText(text, hiddenValues) ? HIDDEN_MEMORY_PLACEHOLDER : text;
}

/** Apply the memory visibility gate after room scope and before sending message text. */
export async function filterMemoryMessages<T extends { text: string }>(
  db: MemoryFilterDb,
  roomId: string,
  messages: T[],
): Promise<T[]> {
  if (messages.length === 0) return messages;
  const hiddenValues = await memoryHiddenValues(db, roomId);
  return hiddenValues.length
    ? messages.filter((row) => !isMemoryHiddenText(row.text, hiddenValues))
    : messages;
}
