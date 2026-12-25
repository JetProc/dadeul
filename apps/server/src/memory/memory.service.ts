import {
  memoryCategoryOpen,
  memoryShareTarget,
  memoryVisibility,
  parseRoomPrivacySettings,
  SHAREABLE_MEMORY_CATEGORIES,
} from '@dadeul/privacy-guard';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { ownerContextEnabled } from '../common/owner-context-flag.js';
import type { MemoryItem, Prisma } from '../generated/prisma/client.js';
import { providerDisplayName } from '../oauth/providers.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockRoom } from '../privacy/privacy-settings.service.js';
import { knowledgeLevel } from './knowledge-level.js';
import type { MemoryEdit } from './memory.controller.js';
import { mayReadFoodUtterance } from './utterance-candidate.js';

const categoryNames = {
  schedule: '시간과 일정',
  food: '먹는 것',
  favorites: '좋아하는 것',
  dates: '챙길 날',
  errands: '심부름과 집안일',
  places: '장소와 이동',
  contact: '연락과 말투',
  health: '건강과 주의',
};
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

function itemView(item: MemoryItem) {
  // While sharing is off, a memory shared earlier is owner only again (040 US11.7).
  const shared =
    ownerContextEnabled() &&
    memoryShareTarget(item.category) !== null &&
    memoryVisibility(item.visibility, item.visibilityRoomId, () => true) === 'room';
  return {
    id: item.id,
    content: item.content,
    source: item.source,
    version: item.version,
    public_field: item.publicField,
    field_level: item.fieldLevel,
    source_label: item.source === 'conversation' ? '대화에서 알게 됨, 확인함' : '내가 적음',
    visibility: shared ? 'room' : 'owner_only',
    visibility_label: shared ? '이 방 사람들' : '나만',
    visibility_room_id: shared ? item.visibilityRoomId : null,
    owner_edited: item.ownerEdited,
  };
}

