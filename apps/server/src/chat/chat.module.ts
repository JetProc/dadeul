import { Module } from '@nestjs/common';
import { ChatGateway } from './chat.gateway.js';
import { MessagesService } from './messages.service.js';
import { RealtimeService } from './realtime.service.js';
import { RoomsController } from './rooms.controller.js';
import { RoomsService } from './rooms.service.js';

/** Rooms (REST), messages and the real-time chat gateway. */
@Module({
  controllers: [RoomsController],
  providers: [ChatGateway, RealtimeService, RoomsService, MessagesService],
  exports: [MessagesService, RoomsService],
})
export class ChatModule {}
