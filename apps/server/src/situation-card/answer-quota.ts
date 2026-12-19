import type { PrismaService } from '../prisma/prisma.service.js';

const FREE_ANSWER_LIMIT = 10;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function situationCardQuotaDay(now: Date): Date {
  const date = new Date(now.getTime() + KST_OFFSET_MS);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

export async function purgeSituationCardAttempts(prisma: PrismaService, now: Date) {
  return prisma.situationCardAttempt.deleteMany({
    where: { day: { lt: situationCardQuotaDay(now) } },
  });
}

/** Called once, immediately before a model call for an eligible question. */
export async function reserveSituationCardAttempt(
  prisma: PrismaService,
  userId: string,
  requestId: string,
  now: () => Date,
): Promise<'reserved' | 'duplicate' | 'limit' | 'owner_unavailable'> {
  return prisma.$transaction(async (tx) => {
    // The owner is the shared lock across rooms, even before the first attempt.
    const owner = await tx.$queryRaw<
      unknown[]
    >`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    if (!owner.length) return 'owner_unavailable';
    const day = situationCardQuotaDay(now());
    const existing = await tx.situationCardAttempt.findUnique({
      where: { userId_requestId: { userId, requestId } },
    });
    if (existing) return 'duplicate';
    const used = await tx.situationCardAttempt.count({ where: { userId, day } });
    if (used >= FREE_ANSWER_LIMIT) return 'limit';
    await tx.situationCardAttempt.create({ data: { userId, requestId, day } });
    return 'reserved';
  });
}
