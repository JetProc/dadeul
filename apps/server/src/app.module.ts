import { Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ChatModule } from './chat/chat.module.js';
import { HealthModule } from './health/health.module.js';
import { InviteModule } from './invite/invite.module.js';
import { McpModule } from './mcp/mcp.module.js';
import { MemoryModule } from './memory/memory.module.js';
import { OAuthModule } from './oauth/oauth.module.js';
import { PersonalAiGateModule } from './personal-ai-gate/personal-ai-gate.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    HealthModule,
    ChatModule,
    AuditModule,
    OAuthModule,
    PersonalAiGateModule,
    McpModule,
    MemoryModule,
    InviteModule,
  ],
})
export class AppModule {}
