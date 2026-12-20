import {
  CreateRoomInput,
  JoinRoomInput,
  type MessageHistoryPage,
  MessageHistoryQuery,
  type RoomDetail,
  type RoomSummary,
} from '@dadeul/room-protocol';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseFilters,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { authCookie, readCookie } from '../auth/cookies.js';
import { assertSessionWrite } from '../auth/csrf.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { INVITE_INTENT_COOKIE, InviteIntentUnavailable } from '../invite/invite-intent.service.js';
import { ChatHttpErrorFilter } from './chat-error-log.js';
import { MentionAllService } from './mention-all.service.js';
import { MessagesService } from './messages.service.js';
import { RoomsService } from './rooms.service.js';

@Controller('rooms')
@UseFilters(ChatHttpErrorFilter)
export class RoomsController {
  constructor(
    @Inject(RoomsService) private readonly rooms: RoomsService,
    @Inject(MessagesService) private readonly messages: MessagesService,
    @Inject(MentionAllService) private readonly mentionAll: MentionAllService,
  ) {}

  @Get()
  list(@CurrentUser() auth: AuthUser): Promise<RoomSummary[]> {
    return this.rooms.listForUser(auth.userId);
  }

  @Post()
  create(
    @CurrentUser() auth: AuthUser,
    @Body(new ZodValidationPipe(CreateRoomInput)) body: CreateRoomInput,
  ): Promise<RoomDetail> {
    return this.rooms.create(auth.userId, body.name);
  }

  /** Join with an invite code from a member. */
  @Post('join')
  @HttpCode(200)
  async join(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodValidationPipe(JoinRoomInput)) body: JoinRoomInput,
  ): Promise<RoomDetail> {
    const intentToken = readCookie(req.headers.cookie, INVITE_INTENT_COOKIE);
    try {
      const detail = await this.rooms.join(auth.userId, body.invite_code, {
        ...(intentToken ? { intentToken } : {}),
      });
      if (intentToken) res.setHeader('Set-Cookie', authCookie(INVITE_INTENT_COOKIE, '', 0));
      return detail;
    } catch (error) {
      if (intentToken && error instanceof InviteIntentUnavailable && error.stale)
        res.setHeader('Set-Cookie', authCookie(INVITE_INTENT_COOKIE, '', 0));
      throw error;
    }
  }

  @Get(':roomId')
  detail(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string): Promise<RoomDetail> {
    return this.rooms.detail(auth.userId, roomId);
  }

  @Get(':roomId/ai-access')
  getAiAccess(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string) {
    return this.rooms.getAiAccess(auth.userId, roomId);
  }

  @Put(':roomId/ai-access')
  setAiAccess(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') roomId: string,
    @Req() req: Request,
    @Body(new ZodValidationPipe(z.strictObject({ allowed: z.boolean() }))) body: {
      allowed: boolean;
    },
  ) {
    assertSessionWrite(req, auth);
    return this.rooms.setAiAccess(auth.userId, roomId, body.allowed, auth);
  }

  @Post(':roomId/leave')
  @HttpCode(204)
  async leave(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') roomId: string,
    @Body(
      new ZodValidationPipe(
        z.strictObject({ successorId: z.string().min(1).optional() }).optional(),
      ),
    )
    input?: { successorId?: string },
  ): Promise<void> {
    await this.rooms.leave(auth.userId, roomId, input?.successorId);
  }

  /** The signed-in owner's currently allowed @모두 handoffs in this room (spec 036). */
  @Get(':roomId/mention-all/handoffs')
  async mentionAllHandoffs(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string) {
    await this.rooms.assertMember(auth.userId, roomId);
    return { handoffs: await this.mentionAll.listHandoffs(auth.userId, roomId) };
  }

  /** History over HTTP, same as the `message.history` socket event. */
  @Get(':roomId/messages')
  async history(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') roomId: string,
    @Query(new ZodValidationPipe(MessageHistoryQuery)) query: MessageHistoryQuery,
  ): Promise<MessageHistoryPage> {
    await this.rooms.assertMember(auth.userId, roomId);
    await this.mentionAll.sweepDue();
    return this.messages.history(roomId, query.limit, query.before);
  }
}
