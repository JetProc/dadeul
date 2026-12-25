import { randomBytes } from 'node:crypto';
import type { LoggerService } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AI_GUARD_PROVIDER } from '../src/ai-guard/ai-guard.types.js';
import { AppModule } from '../src/app.module.js';
import { DevOutboxMailer, MAILER } from '../src/auth/mailer.js';
import { AccountDeletionPurge } from '../src/chat/account-deletion-purge.js';
import { CLOCK, type Clock } from '../src/common/clock.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  FakeGuardProvider,
  hasDatabase,
  listenOnLoopback,
  signIn,
  type TestApp,
} from './helpers.js';

class CaptureLogger implements LoggerService {
  lines: string[] = [];
  private push(...args: unknown[]) {
    this.lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  }
  log = (...a: unknown[]) => this.push(...a);
  error = (...a: unknown[]) => this.push(...a);
  warn = (...a: unknown[]) => this.push(...a);
  debug = (...a: unknown[]) => this.push(...a);
  verbose = (...a: unknown[]) => this.push(...a);
}

const DAY_MS = 24 * 60 * 60 * 1000;
const hash = () => randomBytes(32).toString('hex');

describe.skipIf(!hasDatabase)('account deletion ledger purge (e2e, database)', () => {
  let t: TestApp;
  let prisma: PrismaService;
  let purge: AccountDeletionPurge;
  const logs = new CaptureLogger();
  let now = new Date();
  const clock: Clock = { now: () => now };
  const ownedHashes = new Set<string>();
  let previousBudgetKey: string | undefined;

  beforeAll(async () => {
    const outbox = new DevOutboxMailer();
    previousBudgetKey = process.env.AI_GUARD_BUDGET_KEY;
    process.env.AI_GUARD_BUDGET_KEY = `account-deletion-${Math.random().toString(36).slice(2)}`;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AI_GUARD_PROVIDER)
      .useValue(new FakeGuardProvider())
      .overrideProvider(MAILER)
      .useValue(outbox)
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    const app = moduleRef.createNestApplication({ logger: logs });
    t = { app, url: await listenOnLoopback(app), outbox };
    prisma = app.get(PrismaService);
    purge = app.get(AccountDeletionPurge);
  });

  afterEach(async () => {
    if (ownedHashes.size > 0) {
      await prisma.accountDeletion.deleteMany({
        where: { accountHash: { in: [...ownedHashes] } },
      });
      ownedHashes.clear();
    }
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await t.app.close();
    if (previousBudgetKey === undefined) delete process.env.AI_GUARD_BUDGET_KEY;
    else process.env.AI_GUARD_BUDGET_KEY = previousBudgetKey;
  });

  async function ledgerEntry(deletedAt: Date): Promise<string> {
    const accountHash = hash();
    ownedHashes.add(accountHash);
    await prisma.accountDeletion.create({ data: { accountHash, deletedAt } });
    return accountHash;
  }

  it('purges exactly 30 days old and older entries but keeps younger entries and active users', async () => {
    const active = await signIn(t, undefined, '합성활성');
    now = new Date();
    const exact = await ledgerEntry(new Date(now.getTime() - 30 * DAY_MS));
    const under = await ledgerEntry(new Date(now.getTime() - (30 * DAY_MS - 60_000)));
    const over = await ledgerEntry(new Date(now.getTime() - (30 * DAY_MS + 60_000)));
    const underTime = new Date(now.getTime() - (30 * DAY_MS - 60_000));

    await purge.purgeExpired();
    expect(await prisma.accountDeletion.findUnique({ where: { accountHash: exact } })).toBeNull();
    expect(await prisma.accountDeletion.findUnique({ where: { accountHash: over } })).toBeNull();
    const kept = await prisma.accountDeletion.findUnique({ where: { accountHash: under } });
    expect(kept?.deletedAt.getTime()).toBe(underTime.getTime());
    expect(await prisma.user.findUnique({ where: { id: active.userId } })).toBeTruthy();

    // Re-running is idempotent and leaves the younger entry and active user untouched.
    await purge.purgeExpired();
    expect(await prisma.accountDeletion.findUnique({ where: { accountHash: exact } })).toBeNull();
    expect(await prisma.accountDeletion.findUnique({ where: { accountHash: over } })).toBeNull();
    expect(await prisma.accountDeletion.findUnique({ where: { accountHash: under } })).toBeTruthy();
    expect(await prisma.user.findUnique({ where: { id: active.userId } })).toBeTruthy();
  });

  it('treats exactly now minus 30 days as expired with a fixed clock', async () => {
    now = new Date('2026-12-20T12:00:00.000Z');
    const exact = await ledgerEntry(new Date(now.getTime() - 30 * DAY_MS));
    const justInside = await ledgerEntry(new Date(now.getTime() - 30 * DAY_MS + 1_000));
    const justOutside = await ledgerEntry(new Date(now.getTime() - 30 * DAY_MS - 1_000));

    await purge.purgeExpired();
    expect(await prisma.accountDeletion.findUnique({ where: { accountHash: exact } })).toBeNull();
    expect(
      await prisma.accountDeletion.findUnique({ where: { accountHash: justOutside } }),
    ).toBeNull();
    expect(
      await prisma.accountDeletion.findUnique({ where: { accountHash: justInside } }),
    ).toBeTruthy();
  });

  it('purges photo deletions at exactly 8 days and logs only a count', async () => {
    now = new Date();
    const entry = async (ageMs: number): Promise<string> => {
      const photoHash = hash();
      const deletedAt = new Date(now.getTime() - ageMs);
      await prisma.profilePhotoDeletion.create({ data: { photoHash, deletedAt } });
      return photoHash;
    };
    const exact = await entry(8 * DAY_MS);
    const inside = await entry(8 * DAY_MS - 60_000);
    logs.lines = [];

    await purge.purgeExpiredPhotos();
    await purge.purgeExpiredPhotos();
    const left = await prisma.profilePhotoDeletion.findMany({
      where: { photoHash: { in: [exact, inside] } },
    });
    expect(left).toEqual([
      { photoHash: inside, deletedAt: new Date(now.getTime() - 8 * DAY_MS + 60_000) },
    ]);
    const line = logs.lines.join('\n');
    expect(line).toContain('photo_deletion.purged');
    expect(line).not.toContain(exact);
    await prisma.profilePhotoDeletion.delete({ where: { photoHash: inside } });
  });

  it('purges at start-up and only logs a count, never the account hash', async () => {
    now = new Date();
    const expired = await ledgerEntry(new Date(now.getTime() - 30 * DAY_MS));
    const fresh = await ledgerEntry(new Date(now.getTime() - 60_000));
    logs.lines = [];

    purge.onModuleInit();
    await vi.waitFor(async () => {
      expect(
        await prisma.accountDeletion.findUnique({ where: { accountHash: expired } }),
      ).toBeNull();
      // Logged only after the delete returns, which can be later than the row disappearing.
      expect(logs.lines.join('\n')).toContain('account_deletion.purged');
    });
    expect(await prisma.accountDeletion.findUnique({ where: { accountHash: fresh } })).toBeTruthy();
    purge.onModuleDestroy();

    const line = logs.lines.join('\n');
    expect(line).not.toContain(expired);
    expect(line).not.toContain(fresh);
  });
});
