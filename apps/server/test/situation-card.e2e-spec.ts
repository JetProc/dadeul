import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  purgeSituationCardAttempts,
  reserveSituationCardAttempt,
} from '../src/situation-card/answer-quota.js';
import { hasDatabase } from './helpers.js';

describe.skipIf(!hasDatabase)('situation card free attempts', () => {
  const db = new PrismaService();
  let owner: string;

  beforeAll(async () => {
    owner = (await db.user.create({ data: {} })).id;
  });

  afterAll(async () => {
    await db.user.deleteMany({ where: { id: owner } });
    await db.$disconnect();
  });

  it('serializes the tenth attempt across rooms and deduplicates before the limit check', async () => {
    const beforeMidnight = () => new Date('2026-12-26T14:59:59Z');
    const midnight = () => new Date('2026-12-26T15:00:00Z');
    for (let index = 0; index < 9; index += 1) {
      expect(await reserveSituationCardAttempt(db, owner, `prior-${index}`, beforeMidnight)).toBe(
        'reserved',
      );
    }
    const requests = ['first-room', 'second-room'];
    const outcomes = await Promise.all(
      requests.map((id) => reserveSituationCardAttempt(db, owner, id, beforeMidnight)),
    );
    expect(outcomes.sort()).toEqual(['limit', 'reserved']);
    expect(await reserveSituationCardAttempt(db, owner, 'prior-0', beforeMidnight)).toBe(
      'duplicate',
    );
    expect(await reserveSituationCardAttempt(db, owner, 'next-day', midnight)).toBe('reserved');
    await purgeSituationCardAttempts(db, midnight());
    expect(await db.situationCardAttempt.count({ where: { userId: owner } })).toBe(1);
  });
});
