import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import type { z } from 'zod';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { PrivacySettingsService, UpdatePrivacy } from './privacy-settings.service.js';
@Controller('rooms/:roomId/privacy')
export class PrivacySettingsController {
  constructor(@Inject(PrivacySettingsService) private readonly service: PrivacySettingsService) {}
  @Get()
  get(@CurrentUser() auth: AuthUser, @Param('roomId') id: string) {
    return this.service.get(auth.userId, id);
  }
  @Post()
  @HttpCode(200)
  change(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') id: string,
    @Body(new ZodValidationPipe(UpdatePrivacy)) input: z.infer<typeof UpdatePrivacy>,
  ) {
    return this.service.change(auth.userId, id, input, auth);
  }
}
