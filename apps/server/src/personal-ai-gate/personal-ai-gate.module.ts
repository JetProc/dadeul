import { Global, Module } from '@nestjs/common';
import { RealtimeModule } from '../chat/realtime.module.js';
import { CLOCK, systemClock } from '../common/clock.js';
import { PersonalAiGateGuard } from './personal-ai-gate.guard.js';
import { PersonalAiGateService } from './personal-ai-gate.service.js';

/** The single source of truth for the personal AI connection gate (spec 046). */
@Global()
@Module({
  imports: [RealtimeModule],
  providers: [
    PersonalAiGateService,
    PersonalAiGateGuard,
    { provide: CLOCK, useValue: systemClock },
  ],
  exports: [PersonalAiGateService, PersonalAiGateGuard],
})
export class PersonalAiGateModule {}
