import { Logger } from '@nestjs/common';
import type { Clock } from '../common/clock.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ACCOUNT_DELETION_PURGE_INTERVAL_MS,
  ACCOUNT_DELETION_RETENTION_DAYS,
  AccountDeletionPurge,
} from './account-deletion-purge.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function capture(level: 'log' | 'error') {
  const lines: string[] = [];
  const spy = vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
    lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  });
  return { lines, spy };
}

describe('AccountDeletionPurge', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('deletes entries at or older than exactly 30 days and keeps younger entries', async () => {
    const now = new Date('2026-12-20T12:00:00.000Z');
    const clock: Clock = { now: () => now };
    const deleteMany = vi.fn().mockResolvedValue({ count: 2 });
    const prisma = { accountDeletion: { deleteMany } } as unknown as PrismaService;
    const logs = capture('log');
    const service = new AccountDeletionPurge(prisma, clock);

    await expect(service.purgeExpired()).resolves.toBe(2);
    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        deletedAt: {
          lte: new Date(now.getTime() - ACCOUNT_DELETION_RETENTION_DAYS * DAY_MS),
        },
      },
    });
    expect(JSON.parse(logs.lines.join('\n'))).toEqual({
      event: 'account_deletion.purged',
      count: 2,
    });
  });

  it('runs once at start-up, repeats hourly, and clears its timer on destroy', async () => {
    const now = new Date('2026-12-20T12:00:00.000Z');
    const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
    const deletePhotos = vi.fn().mockResolvedValue({ count: 0 });
    const prisma = {
      accountDeletion: { deleteMany },
      profilePhotoDeletion: { deleteMany: deletePhotos },
    } as unknown as PrismaService;
    const service = new AccountDeletionPurge(prisma, { now: () => now });

    let tick: (() => void) | undefined;
    const unref = vi.fn();
    const timer = { unref } as unknown as NodeJS.Timeout;
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval').mockImplementation(((
      fn: () => void,
    ) => {
      tick = fn;
      return timer;
    }) as typeof setInterval);
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval').mockImplementation(() => {});

    service.onModuleInit();
    await vi.waitFor(() => expect(deleteMany).toHaveBeenCalledTimes(1));
    expect(deletePhotos).toHaveBeenCalledTimes(1);
    expect(setIntervalSpy).toHaveBeenCalledWith(
      expect.any(Function),
      ACCOUNT_DELETION_PURGE_INTERVAL_MS,
    );
    expect(unref).toHaveBeenCalled();
    expect(clearIntervalSpy).toHaveBeenCalledWith(undefined);

    tick?.();
    await vi.waitFor(() => expect(deleteMany).toHaveBeenCalledTimes(2));
    expect(deletePhotos).toHaveBeenCalledTimes(2);

    service.onModuleDestroy();
    expect(clearIntervalSpy).toHaveBeenCalledWith(timer);
  });

  it('logs a fixed failure line even when error.name and message contain a hash or personal data', async () => {
    const secretHash = 'a'.repeat(64);
    const secretEmail = 'synthetic.person@example.test';
    const error = Object.assign(new Error(`failed for ${secretHash} ${secretEmail}`), {
      name: secretHash,
      code: 'P2002',
    });
    const prisma = {
      accountDeletion: { deleteMany: vi.fn().mockRejectedValue(error) },
    } as unknown as PrismaService;
    const logs = capture('error');
    const service = new AccountDeletionPurge(prisma, { now: () => new Date() });

    await expect(service.purgeExpired()).rejects.toBe(error);
    const line = logs.lines.join('\n');
    expect(JSON.parse(line)).toEqual({
      event: 'account_deletion.purge_failed',
      error: 'purge_error',
    });
    expect(line).not.toContain(secretHash);
    expect(line).not.toContain(secretEmail);
  });

  it('logs a fixed line without the hash when purging photo deletions fails', async () => {
    const secretHash = 'c'.repeat(64);
    const error = new Error(`failed for ${secretHash}`);
    const prisma = {
      profilePhotoDeletion: { deleteMany: vi.fn().mockRejectedValue(error) },
    } as unknown as PrismaService;
    const logs = capture('error');
    const service = new AccountDeletionPurge(prisma, { now: () => new Date() });

    await expect(service.purgeExpiredPhotos()).rejects.toBe(error);
    expect(logs.lines.map((line) => JSON.parse(line))).toEqual([
      { event: 'photo_deletion.purge_failed', error: 'purge_error' },
    ]);
  });
});
