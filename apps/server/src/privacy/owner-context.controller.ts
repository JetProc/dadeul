import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ConfirmContextItem, OwnerContextService } from './owner-context.service.js';

/**
 * The owner's own screen for `context.read` (spec 041 FR-021, FR-022). Reachable only with a
 * person's session. `ownerContextPaths` hides both routes while the feature is off.
 */
@Controller('rooms/:roomId/privacy/ai-context')
export class OwnerContextController {
  constructor(@Inject(OwnerContextService) private readonly service: OwnerContextService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  read(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string) {
    return this.service.preview(auth.userId, roomId);
  }

  @Post('confirm')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  confirm(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') roomId: string,
    @Body(new ZodValidationPipe(ConfirmContextItem)) input: ConfirmContextItem,
  ) {
    return this.service.confirm(auth.userId, roomId, input, auth);
  }
}
