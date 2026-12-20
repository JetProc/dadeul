import { ConfirmInput, CreateRequestInput, VoteInput } from '@dadeul/room-protocol';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { SchedulingService } from './scheduling.service.js';

/** Scheduling requests, votes, confirmation, approvals and ICS for members (spec 017). */
@Controller()
export class SchedulingController {
  constructor(@Inject(SchedulingService) private readonly scheduling: SchedulingService) {}

  @Post('rooms/:roomId/requests')
  create(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') roomId: string,
    @Body(new ZodValidationPipe(CreateRequestInput)) body: CreateRequestInput,
  ) {
    return this.scheduling.create(auth.userId, roomId, body, auth);
  }

  @Get('rooms/:roomId/requests')
  list(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string) {
    return this.scheduling.list(auth.userId, roomId);
  }

  @Get('requests/:id')
  view(@CurrentUser() auth: AuthUser, @Param('id') id: string) {
    return this.scheduling.view(auth.userId, id);
  }

  @Post('requests/:id/votes')
  @HttpCode(200)
  vote(
    @CurrentUser() auth: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(VoteInput)) body: { candidate_id: string },
  ) {
    return this.scheduling.vote(auth.userId, id, body.candidate_id, auth);
  }

  /** Remove the caller's own vote, theirs or their AI's (spec 024 FR-006). */
  @Delete('requests/:id/votes')
  @HttpCode(200)
  clearVote(@CurrentUser() auth: AuthUser, @Param('id') id: string) {
    return this.scheduling.clearVote(auth.userId, id, auth);
  }

  /** The caller's own notices of votes their AI cast (spec 024 FR-008). */
  @Get('vote-notices')
  voteNotices(@CurrentUser() auth: AuthUser) {
    return this.scheduling.voteNotices(auth.userId);
  }

  @Post('requests/:id/confirm')
  @HttpCode(200)
  confirm(
    @CurrentUser() auth: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ConfirmInput)) body: { candidate_id: string },
  ) {
    return this.scheduling.confirm(auth.userId, id, body.candidate_id, auth);
  }

  @Post('requests/:id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() auth: AuthUser, @Param('id') id: string) {
    return this.scheduling.cancel(auth.userId, id, auth);
  }

  @Get('requests/:id/ics')
  async ics(@CurrentUser() auth: AuthUser, @Param('id') id: string, @Res() res: Response) {
    const body = await this.scheduling.ics(auth.userId, id);
    res
      .status(200)
      .type('text/calendar; charset=utf-8')
      .set('Content-Disposition', 'attachment; filename="dadeul.ics"')
      .set('Cache-Control', 'no-store')
      .send(body);
  }

  /** Ask again after the caller's own calendar approval expired (017 S-08). */
  @Post('requests/:id/approval')
  @HttpCode(201)
  rerequestApproval(@CurrentUser() auth: AuthUser, @Param('id') id: string) {
    return this.scheduling.rerequestApproval(auth.userId, id, auth);
  }

  @Get('approvals')
  approvals(@CurrentUser() auth: AuthUser) {
    return this.scheduling.approvals(auth.userId);
  }

  @Post('approvals/:id/approve')
  @HttpCode(200)
  approve(@CurrentUser() auth: AuthUser, @Param('id') id: string) {
    return this.scheduling.decide(auth.userId, id, true, auth);
  }

  @Post('approvals/:id/reject')
  @HttpCode(200)
  reject(@CurrentUser() auth: AuthUser, @Param('id') id: string) {
    return this.scheduling.decide(auth.userId, id, false, auth);
  }
}
