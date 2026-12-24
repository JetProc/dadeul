import {
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Query,
  UseFilters,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ChatHttpErrorFilter } from '../chat/chat-error-log.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AuditService } from './audit.service.js';
import { ConnectionEventsService } from './connection-events.service.js';

const AnswerBasisQuery = z.strictObject({
  message_ids: z
    .string()
    .transform((ids) => ids.split(','))
    .pipe(z.array(z.string().min(1).max(64)).min(1).max(100)),
});

/**
 * Owner-only audit view and deletion (spec 018 FR-003). Every query is scoped to the signed-in
 * person, so another member's entries are invisible and an unknown id and someone else's id get
 * the same 404. Agents cannot read the audit log (A-06): this controller is reachable only with a
 * person's session, and no MCP tool exposes it.
 */
@Controller('audit')
@UseFilters(ChatHttpErrorFilter)
export class AuditController {
  constructor(
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConnectionEventsService) private readonly events: ConnectionEventsService,
  ) {}

  /** Connection-level entries: issue, exchange, refresh, replace, disconnect (spec 023 FR-018). */
  @Get('connection-entries')
  connectionEntries(@CurrentUser() auth: AuthUser) {
    return this.events.listForOwner(auth.userId);
  }

  @Delete('connection-entries/:entryId')
  @HttpCode(204)
  async deleteConnectionOne(
    @CurrentUser() auth: AuthUser,
    @Param('entryId') entryId: string,
  ): Promise<void> {
    if (!(await this.events.deleteOne(auth.userId, entryId))) throw new NotFoundException();
  }

  @Delete('connection-entries')
  @HttpCode(204)
  async deleteConnectionAll(@CurrentUser() auth: AuthUser): Promise<void> {
    await this.events.deleteAll(auth.userId);
  }

  @Get('rooms/:roomId/entries')
  list(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string) {
    return this.audit.listForOwner(auth.userId, roomId);
  }

  @Get('rooms/:roomId/answer-basis')
  @Header('Cache-Control', 'no-store')
  answerBasis(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') roomId: string,
    @Query(new ZodValidationPipe(AnswerBasisQuery)) query: z.infer<typeof AnswerBasisQuery>,
  ) {
    return this.audit.answerBasis(auth.userId, roomId, query.message_ids);
  }

  @Delete('rooms/:roomId/entries')
  @HttpCode(204)
  async deleteRoom(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string): Promise<void> {
    await this.audit.deleteRoom(auth.userId, roomId);
  }

  @Delete('entries/:entryId')
  @HttpCode(204)
  async deleteOne(@CurrentUser() auth: AuthUser, @Param('entryId') entryId: string): Promise<void> {
    if (!(await this.audit.deleteOne(auth.userId, entryId)))
      throw new NotFoundException('Audit entry not found');
  }
}
