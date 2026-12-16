import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AgentRoomReader } from '../privacy/agent-room-reader.js';
import { PrivacySettingsController } from '../privacy/privacy-settings.controller.js';
import { PrivacySettingsService } from '../privacy/privacy-settings.service.js';
import { RoomPolicyController } from '../privacy/room-policy.controller.js';
import { ChatGateway } from './chat.gateway.js';
import { MessagesService } from './messages.service.js';
import { RealtimeService } from './realtime.service.js';
import { RoomsController } from './rooms.controller.js';
import { RoomsService } from './rooms.service.js';

/** Rooms (REST), messages and the real-time chat gateway. */
@Module({
  imports: [AuditModule],
  controllers: [RoomsController, PrivacySettingsController, RoomPolicyController],
  providers: [
    PrivacySettingsService,
    AgentRoomReader,
    ChatGateway,
    RealtimeService,
    RoomsService,
    MessagesService,
  ],
  exports: [AgentRoomReader, MessagesService, RoomsService],
})
export class ChatModule {}
