import {
  BudgetDisclosure,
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
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { z } from 'zod';
import { toChatMessage } from '../chat/chat-room.js';
import { revokeHiddenMentionAllHandoffs } from '../chat/mention-all-scope.js';
import { storeSystemNotice } from '../chat/messages.service.js';
import { RealtimeService } from '../chat/realtime.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const UpdatePrivacy = z
  .strictObject({
    levels: z
      .strictObject({
        time: z.enum(TimeDisclosure),
        location: z.enum(LocationDisclosure),
        budget: z.enum(BudgetDisclosure),
        food: z.enum(FoodDisclosure),
        tastes: z.enum(TastesDisclosure).optional(),
        routines: z.enum(RoutinesDisclosure).optional(),
        remember: z.enum(RememberDisclosure).optional(),
      })
      .optional(),
    scope: z.enum(VisibilityScope).optional(),
    consent: z.boolean().optional(),
  })
  .refine((v) => v.levels || v.scope);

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
    @Optional() @Inject(CardLevelsChanged) private readonly cards?: CardLevelsChanged,
  ) {}
  async get(userId: string, roomId: string) {
    const { settings, policy } = await memberPrivacy(this.db, roomId, userId);
    return { ...settings, ...policy };
  }
  async change(userId: string, roomId: string, input: z.infer<typeof UpdatePrivacy>) {
    const notice = await this.db.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      const { settings, policy, displayName } = await memberPrivacy(tx, roomId, userId);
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
      const data = { ...result.settings, levels: { ...levels } };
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
      if (result.notifyMembers) {
        const message = await storeSystemNotice(
          tx,
          roomId,
          `${displayName ?? '구성원'} 님의 AI가 방 전체 대화를 읽도록 설정했어요.`,
        );
        return { message, consentAt: data.fullRoomConsentAt };
      }
    });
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
    if (input.scope)
      await revokeHiddenMentionAllHandoffs(
        this.db,
        this.realtime,
        roomId,
        this.clock.now(),
        userId,
      );
    return this.get(userId, roomId);
  }
  async setPolicy(userId: string, roomId: string, fullRoomForbidden: boolean) {
    await this.db.$transaction(async (tx) => {
      await lockRoom(tx, roomId);
      const { policy } = await memberPrivacy(tx, roomId, userId);
      if (!policy.canChangePolicy) throw new ForbiddenException();
      if (policy.fullRoomForbidden === fullRoomForbidden) return;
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
    });
    await revokeHiddenMentionAllHandoffs(this.db, this.realtime, roomId, this.clock.now());
    return this.get(userId, roomId);
  }
}
