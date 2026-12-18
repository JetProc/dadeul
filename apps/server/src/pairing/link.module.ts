import { Inject, Logger, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CLOCK, systemClock } from '../common/clock.js';
import { LinkController } from './link.controller.js';
import { ConnectionLinkService } from './link.service.js';

const PURGE_INTERVAL_MS = 60 * 60 * 1000;

/** One-time link connection (spec 035). Own module so OAuth and pairing can both end pending links. */
@Module({
  imports: [AuditModule],
  controllers: [LinkController],
  providers: [ConnectionLinkService, { provide: CLOCK, useValue: systemClock }],
  exports: [ConnectionLinkService],
})
export class LinkModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('ConnectionLinks');
  private timer: NodeJS.Timeout | undefined;

  constructor(@Inject(ConnectionLinkService) private readonly links: ConnectionLinkService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.purge(), PURGE_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async purge(): Promise<void> {
    try {
      await this.links.purgeExpired();
    } catch (error) {
      this.logger.warn(`purge failed: ${(error as Error).name}`);
    }
  }
}
