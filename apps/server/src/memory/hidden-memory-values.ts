import { parseRoomPrivacySettings, splitMemoriesForRoom } from '@dadeul/privacy-guard';
import { ownerContextEnabled } from '../common/owner-context-flag.js';
import type { Prisma } from '../generated/prisma/client.js';

type MemoryDb = Pick<
  Prisma.TransactionClient,
  'memoryCandidate' | 'memoryItem' | 'roomPrivacySetting'
>;

export interface MemoryValue {
  ownerId: string;
  value: string;
}

/**
 * Memories of the members of `roomId`: what stays hidden there, with pending candidates, and what
 * its owner shared to this room (spec 040 FR-021). While sharing is switched off, all are hidden.
 */
export async function roomMemoryValues(
  db: MemoryDb,
  roomId: string,
  now: Date,
): Promise<{ hidden: MemoryValue[]; shared: MemoryValue[] }> {
  const owner = { memberships: { some: { roomId } } };
  // A confirmation moves a candidate into private memory. Read candidates first so
  // the move cannot fall between two lookups and disappear from both results.
  const candidates = await db.memoryCandidate.findMany({
    where: { owner, expiresAt: { gt: now } },
    select: { ownerId: true, sourceMessage: { select: { text: true } } },
  });
  const items = await db.memoryItem.findMany({
    where: { owner },
    select: {
      ownerId: true,
      category: true,
      content: true,
      publicField: true,
      fieldLevel: true,
      visibility: true,
      visibilityRoomId: true,
    },
  });
  const sharers = ownerContextEnabled()
    ? [...new Set(items.filter((i) => i.visibilityRoomId === roomId).map((i) => i.ownerId))]
    : [];
  // Levels are read after the memories, so narrowing a level in between already counts.
  const settings = sharers.length
    ? await db.roomPrivacySetting.findMany({
        where: { roomId, userId: { in: sharers } },
        select: { userId: true, levels: true },
      })
    : [];
  const shared = new Set(
    sharers.flatMap((ownerId) => {
      const { levels } = parseRoomPrivacySettings({
        levels: settings.find(({ userId }) => userId === ownerId)?.levels,
      });
      return splitMemoriesForRoom(items, { roomId, ownerId, ownerIsMember: true, levels, now })
        .shared;
    }),
  );
  const values = (rows: typeof items): MemoryValue[] =>
    rows
      .map(({ ownerId, content }) => ({ ownerId, value: content }))
      .filter(({ value }) => value.trim().length > 0);
  return {
    hidden: [
      ...values(items.filter((item) => !shared.has(item))),
      ...candidates
        .map(({ ownerId, sourceMessage }) => ({ ownerId, value: sourceMessage.text }))
        .filter(({ value }) => value.trim().length > 0),
    ],
    shared: values([...shared]),
  };
}
