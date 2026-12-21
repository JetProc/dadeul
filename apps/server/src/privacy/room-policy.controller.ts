import { Body, Controller, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { PrivacySettingsService } from './privacy-settings.service.js';

const Policy = z.strictObject({ fullRoomForbidden: z.boolean() });
@Controller('rooms/:roomId/policy')
export class RoomPolicyController {
  constructor(@Inject(PrivacySettingsService) private readonly service: PrivacySettingsService) {}
  @Post()
  @HttpCode(200)
  change(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') id: string,
    @Body(new ZodValidationPipe(Policy)) input: z.infer<typeof Policy>,
  ) {
    return this.service.setPolicy(auth.userId, id, input.fullRoomForbidden, auth);
  }
}
