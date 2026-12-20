import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PersonalAiGateService } from './personal-ai-gate.service.js';

type Db = Prisma.TransactionClient;

/**
 * Thin helpers used inside write transactions. They are deliberately separate: human actions
 * only need the account gate, while AI/agent room access needs an explicit binding.
 */
@Injectable()
export class PersonalAiGateGuard {
  constructor(
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  assertAccountGate(
    tx: Db,
    userId: string,
    options: { auth?: AuthUser; roomId?: string } = {},
  ): Promise<void> {
    return this.gate.assertAccountGate(tx, userId, this.clock.now(), options);
  }

  assertAgentRoomAccess(
    tx: Db,
    userId: string,
    roomId: string,
    options: { grantId?: string; auth?: AuthUser } = {},
  ): Promise<void> {
    return this.gate.assertAgentRoomAccess(tx, userId, roomId, this.clock.now(), options);
  }

  canAccessAgentRoom(
    tx: Db,
    userId: string,
    roomId: string,
    options: { grantId?: string; auth?: AuthUser } = {},
  ): Promise<boolean> {
    return this.gate.canAccessAgentRoom(tx, userId, roomId, this.clock.now(), options);
  }
}
