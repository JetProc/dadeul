import { Module } from '@nestjs/common';
import { CLOCK, systemClock } from '../common/clock.js';
import { MemoryController } from './memory.controller.js';
import { MemoryService } from './memory.service.js';

@Module({
  controllers: [MemoryController],
  providers: [MemoryService, { provide: CLOCK, useValue: systemClock }],
})
export class MemoryModule {}
