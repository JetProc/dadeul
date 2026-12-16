import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CLOCK, systemClock } from '../common/clock.js';
import { AgentRoomReader } from '../privacy/agent-room-reader.js';
import { HeldMessagesController } from '../privacy/held-messages.controller.js';
import { HeldMessagesService } from '../privacy/held-messages.service.js';
import { HoldExpiry } from '../privacy/hold-expiry.js';
import { OutputContextBuilder } from '../privacy/output-context.js';
import { OutputGate } from '../privacy/output-gate.js';
import { PrivacySettingsController } from '../privacy/privacy-settings.controller.js';
import { PrivacySettingsService } from '../privacy/privacy-settings.service.js';
import { RoomPolicyController } from '../privacy/room-policy.controller.js';
import { ChatGateway } from './chat.gateway.js';
import { MessagesService } from './messages.service.js';
import { RealtimeService } from './realtime.service.js';
import { RoomsController } from './rooms.controller.js';
import { RoomsService } from './rooms.service.js';

/** Rooms (REST), messages, the output filter on proxy and agent messages, and the chat gateway. */
@Module({
  imports: [AuditModule],
  controllers: [
    RoomsController,
    HeldMessagesController,
    PrivacySettingsController,
    RoomPolicyController,
  ],
  providers: [
    PrivacySettingsService,
    AgentRoomReader,
    ChatGateway,
    RealtimeService,
    RoomsService,
    MessagesService,
    OutputContextBuilder,
    OutputGate,
    HeldMessagesService,
    HoldExpiry,
    { provide: CLOCK, useValue: systemClock },
  ],
  exports: [AgentRoomReader, MessagesService, RoomsService],
})
export class ChatModule {}
