import { MESSAGE_MAX_LENGTH } from '@dadeul/room-protocol';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, UseFilters } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ChatHttpErrorFilter } from '../chat/chat-error-log.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { HeldMessagesService } from './held-messages.service.js';

const ReviseHeldInput = z.object({ text: z.string().trim().min(1).max(MESSAGE_MAX_LENGTH) });
type ReviseHeldInput = z.infer<typeof ReviseHeldInput>;

/**
 * The owner's review of held proxy and agent messages (spec 011 US2). Reachable only with a
 * person's session; every route acts on the signed-in person's own holds.
 */
@Controller('rooms/:roomId/held')
@UseFilters(ChatHttpErrorFilter)
export class HeldMessagesController {
  constructor(@Inject(HeldMessagesService) private readonly held: HeldMessagesService) {}

  @Get()
  list(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string) {
    return this.held.listPending(auth.userId, roomId);
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string, @Param('id') id: string) {
    return this.held.approve(auth.userId, roomId, id, auth);
  }

  @Post(':id/revise')
  @HttpCode(200)
  revise(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') roomId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ReviseHeldInput)) body: ReviseHeldInput,
  ) {
    return this.held.revise(auth.userId, roomId, id, body.text, auth);
  }

  @Post(':id/reject')
  @HttpCode(204)
  async reject(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') roomId: string,
    @Param('id') id: string,
  ): Promise<void> {
    await this.held.reject(auth.userId, roomId, id);
  }
}
