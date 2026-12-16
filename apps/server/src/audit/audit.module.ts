import { Module } from '@nestjs/common';
import { CLOCK, systemClock } from '../common/clock.js';
import { AuditController } from './audit.controller.js';
import { AuditService } from './audit.service.js';

/** The owner's agent audit log (spec 018). */
@Module({
  controllers: [AuditController],
  providers: [AuditService, { provide: CLOCK, useValue: systemClock }],
  exports: [AuditService],
})
export class AuditModule {}
