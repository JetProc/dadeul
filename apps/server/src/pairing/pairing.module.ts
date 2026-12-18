import { Inject, Logger, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { ConnectionEventsService } from '../audit/connection-events.service.js';
import { OAuthModule } from '../oauth/oauth.module.js';
import { LinkModule } from './link.module.js';
import { PairingController } from './pairing.controller.js';
import { PairingService } from './pairing.service.js';

const PURGE_INTERVAL_MS = 60 * 60 * 1000;

/** One-time connection codes for assistants without a connector (spec 023). */
@Module({
  imports: [OAuthModule, AuditModule, LinkModule],
  controllers: [PairingController],
  providers: [PairingService],
  exports: [PairingService],
})
export class PairingModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Pairing');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(PairingService) private readonly pairing: PairingService,
    @Inject(ConnectionEventsService) private readonly events: ConnectionEventsService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.purge(), PURGE_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** Clean up old codes, expired credentials and connections, and audit entries past retention. */
  async purge(): Promise<void> {
    try {
      await this.pairing.purgeExpired();
      await this.events.purgeExpired();
    } catch (error) {
      this.logger.warn(`purge failed: ${(error as Error).name}`);
    }
  }
}
