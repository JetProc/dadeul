import {
  Global,
  Inject,
  Logger,
  Module,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { CLOCK, systemClock } from '../common/clock.js';
import { InviteController } from './invite.controller.js';
import { InviteIntentService } from './invite-intent.service.js';

const PURGE_INTERVAL_MS = 60 * 60 * 1000;

@Global()
@Module({
  controllers: [InviteController],
  providers: [InviteIntentService, { provide: CLOCK, useValue: systemClock }],
  exports: [InviteIntentService],
})
export class InviteModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('InviteIntents');
  private timer?: NodeJS.Timeout;

  constructor(@Inject(InviteIntentService) private readonly intents: InviteIntentService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.purge(), PURGE_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async purge(): Promise<void> {
    try {
      await this.intents.purgeExpired();
    } catch {
      this.logger.warn(JSON.stringify({ event: 'invite.purge_failed', reason: 'purge_failed' }));
    }
  }
}
