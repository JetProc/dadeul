import type { AiQuestionStart, Prisma } from '../generated/prisma/client.js';

/** Later than any message, so every question so far is closed. */
const ALL_CLOSED = new Date(8.64e15);

/**
 * Since when this owner's AI accepts questions in the room; null when the owner never turned
 * access off (spec 063 FR-001, FR-002). While access is off, no question is open. An older server
 * turns access on without clearing `turnedOff`; the binding it created then carries the time.
 */
export async function questionStart(
  db: Prisma.TransactionClient,
  roomId: string,
  userId: string,
): Promise<Date | null> {
  const row = await db.aiQuestionStart.findUnique({
    where: { roomId_userId: { roomId, userId } },
  });
  if (!row?.turnedOff) return startOf(row, null);
  const binding = await db.agentRoomBinding.findFirst({
    where: { roomId, userId, revokedAt: null },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return startOf(row, binding?.createdAt ?? null);
}

/** `questionStart` for a caller that already read the row and the time access was turned on. */
export function startOf(
  row: AiQuestionStart | null | undefined,
  enabledAt: Date | null,
): Date | null {
  if (!row) return null;
  return row.turnedOff ? (enabledAt ?? ALL_CLOSED) : row.questionsFrom;
}

/** What the owner sees: while access is off, the time they turned it off. */
export async function ownerQuestionsFrom(
  db: Prisma.TransactionClient,
  roomId: string,
  userId: string,
): Promise<Date | null> {
  const start = await questionStart(db, roomId, userId);
  if (start?.getTime() !== ALL_CLOSED.getTime()) return start;
  const row = await db.aiQuestionStart.findUnique({
    where: { roomId_userId: { roomId, userId } },
    select: { questionsFrom: true },
  });
  return row?.questionsFrom ?? null;
}

/**
 * The room lock for turning AI access on or off. It excludes everyone who uses `lockRoom`, but
 * lets a foreign key check pass: issuing a link locks the user and then references the room,
 * which would deadlock with a full room lock that waits for that user.
 */
export async function lockRoomAccess(tx: Prisma.TransactionClient, roomId: string) {
  await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} FOR NO KEY UPDATE`;
}

/** The owner turned access off. Call under `lockRoomAccess`, only when access was on. */
export async function closeQuestions(
  tx: Prisma.TransactionClient,
  roomId: string,
  userId: string,
  now: Date,
): Promise<void> {
  const off = { questionsFrom: now, turnedOff: true };
  await tx.aiQuestionStart.upsert({
    where: { roomId_userId: { roomId, userId } },
    create: { roomId, userId, ...off },
    update: off,
  });
}

/**
 * Access is being turned on. Call under `lockRoomAccess`, before the binding changes. Only an
 * owner who had turned it off gets a new start: replacing the AI or joining again keeps the old
 * one, and repeating the request changes nothing.
 */
export async function reopenQuestions(
  tx: Prisma.TransactionClient,
  roomId: string,
  userId: string,
  now: Date,
): Promise<void> {
  const start = await questionStart(tx, roomId, userId);
  if (start === null) return;
  await tx.aiQuestionStart.updateMany({
    where: { roomId, userId, turnedOff: true },
    data: { questionsFrom: start < now ? start : now, turnedOff: false },
  });
}
