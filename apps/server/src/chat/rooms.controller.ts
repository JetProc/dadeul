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
  Query,
  UseFilters,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ChatHttpErrorFilter } from './chat-error-log.js';
import { MessagesService } from './messages.service.js';
import { RoomsService } from './rooms.service.js';

@Controller('rooms')
@UseFilters(ChatHttpErrorFilter)
export class RoomsController {
  constructor(
    @Inject(RoomsService) private readonly rooms: RoomsService,
    @Inject(MessagesService) private readonly messages: MessagesService,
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
  join(
    @CurrentUser() auth: AuthUser,
    @Body(new ZodValidationPipe(JoinRoomInput)) body: JoinRoomInput,
  ): Promise<RoomDetail> {
    return this.rooms.join(auth.userId, body.invite_code);
  }

  @Get(':roomId')
  detail(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string): Promise<RoomDetail> {
    return this.rooms.detail(auth.userId, roomId);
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

  /** History over HTTP, same as the `message.history` socket event. */
  @Get(':roomId/messages')
  async history(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') roomId: string,
    @Query(new ZodValidationPipe(MessageHistoryQuery)) query: MessageHistoryQuery,
  ): Promise<MessageHistoryPage> {
    await this.rooms.assertMember(auth.userId, roomId);
    return this.messages.history(roomId, query.limit, query.before);
  }
}
