import { Inject, Logger, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { ChatModule } from '../chat/chat.module.js';
import { CLOCK, systemClock } from '../common/clock.js';
import { AnomalyService } from './anomaly.js';
import { LinkController } from './link.controller.js';
import { ConnectionLinkService } from './link.service.js';
import { ReadonlyService } from './readonly.service.js';
import { ReplyIntentService } from './reply-intent.service.js';

const PURGE_INTERVAL_MS = 60 * 60 * 1000;

/** Link prompt connection (spec 035). */
@Module({
  imports: [AuditModule, ChatModule],
  controllers: [LinkController],
  providers: [
    ConnectionLinkService,
    ReadonlyService,
    AnomalyService,
    ReplyIntentService,
    { provide: CLOCK, useValue: systemClock },
  ],
  exports: [ConnectionLinkService, ReadonlyService, AnomalyService],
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
