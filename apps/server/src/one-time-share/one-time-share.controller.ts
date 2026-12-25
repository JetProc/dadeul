import { ONE_TIME_TEXT_MAX_LENGTH } from '@dadeul/privacy-guard';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  UseFilters,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ChatHttpErrorFilter } from '../chat/chat-error-log.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { OneTimeShareService } from './one-time-share.service.js';

const EditInput = z.object({ text: z.string().trim().min(1).max(ONE_TIME_TEXT_MAX_LENGTH) });
type EditInput = z.infer<typeof EditInput>;

/** What the owner was looking at when they confirmed. Not trimmed: it must match exactly. */
const SendInput = z.object({
  text: z.string().min(1).max(ONE_TIME_TEXT_MAX_LENGTH),
  membership_version: z.number().int().nonnegative(),
});
type SendInput = z.infer<typeof SendInput>;

/**
 * The owner's one-time confirmations (spec 055). Reachable only with a person's session; every
 * route acts on the signed-in person's own rows.
 */
@Controller('rooms/:roomId/one-time-shares')
@UseFilters(ChatHttpErrorFilter)
export class OneTimeShareController {
  constructor(@Inject(OneTimeShareService) private readonly shares: OneTimeShareService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string) {
    return { shares: await this.shares.list(auth.userId, roomId) };
  }

  @Put(':id')
  @Header('Cache-Control', 'no-store')
  edit(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') roomId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(EditInput)) body: EditInput,
  ) {
    return this.shares.edit(auth, roomId, id, body.text);
  }

  @Post(':id/send')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  send(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') roomId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(SendInput)) body: SendInput,
  ) {
    return this.shares.send(auth, roomId, id, body.text, body.membership_version);
  }

  @Delete(':id')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async decline(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') roomId: string,
    @Param('id') id: string,
  ): Promise<void> {
    await this.shares.decline(auth.userId, roomId, id);
  }
}
