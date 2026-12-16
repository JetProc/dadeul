import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { CLOCK, type Clock } from '../common/clock.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class HoldExpiry implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('HoldExpiry');
  private timer?: NodeJS.Timeout;
  private deadline = Infinity;
  private stopped = false;
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}
  onModuleInit() {
    this.stopped = false;
    return this.run();
  }
  onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.deadline = Infinity;
  }
  // A newly committed hold may precede the next deadline recovered from the database.
  schedule(at: Date) {
    if (this.stopped || at.getTime() >= this.deadline) return;
    clearTimeout(this.timer);
    this.deadline = at.getTime();
    this.timer = setTimeout(
      () => {
        this.deadline = Infinity;
        void this.run();
      },
      Math.max(0, this.deadline - this.clock.now().getTime()),
    );
    this.timer.unref();
  }
  private async run() {
    try {
      await this.expireDue();
      const first = await this.prisma.heldMessage.findFirst({
        where: { status: 'pending' },
        orderBy: { expiresAt: 'asc' },
        select: { expiresAt: true },
      });
      if (first) this.schedule(first.expiresAt);
    } catch {
      this.logger.error(JSON.stringify({ event: 'held.expire_failed' }));
      this.schedule(new Date(this.clock.now().getTime() + 1000));
    }
  }
  /** Expire and clear every pending hold past its deadline (D-14). Returns how many. */
  async expireDue(): Promise<number> {
    const now = this.clock.now();
    const { count } = await this.prisma.heldMessage.updateMany({
      where: { status: 'pending', expiresAt: { lte: now } },
      data: { status: 'expired', text: null, findings: Prisma.DbNull, resolvedAt: now },
    });
    if (count > 0) this.logger.log(JSON.stringify({ event: 'held.expired', count }));
    return count;
  }
}
