import { filterForScope, isClosedQuestion, resolveScope } from '@dadeul/privacy-guard';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { MessagesService, type ReadWindow } from '../chat/messages.service.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom, memberPrivacy } from './privacy-settings.service.js';
import { questionStart } from './question-start.js';

@Injectable()
export class AgentRoomReader {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(MessagesService) private readonly history: MessagesService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
  ) {}
  async read(
    grant: { ownerId: string; agentId: string; roomId: string },
    roomId: string,
    page: { limit: number; before?: string; after?: string; since?: Date },
  ): Promise<ReadWindow | null> {
    const { ownerId, agentId } = grant;
    if (grant.roomId !== roomId) throw new ForbiddenException();
    return this.db.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      // Spec 046: the explicit AgentRoomBinding, not the legacy grant room field, is the
      // authority for an AI/agent read.
      if (!(await this.gate.canAccessAgentRoom(tx, ownerId, roomId)))
        throw new ForbiddenException();
      const { settings, policy } = await memberPrivacy(tx, roomId, ownerId);
      const raw = await this.history.readWindow(roomId, page.limit, page, tx);
      if (!raw) return null;
      // Wire messages use `mention_all`; align the field the privacy-guard scope filter reads.
      const scoped = raw.messages.map((message) => ({
        message,
        kind: message.kind,
        mentions: message.mentions,
        mentionAll: message.mention_all === true,
        authorKind: message.author_kind,
        createdAt: new Date(message.created_at),
      }));
      const owner = { userId: ownerId, agentId };
      const from = await questionStart(tx, roomId, ownerId);
      const messages = filterForScope(scoped, resolveScope(settings, policy), owner)
        .filter((entry) => !isClosedQuestion(entry, owner, from))
        .map((entry) => entry.message);
      await this.audit.record(
        { roomId, ownerId, kind: 'read', answerer: 'agent', messageIds: messages.map((m) => m.id) },
        tx,
      );
      return { ...raw, messages };
    });
  }
}