@Injectable()
export class MemoryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('MemoryService');
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(
      () => void this.purge().catch(() => this.logger.error('memory.purge_failed')),
      60 * 60_000,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private purge() {
    const now = this.clock.now();
    return this.db.$transaction([
      this.db.memoryCandidate.deleteMany({ where: { expiresAt: { lte: now } } }),
      this.db.memoryCandidateSuppression.deleteMany({ where: { expiresAt: { lte: now } } }),
      this.db.memoryAuditEntry.deleteMany({
        where: { createdAt: { lte: new Date(now.getTime() - THIRTY_DAYS) } },
      }),
    ]);
  }

  private summary(category: string, items: MemoryItem[]) {
    const level = knowledgeLevel(
      items.map(({ id }) => ({ key: id, expiresAt: null })),
      [],
      this.clock.now(),
    );
    return {
      slug: category,
      name: categoryNames[category as keyof typeof categoryNames],
      icon: category,
      ...level,
      lock: 'closed',
      filled: items.length > 0,
      last_activity_at: items[0]?.updatedAt.toISOString() ?? null,
    };
  }

  async home(ownerId: string) {
    const [items, candidates, assistant, owner] = await Promise.all([
      this.db.memoryItem.findMany({ where: { ownerId }, orderBy: { updatedAt: 'desc' } }),
      this.listCandidates(ownerId),
      this.db.agentGrant.findUnique({ where: { userId: ownerId }, select: { provider: true } }),
      this.db.user.findUniqueOrThrow({ where: { id: ownerId }, select: { displayName: true } }),
    ]);
    const categories = Object.keys(categoryNames)
      .map((name) =>
        this.summary(
          name,
          items.filter((item) => item.category === name),
        ),
      )
      // 040 FR-019: only shown while the owner still has saved rows to view or delete.
      .filter((category) => category.slug !== 'health' || category.filled)
      .sort((a, b) => (b.last_activity_at ?? '').localeCompare(a.last_activity_at ?? ''));
    return {
      owner: { display_name: owner.displayName },
      assistant: assistant ? { provider_name: providerDisplayName(assistant.provider) } : null,
      connect_action: { label: '비서 연결하기', href: '/settings/agents/connect' },
      pending_count: candidates.utterances.length,
      categories,
      empty_collapsed_label: '더 알려 줄래요?',
    };
  }

  async category(ownerId: string, category: string) {
    const items = await this.db.memoryItem.findMany({
      where: { ownerId, category },
      orderBy: { updatedAt: 'desc' },
    });
    return {
      category: this.summary(category, items),
      items: items.map(itemView),
      rules: [],
      category_hide_all: items.length > 0,
    };
  }

  create(ownerId: string, category: string, content: string, auth?: AuthUser) {
    return this.db.$transaction(async (tx) => {
      await this.gate.assertAccountGate(tx, ownerId, this.clock.now(), {
        ...(auth ? { auth } : {}),
      });
      const item = await tx.memoryItem.create({
        data: {
          ownerId,
          category,
          content,
          source: 'manual',
          ownerEdited: true,
          publicField: 'none',
          fieldLevel: 'none',
        },
      });
      await this.audit(tx, ownerId, 'memory_item', item.id, 'create');
      return { item: itemView(item) };
    });
  }

  /**
   * Rewrite a memory, share it to one room or hide it again. Hiding only narrows, so it works
   * without a personal AI connection; the rest does not (spec 046).
   */
  edit(ownerId: string, id: string, input: MemoryEdit, auth?: AuthUser) {
    const { content, version, visibility } = input;
    const roomId = visibility?.kind === 'room' ? visibility.room_id : null;
    return this.db.$transaction(async (tx) => {
      // Leaving takes the same lock, so a memory is never shared to a room its owner just left.
      if (roomId) await lockRoom(tx, roomId);
      if (content !== undefined || roomId)
        await this.gate.assertAccountGate(tx, ownerId, this.clock.now(), {
          ...(auth ? { auth } : {}),
        });
      const row = await tx.memoryItem.findFirst({
        where: { id, ownerId },
        select: { category: true },
      });
      if (!row) throw new NotFoundException();
      const target = memoryShareTarget(row.category);
      if (row.category === 'health' || (roomId && !target))
        throw new BadRequestException('category_unavailable');
      if (
        roomId &&
        !(await tx.roomMember.findUnique({
          where: { roomId_userId: { roomId, userId: ownerId } },
          select: { roomId: true },
        }))
      )
        throw new NotFoundException();
      const changed = await tx.memoryItem.updateMany({
        where: { id, ownerId, version },
        data: {
          ...(content !== undefined ? { content, source: 'manual', ownerEdited: true } : {}),
          ...(visibility ? { visibility: visibility.kind, visibilityRoomId: roomId } : {}),
          // The server decides which room level covers the memory, not the caller (FR-020).
          ...(roomId ? target : {}),
          version: { increment: 1 },
        },
      });
      if (!changed.count) throw new ConflictException('stale');
      const item = await tx.memoryItem.findUniqueOrThrow({ where: { id } });
      if (content !== undefined) await this.audit(tx, ownerId, 'memory_item', id, 'update');
      if (visibility)
        await this.audit(
          tx,
          ownerId,
          'memory_item',
          id,
          roomId ? 'share' : 'hide',
          roomId ?? undefined,
        );
      return { item: itemView(item) };
    });
  }

  /** The owner's rooms, with the categories each room's levels let through now (040 US11.2). */
  async sharing(ownerId: string) {
    const memberships = await this.db.roomMember.findMany({
      where: { userId: ownerId },
      orderBy: [{ joinedAt: 'asc' }, { roomId: 'asc' }],
      select: { room: { select: { id: true, name: true } }, privacy: { select: { levels: true } } },
    });
    return {
      rooms: memberships.map(({ room, privacy }) => {
        const { levels } = parseRoomPrivacySettings({ levels: privacy?.levels });
        return {
          room_id: room.id,
          name: room.name,
          allowed: Object.fromEntries(
            SHAREABLE_MEMORY_CATEGORIES.map((category) => [
              category,
              memoryCategoryOpen(category, levels),
            ]),
          ),
        };
      }),
    };
  }

  remove(ownerId: string, id: string) {
    return this.db.$transaction(async (tx) => {
      const existing = await tx.memoryItem.findFirst({
        where: { id, ownerId },
        select: { sourceRef: true },
      });
      if (!existing) throw new NotFoundException();
      const ref = existing.sourceRef as { message_id?: string } | null;
      if (ref?.message_id)
        await tx.memoryCandidate.deleteMany({
          where: { ownerId, sourceMessageId: ref.message_id },
        });
      const deleted = await tx.memoryItem.deleteMany({ where: { id, ownerId } });
      if (!deleted.count) throw new NotFoundException();
      await this.audit(tx, ownerId, 'memory_item', id, 'delete');
    });
  }

  async listAudit(ownerId: string) {
    const since = new Date(this.clock.now().getTime() - THIRTY_DAYS);
    const entries = await this.db.memoryAuditEntry.findMany({
      where: { ownerId, createdAt: { gt: since } },
      orderBy: { createdAt: 'desc' },
    });
    return {
      entries: entries.map((entry) => ({
        id: entry.id,
        room_id: entry.roomId,
        entity_type: entry.entityType,
        entity_id: entry.entityId,
        action: entry.action,
        result: entry.result,
        created_at: entry.createdAt.toISOString(),
      })),
    };
  }

  async removeAudit(ownerId: string, id?: string): Promise<void> {
    await this.db.memoryAuditEntry.deleteMany({ where: { ownerId, id } });
  }

  private audit(
    tx: Prisma.TransactionClient,
    ownerId: string,
    entityType: string,
    entityId: string,
    action: string,
    roomId?: string,
  ) {
    return tx.memoryAuditEntry.create({
      data: { ownerId, entityType, entityId, action, roomId, result: 'applied' },
    });
  }

  private async candidate(
    tx: Prisma.TransactionClient,
    ownerId: string,
    roomId: string,
    id: string,
  ) {
    await lockRoom(tx, roomId);
    const candidate = await tx.memoryCandidate.findFirst({
      where: { id, ownerId, roomId },
      include: { sourceMessage: true, room: { select: { name: true } } },
    });
    if (!candidate) return null;
    const source = candidate.sourceMessage;
    if (
      candidate.category === 'health' ||
      candidate.expiresAt <= this.clock.now() ||
      source.roomId !== roomId ||
      source.version !== candidate.sourceMessageVersion ||
      !(await mayReadFoodUtterance(tx, source, ownerId))
    ) {
      await tx.memoryCandidate.deleteMany({ where: { id, ownerId } });
      return null;
    }
    return candidate;
  }

  async listCandidates(ownerId: string) {
    const refs = await this.db.memoryCandidate.findMany({
      where: { ownerId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, roomId: true },
    });
    const utterances = [];
    for (const { id, roomId } of refs) {
      const candidate = await this.db.$transaction((tx) => this.candidate(tx, ownerId, roomId, id));
      if (!candidate) continue;
      utterances.push({
        kind: 'utterance',
        id,
        category: candidate.category,
        statement: candidate.sourceMessage.text,
        source_room_name: candidate.room.name,
        source_label: '대화에서 알게 됨',
        expires_at: candidate.expiresAt.toISOString(),
      });
    }
    return { utterances, card_conflicts: [] };
  }

  async decide(
    ownerId: string,
    id: string,
    decision: 'remember' | 'just_once' | 'wrong',
    auth?: AuthUser,
  ) {
    const ref = await this.db.memoryCandidate.findFirst({
      where: { id, ownerId },
      select: { roomId: true },
    });
    if (!ref) return false;
    return this.db.$transaction(async (tx) => {
      if (decision === 'remember') {
        await this.gate.assertAccountGate(tx, ownerId, this.clock.now(), {
          ...(auth ? { auth } : {}),
        });
      }
      const candidate = await this.candidate(tx, ownerId, ref.roomId, id);
      if (!candidate) return false;
      const removed = await tx.memoryCandidate.deleteMany({ where: { id, ownerId } });
      if (!removed.count) return false;
      const { sourceMessageId, sourceMessageVersion, roomId } = candidate;
      if (decision === 'remember') {
        await tx.memoryItem.create({
          data: {
            ownerId,
            category: candidate.category,
            content: candidate.sourceMessage.text,
            source: 'conversation',
            publicField: 'food',
            fieldLevel: 'preferences',
            sourceRef: { message_id: sourceMessageId, version: sourceMessageVersion },
          },
        });
      } else if (decision === 'wrong') {
        await tx.memoryCandidateSuppression.create({
          data: {
            ownerId,
            roomId,
            sourceMessageId,
            sourceMessageVersion,
            expiresAt: new Date(this.clock.now().getTime() + THIRTY_DAYS),
          },
        });
      }
      await this.audit(tx, ownerId, 'memory_candidate', id, decision, roomId);
      return true;
    });
  }
}
