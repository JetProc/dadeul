import { Module } from '@nestjs/common';
import { CLOCK, systemClock } from '../common/clock.js';
import { AuditController } from './audit.controller.js';
import { AuditService } from './audit.service.js';
import { ConnectionEventsService } from './connection-events.service.js';

/** The owner's agent audit log (spec 018). */
@Module({
  controllers: [AuditController],
  providers: [AuditService, ConnectionEventsService, { provide: CLOCK, useValue: systemClock }],
  exports: [AuditService, ConnectionEventsService],
})
export class AuditModule {}
