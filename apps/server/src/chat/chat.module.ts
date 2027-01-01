import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { AiGuardService } from '../ai-guard/ai-guard.service.js';
import { AI_GUARD_PROVIDER } from '../ai-guard/ai-guard.types.js';
import { guardProviderFromEnv } from '../ai-guard/ai-guard-provider.js';
import { AuditModule } from '../audit/audit.module.js';
import { CardsController, DisclosurePreviewController } from '../cards/cards.controller.js';
import { CardsService } from '../cards/cards.service.js';
import { CLOCK, systemClock } from '../common/clock.js';
import { ownerContextPaths } from '../common/owner-context-flag.js';
import { InviteModule } from '../invite/invite.module.js';
import { OneTimeShareController } from '../one-time-share/one-time-share.controller.js';
import { OneTimeShareService } from '../one-time-share/one-time-share.service.js';
import { AgentRoomReader } from '../privacy/agent-room-reader.js';
import { HeldMessagesController } from '../privacy/held-messages.controller.js';
import { HeldMessagesService } from '../privacy/held-messages.service.js';
import { HoldExpiry } from '../privacy/hold-expiry.js';
import { OutputContextBuilder } from '../privacy/output-context.js';
import { OutputGate } from '../privacy/output-gate.js';
import { OwnerContextController } from '../privacy/owner-context.controller.js';
import { OwnerContextService } from '../privacy/owner-context.service.js';
import { PrivacySettingsController } from '../privacy/privacy-settings.controller.js';
import { CardLevelsChanged, PrivacySettingsService } from '../privacy/privacy-settings.service.js';
import { RoomPolicyController } from '../privacy/room-policy.controller.js';
import { PROXY_MODEL, proxyModelFromEnv } from '../proxy/proxy-model.js';
import { ProxyRuntime } from '../proxy/proxy-runtime.js';
import { SchedulingController } from '../scheduling/scheduling.controller.js';
import { SchedulingService } from '../scheduling/scheduling.service.js';
import { AccountDeletionController } from './account-deletion.controller.js';
import { AccountDeletionPurge } from './account-deletion-purge.js';
import { AiInboxController } from './ai-inbox.controller.js';
import { AiInboxService } from './ai-inbox.service.js';
import { ChatGateway } from './chat.gateway.js';
import { MentionAllService } from './mention-all.service.js';
import { MessagesService } from './messages.service.js';
import { RealtimeModule } from './realtime.module.js';
import { RoomsController } from './rooms.controller.js';
import { RoomsService } from './rooms.service.js';

/** Rooms (REST), messages, the output filter on proxy and agent messages, and the chat gateway. */
@Module({
  imports: [AuditModule, RealtimeModule, InviteModule],
  controllers: [
    AccountDeletionController,
    AiInboxController,
    RoomsController,
    HeldMessagesController,
    OneTimeShareController,
    PrivacySettingsController,
    OwnerContextController,
    RoomPolicyController,
    CardsController,
    DisclosurePreviewController,
    SchedulingController,
  ],
  providers: [
    AccountDeletionPurge,
    AiInboxService,
    PrivacySettingsService,
    AgentRoomReader,
    OwnerContextService,
    ChatGateway,
    RoomsService,
    MessagesService,
    MentionAllService,
    OutputContextBuilder,
    OutputGate,
    HeldMessagesService,
    HoldExpiry,
    OneTimeShareService,
    CardsService,
    ProxyRuntime,
    AiGuardService,
    { provide: AI_GUARD_PROVIDER, useFactory: () => guardProviderFromEnv() },
    { provide: PROXY_MODEL, useFactory: () => proxyModelFromEnv() },
    SchedulingService,
    { provide: CardLevelsChanged, useExisting: CardsService },
    { provide: CLOCK, useValue: systemClock },
  ],
  exports: [
    AgentRoomReader,
    OwnerContextService,
    MessagesService,
    RoomsService,
    CardsService,
    SchedulingService,
    AiGuardService,
  ],
})
export class ChatModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(ownerContextPaths).forRoutes(OwnerContextController);
  }
}
