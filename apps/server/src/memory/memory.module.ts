import { type MiddlewareConsumer, Module, type NestModule, RequestMethod } from '@nestjs/common';
import { CLOCK, systemClock } from '../common/clock.js';
import { ownerContextPaths } from '../common/owner-context-flag.js';
import { MemoryController } from './memory.controller.js';
import { MemoryService } from './memory.service.js';

@Module({
  controllers: [MemoryController],
  providers: [MemoryService, { provide: CLOCK, useValue: systemClock }],
})
export class MemoryModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(ownerContextPaths)
      .forRoutes({ path: 'memory/sharing', method: RequestMethod.GET });
  }
}
