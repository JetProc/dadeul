import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Module,
  Param,
  Post,
  UseFilters,
} from '@nestjs/common';
import { z } from 'zod';
import { AuditModule } from '../audit/audit.module.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ChatModule } from '../chat/chat.module.js';
import { ChatHttpErrorFilter } from '../chat/chat-error-log.js';
import { CLOCK, systemClock } from '../common/clock.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { VoteDelegationService } from './vote-delegation.service.js';

const target = z.strictObject({ roomId: z.string().min(1), requestId: z.string().min(1) });
const proposal = target.omit({ roomId: true }).extend({
  candidateId: z.string().min(1),
  expiresAt: z.iso.datetime({ offset: true }),
});
const decision = z.strictObject({ approve: z.boolean() });
const revoke = z.strictObject({ target: target.optional() });

@Controller('vote-delegations')
@UseFilters(ChatHttpErrorFilter)
class VoteDelegationController {
  constructor(@Inject(VoteDelegationService) private readonly voting: VoteDelegationService) {}

  @Post('rooms/:roomId')
  propose(
    @CurrentUser() owner: AuthUser,
    @Param('roomId') roomId: string,
    @Body(new ZodValidationPipe(proposal)) input: z.infer<typeof proposal>,
  ) {
    return this.voting.propose(owner, roomId, { ...input, expiresAt: new Date(input.expiresAt) });
  }

  @Post('rooms/:roomId/:id/decision')
  @HttpCode(204)
  decide(
    @CurrentUser() owner: AuthUser,
    @Param('roomId') roomId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(decision)) input: z.infer<typeof decision>,
  ) {
    return this.voting.decide(owner, roomId, id, input.approve);
  }

  @Post('rooms/:roomId/:id/execute')
  @HttpCode(204)
  execute(
    @CurrentUser() owner: AuthUser,
    @Param('roomId') roomId: string,
    @Param('id') id: string,
  ) {
    return this.voting.execute(owner, roomId, id);
  }

  @Post('revoke')
  @HttpCode(204)
  revoke(
    @CurrentUser() owner: AuthUser,
    @Body(new ZodValidationPipe(revoke)) input: z.infer<typeof revoke>,
  ) {
    return this.voting.revoke(owner, input.target);
  }
}

/** Tested with the real session guard. Activation requires the remaining spec 037 flow. */
@Module({
  imports: [AuditModule, ChatModule],
  controllers: [VoteDelegationController],
  providers: [VoteDelegationService, { provide: CLOCK, useValue: systemClock }],
})
export class VoteDelegationModule {}
