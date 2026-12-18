import { Inject, Logger, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CLOCK, systemClock } from '../common/clock.js';
import { LinkModule } from '../pairing/link.module.js';
import { CIMD_FETCHER_OPTIONS, CimdFetcher, type CimdFetcherOptions } from './cimd-fetcher.js';
import { ClientsService } from './clients.service.js';
import { ConnectionsController } from './connections.controller.js';
import { OAuthController } from './oauth.controller.js';
import { TokensService } from './tokens.service.js';

const PURGE_INTERVAL_MS = 60 * 60 * 1000;

/** Authorization server for agent connections (spec 013). */
@Module({
  imports: [AuditModule, LinkModule],
  controllers: [OAuthController, ConnectionsController],
  providers: [
    { provide: CLOCK, useValue: systemClock },
    { provide: CIMD_FETCHER_OPTIONS, useValue: {} },
    {
      provide: CimdFetcher,
      inject: [CIMD_FETCHER_OPTIONS],
      useFactory: (options: CimdFetcherOptions) => new CimdFetcher(options),
    },
    ClientsService,
    TokensService,
  ],
  exports: [TokensService, CimdFetcher, CLOCK],
})
export class OAuthModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('OAuth');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(TokensService) private readonly tokens: TokensService,
    @Inject(ClientsService) private readonly clients: ClientsService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.purge(), PURGE_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** Delete expired codes and tokens, and clients nobody is connected to. */
  async purge(): Promise<void> {
    try {
      await this.tokens.purgeExpired();
      await this.clients.purgeUnused();
    } catch (error) {
      this.logger.warn(`purge failed: ${(error as Error).name}`);
    }
  }
}
