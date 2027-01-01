import {
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UseFilters,
} from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { assertSessionWrite } from '../auth/csrf.js';
import { AiInboxService } from './ai-inbox.service.js';
import { ChatHttpErrorFilter } from './chat-error-log.js';

/** The owner's questions to hand to their AI (spec 063). Reachable only with a person's session. */
@Controller('ai-inbox')
@UseFilters(ChatHttpErrorFilter)
export class AiInboxController {
  constructor(@Inject(AiInboxService) private readonly inbox: AiInboxService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentUser() auth: AuthUser) {
    return this.inbox.list(auth.userId);
  }

  @Post(':messageId/handoff')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async handoff(
    @CurrentUser() auth: AuthUser,
    @Param('messageId') messageId: string,
    @Req() req: Request,
  ): Promise<void> {
    assertSessionWrite(req, auth);
    await this.inbox.mark(auth.userId, messageId, 'handoff');
  }

  @Post(':messageId/dismiss')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async dismiss(
    @CurrentUser() auth: AuthUser,
    @Param('messageId') messageId: string,
    @Req() req: Request,
  ): Promise<void> {
    assertSessionWrite(req, auth);
    await this.inbox.mark(auth.userId, messageId, 'dismiss');
  }
}
