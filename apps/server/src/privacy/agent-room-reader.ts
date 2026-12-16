import { filterForScope, resolveScope } from '@dadeul/privacy-guard';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { MessagesService } from '../chat/messages.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom, memberPrivacy } from './privacy-settings.service.js';
@Injectable()
export class AgentRoomReader {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(MessagesService) private readonly history: MessagesService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}
  async read(
    grant: { ownerId: string; agentId: string; roomId: string },
    roomId: string,
    page: { limit: number; before?: string },
  ) {
    const { ownerId, agentId } = grant;
    if (grant.roomId !== roomId) {
      await this.audit.record({
        roomId: grant.roomId,
        ownerId,
        kind: 'denied',
        answerer: 'agent',
        action: 'read',
      });
      throw new ForbiddenException();
    }
    return this.db.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      const { settings, policy } = await memberPrivacy(tx, roomId, ownerId);
      const raw = await this.history.history(roomId, page.limit, page.before, tx);
      const messages = filterForScope(raw.messages, resolveScope(settings, policy), {
        userId: ownerId,
        agentId,
      });
      await this.audit.record(
        { roomId, ownerId, kind: 'read', answerer: 'agent', messageIds: messages.map((m) => m.id) },
        tx,
      );
      return { messages, has_more: raw.has_more };
    });
  }
}
