import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { CLOCK, type Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Deletion-ledger entries are kept for at most this many days. */
export const ACCOUNT_DELETION_RETENTION_DAYS = 30;
export const ACCOUNT_DELETION_PURGE_INTERVAL_MS = 60 * 60 * 1000;
/** Restorable backups are at most 7 days old; one more day covers the restore itself (spec 053). */
export const PHOTO_DELETION_RETENTION_DAYS = 8;
const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_MS = ACCOUNT_DELETION_RETENTION_DAYS * DAY_MS;

@Injectable()
export class AccountDeletionPurge implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('AccountDeletionPurge');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Purge once at start-up, then hourly, matching the 30-day audit cleanup. */
  onModuleInit(): void {
    clearInterval(this.timer);
    const purge = () => {
      this.purgeExpired().catch(() => undefined);
      this.purgeExpiredPhotos().catch(() => undefined);
    };
    purge();
    this.timer = setInterval(purge, ACCOUNT_DELETION_PURGE_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /**
   * Delete ledger entries exactly 30 days old or older. Entries younger than 30 days keep their
   * original deleted_at and active users are untouched. Returns how many were removed.
   */
  async purgeExpired(): Promise<number> {
    const cutoff = new Date(this.clock.now().getTime() - RETENTION_MS);
    try {
      const { count } = await this.prisma.accountDeletion.deleteMany({
        where: { deletedAt: { lte: cutoff } },
      });
      if (count > 0) {
        this.logger.log(JSON.stringify({ event: 'account_deletion.purged', count }));
      }
      return count;
    } catch (error) {
      this.logger.error(
        JSON.stringify({ event: 'account_deletion.purge_failed', error: 'purge_error' }),
      );
      throw error;
    }
  }

  /** Delete photo-deletion entries 8 days old or older. Returns how many were removed. */
  async purgeExpiredPhotos(): Promise<number> {
    const cutoff = new Date(this.clock.now().getTime() - PHOTO_DELETION_RETENTION_DAYS * DAY_MS);
    try {
      const { count } = await this.prisma.profilePhotoDeletion.deleteMany({
        where: { deletedAt: { lte: cutoff } },
      });
      if (count > 0) this.logger.log(JSON.stringify({ event: 'photo_deletion.purged', count }));
      return count;
    } catch (error) {
      this.logger.error(
        JSON.stringify({ event: 'photo_deletion.purge_failed', error: 'purge_error' }),
      );
      throw error;
    }
  }
}
