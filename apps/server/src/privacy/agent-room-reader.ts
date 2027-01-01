import {
  filterForScope,
  isClosedQuestion,
  resolveScope,
  type VisibilityScope,
} from '@dadeul/privacy-guard';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { MessagesService, type ReadWindow } from '../chat/messages.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom, memberPrivacy } from './privacy-settings.service.js';
import { questionStart } from './question-start.js';

/** `grantId` is the connection that asked: another connection's access to the room is not enough. */
type Grant = { ownerId: string; agentId: string; roomId: string; grantId: string };

/** One read window, before the output check. Nothing here was delivered yet. */
export interface RoomReading {
  window: ReadWindow;
  /** Display names of the members at the time of the read. */
  memberNames: string[];
  scope: VisibilityScope;
}

@Injectable()
export class AgentRoomReader {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(MessagesService) private readonly history: MessagesService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
  ) {}
  /** The messages the owner's scope lets their agent see. `deliver` must follow before handing them out. */
  async read(
    grant: Grant,
    roomId: string,
    page: { limit: number; before?: string; after?: string; since?: Date },
  ): Promise<RoomReading | null> {
    const { ownerId, agentId, grantId } = grant;
    if (grant.roomId !== roomId) throw new ForbiddenException();
    return this.db.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      // Spec 046: the explicit AgentRoomBinding, not the legacy grant room field, is the
      // authority for an AI/agent read.
      if (!(await this.gate.canAccessAgentRoom(tx, ownerId, roomId, undefined, { grantId })))
        throw new ForbiddenException();
      const { settings, policy } = await memberPrivacy(tx, roomId, ownerId);
      const raw = await this.history.readWindow(roomId, page.limit, page, tx);
      if (!raw) return null;
      const scope = resolveScope(settings, policy);
      const owner = { userId: ownerId, agentId };
      const from = await questionStart(tx, roomId, ownerId);
      const messages = filterForScope(raw.messages.map(ruleEntry), scope, owner)
        .filter((entry) => !isClosedQuestion(entry, owner, from))
        .map((entry) => entry.message);
      return { window: { ...raw, messages }, memberNames: await memberNames(tx, roomId), scope };
    });
  }

  /**
   * Record the read once the output check passed (spec 018 US1.1, spec 039 FR-020). The room was not
   * locked during the check, so the requesting connection's access (spec 046 FR-011), the scope and,
   * when the check relied on them, the member names must still hold, and no question may have closed:
   * turning access off and on again looks the same to the access check (spec 063 FR-003). False when
   * the scope, names or questions changed: nothing was recorded and nothing may be delivered.
   */
  async deliver(grant: Grant, reading: RoomReading, usedMemberNames: boolean): Promise<boolean> {
    const { ownerId, agentId, roomId, grantId } = grant;
    return this.db.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      if (!(await this.gate.canAccessAgentRoom(tx, ownerId, roomId, undefined, { grantId })))
        throw new ForbiddenException();
      const { settings, policy } = await memberPrivacy(tx, roomId, ownerId);
      if (resolveScope(settings, policy) !== reading.scope) return false;
      const owner = { userId: ownerId, agentId };
      const from = await questionStart(tx, roomId, ownerId);
      const entries = reading.window.messages.map(ruleEntry);
      if (entries.some((entry) => isClosedQuestion(entry, owner, from))) return false;
      if (usedMemberNames) {
        const current = new Set(await memberNames(tx, roomId));
        if (reading.memberNames.some((name) => !current.has(name))) return false;
      }
      const messageIds = reading.window.messages.map((m) => m.id);
      await this.audit.record({ roomId, ownerId, kind: 'read', answerer: 'agent', messageIds }, tx);
      return true;
    });
  }
}

/** Wire messages use `mention_all` and text times; the privacy-guard rules read these fields. */
function ruleEntry(message: ReadWindow['messages'][number]) {
  return {
    message,
    kind: message.kind,
    mentions: message.mentions,
    mentionAll: message.mention_all === true,
    authorKind: message.author_kind,
    createdAt: new Date(message.created_at),
  };
}

async function memberNames(tx: Prisma.TransactionClient, roomId: string): Promise<string[]> {
  const rows = await tx.roomMember.findMany({
    where: { roomId },
    select: { user: { select: { displayName: true } } },
  });
  return rows.flatMap(({ user }) => (user.displayName ? [user.displayName] : []));
}
