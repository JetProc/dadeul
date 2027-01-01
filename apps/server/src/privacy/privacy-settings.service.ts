import {
  BudgetDisclosure,
  CONFIRMABLE_ITEMS,
  changeScope,
  type DisclosureLevels,
  FoodDisclosure,
  LocationDisclosure,
  parseRoomPrivacySettings,
  RememberDisclosure,
  RoutinesDisclosure,
  TastesDisclosure,
  TimeDisclosure,
  VisibilityScope,
} from '@dadeul/privacy-guard';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.types.js';
import { toChatMessage } from '../chat/chat-room.js';
import { closeHiddenMentionAllHandoffs, endHandoff } from '../chat/mention-all-scope.js';
import { storeSystemNotice } from '../chat/messages.service.js';
import { RealtimeService } from '../chat/realtime.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { ownerContextEnabled } from '../common/owner-context-flag.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const CARD_LEVELS = {
  time: z.enum(TimeDisclosure).optional(),
  location: z.enum(LocationDisclosure).optional(),
  budget: z.enum(BudgetDisclosure).optional(),
  food: z.enum(FoodDisclosure).optional(),
  tastes: z.enum(TastesDisclosure).optional(),
  routines: z.enum(RoutinesDisclosure).optional(),
  remember: z.enum(RememberDisclosure).optional(),
};
const memoryLevel = z.enum(['none', 'shared']).optional();
const updateWith = <L extends z.ZodRawShape>(levels: L) =>
  z
    .strictObject({
      levels: z
        .strictObject(levels)
        .refine((values) => Object.keys(values).length > 0)
        .optional(),
      expectedLevels: z.strictObject(levels).optional(),
      expectedScope: z.enum(VisibilityScope).optional(),
      scope: z.enum(VisibilityScope).optional(),
      consent: z.boolean().optional(),
    })
    .refine((v) => v.levels || v.scope);

const UpdateCardPrivacy = updateWith(CARD_LEVELS);
/** With the levels of memories shared to a room, accepted only while that is on (040 US11.2). */
const UpdateAllPrivacy = updateWith({
  ...CARD_LEVELS,
  favorites: memoryLevel,
  dates: memoryLevel,
  errands: memoryLevel,
  contact: memoryLevel,
});
export type UpdatePrivacy = z.infer<typeof UpdateAllPrivacy>;
export const updatePrivacySchema = () =>
  ownerContextEnabled() ? UpdateAllPrivacy : UpdateCardPrivacy;

const LEVEL_ORDER: Record<keyof DisclosureLevels, readonly string[]> = {
  time: ['none', 'availability', 'details'],
  location: ['none', 'station'],
  budget: ['none', 'amount'],
  food: ['none', 'preferences'],
  tastes: ['none', 'preferences'],
  routines: ['none', 'summary'],
  remember: ['none', 'shared'],
  favorites: ['none', 'shared'],
  dates: ['none', 'shared'],
  errands: ['none', 'shared'],
  contact: ['none', 'shared'],
  health: ['none', 'shared'],
};
const SCOPE_ORDER = ['mentions', 'schedule_signals', 'full_room'] as const;

/** True when a settings change only narrows or keeps disclosure (spec 046 FR-028/029). */
export function isNarrowingOnly(
  current: { levels: DisclosureLevels; scope: VisibilityScope },
  input: { levels?: Partial<DisclosureLevels>; scope?: VisibilityScope },
): boolean {
  if (
    input.scope !== undefined &&
    SCOPE_ORDER.indexOf(input.scope) > SCOPE_ORDER.indexOf(current.scope)
  )
    return false;
  if (input.levels) {
    for (const [key, requested] of Object.entries(input.levels)) {
      if (requested === undefined) continue;
      const order = LEVEL_ORDER[key as keyof DisclosureLevels];
      if (!order) return false;
      const from = order.indexOf(String(current.levels[key as keyof DisclosureLevels]));
      const to = order.indexOf(requested);
      if (from < 0 || to < 0 || to > from) return false;
    }
  }
  return true;
}

// 014 E3 runs inside the settings transaction, for both widening and narrowing.
export abstract class CardLevelsChanged {
  abstract apply(
    tx: Prisma.TransactionClient,
    roomId: string,
    userId: string,
    levels: DisclosureLevels,
  ): Promise<void>;
}

export async function lockRoom(tx: Prisma.TransactionClient, roomId: string) {
  await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} FOR UPDATE`;
}

export async function memberPrivacy(tx: Prisma.TransactionClient, roomId: string, userId: string) {
  const member = await tx.roomMember.findUnique({
    where: { roomId_userId: { roomId, userId } },
    select: {
      privacy: true,
      user: { select: { displayName: true } },
      room: { select: { ownerId: true, fullRoomForbidden: true, forbiddenById: true } },
    },
  });
  if (!member) throw new ForbiddenException();
  const { room, privacy } = member;
  const settings = parseRoomPrivacySettings({
    ...privacy,
    fullRoomConsentAt: privacy?.fullRoomConsentAt?.toISOString(),
  });
  const canChangePolicy =
    room.ownerId === userId ||
    (!room.ownerId && (!room.fullRoomForbidden || room.forbiddenById === userId));
  return {
    settings,
    /** Default-open items the owner chose or confirmed for their AI (spec 041 FR-022). */
    confirmed: privacy?.aiConfirmedItems ?? [],
    displayName: member.user.displayName,
    policy: {
      isOwner: room.ownerId === userId,
      fullRoomForbidden: room.fullRoomForbidden,
      canChangePolicy,
    },
  };
}

@Injectable()
export class PrivacySettingsService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
    @Optional() @Inject(CardLevelsChanged) private readonly cards?: CardLevelsChanged,
  ) {}
  async get(userId: string, roomId: string) {
    const { settings, policy } = await memberPrivacy(this.db, roomId, userId);
    return { ...settings, ...policy };
  }
  async change(userId: string, roomId: string, input: UpdatePrivacy, auth?: AuthUser) {
    const { notice, closed } = await this.db.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      const { settings, confirmed, policy, displayName } = await memberPrivacy(tx, roomId, userId);
      // Without a baseline a stale form may only keep or reduce disclosure.
      const narrowingOnly = isNarrowingOnly(settings, input);
      if (input.levels && !input.expectedLevels && !narrowingOnly) throw new ConflictException();
      if (input.expectedScope !== undefined && input.expectedScope !== settings.scope)
        throw new ConflictException();
      if (input.expectedLevels) {
        const keys = Object.keys(input.levels ?? {}) as (keyof typeof input.expectedLevels)[];
        for (const key of keys) {
          if (input.expectedLevels[key] !== settings.levels[key]) throw new ConflictException();
        }
      }
      if (!narrowingOnly) {
        await this.gate.assertAccountGate(tx, userId, this.clock.now(), {
          ...(auth ? { auth } : {}),
          roomId,
        });
      }
      const result = input.scope
        ? changeScope(
            settings,
            input.scope,
            policy,
            input.consent ? new Date().toISOString() : undefined,
          )
        : { ok: true as const, settings, notifyMembers: false };
      if (!result.ok) throw new BadRequestException(result.reason);
      const levels = { ...settings.levels, ...input.levels };
      // Record actual choices even while owner context is off.
      const chosen = new Set(confirmed);
      for (const item of CONFIRMABLE_ITEMS) {
        if (levels[item] === settings.levels[item]) continue;
        if (levels[item] === 'none') chosen.delete(item);
        else chosen.add(item);
      }
      const data = {
        ...result.settings,
        levels: { ...levels },
        aiConfirmedItems: [...chosen],
      };
      await tx.roomPrivacySetting.upsert({
        where: { roomId_userId: { roomId, userId } },
        create: { roomId, userId, ...data },
        update: data,
      });
      if (
        input.levels &&
        Object.entries(levels).some(([k, v]) => settings.levels[k as keyof DisclosureLevels] !== v)
      )
        await this.cards?.apply(tx, roomId, userId, levels);
      // With the change, so that widening right after cannot leave an old @모두 open (063 FR-005).
      const closed = input.scope
        ? await closeHiddenMentionAllHandoffs(tx, roomId, this.clock.now(), userId)
        : [];
      if (result.notifyMembers) {
        const message = await storeSystemNotice(
          tx,
          roomId,
          `${displayName ?? '구성원'} 님의 AI가 방 전체 대화를 읽도록 설정했어요.`,
          { kind: 'system', subjectUserId: userId },
        );
        return { notice: { message, consentAt: data.fullRoomConsentAt }, closed };
      }
      return { notice: null, closed };
    });
    for (const t of closed) endHandoff(this.realtime, roomId, t.messageId, t.ownerId);
    if (notice) {
      try {
        this.realtime.broadcast(toChatMessage(notice.message));
      } catch (error) {
        // Do not revoke a later, independent activation after a failed dispatch.
        await this.db.roomPrivacySetting.updateMany({
          where: { roomId, userId, scope: 'full_room', fullRoomConsentAt: notice.consentAt },
          data: { scope: 'schedule_signals', fullRoomConsentAt: null },
        });
        throw error;
      }
    }
    return this.get(userId, roomId);
  }
  async setPolicy(userId: string, roomId: string, fullRoomForbidden: boolean, auth?: AuthUser) {
    const closed = await this.db.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      const { policy } = await memberPrivacy(tx, roomId, userId);
      if (!policy.canChangePolicy) throw new ForbiddenException();
      if (policy.fullRoomForbidden === fullRoomForbidden) return [];
      if (policy.fullRoomForbidden && !fullRoomForbidden) {
        await this.gate.assertAccountGate(tx, userId, this.clock.now(), {
          ...(auth ? { auth } : {}),
          roomId,
        });
      }
      await tx.room.update({
        where: { id: roomId },
        data: { fullRoomForbidden, forbiddenById: fullRoomForbidden ? userId : null },
      });
      if (fullRoomForbidden) {
        await tx.roomPrivacySetting.updateMany({
          where: { roomId, scope: 'full_room' },
          data: { scope: 'schedule_signals', fullRoomConsentAt: null },
        });
        await tx.roomPrivacySetting.updateMany({
          where: { roomId, fullRoomConsentAt: { not: null } },
          data: { fullRoomConsentAt: null },
        });
      }
      return closeHiddenMentionAllHandoffs(tx, roomId, this.clock.now());
    });
    for (const t of closed) endHandoff(this.realtime, roomId, t.messageId, t.ownerId);
    return this.get(userId, roomId);
  }
}
