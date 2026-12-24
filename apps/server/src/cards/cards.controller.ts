import { ManualSituationCard } from '@dadeul/room-protocol';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Put,
} from '@nestjs/common';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { CardsService } from './cards.service.js';

/** Public parts of a room's delegation cards, for members only (spec 014 E6, US4). */
@Controller('rooms/:roomId/cards')
export class CardsController {
  constructor(@Inject(CardsService) private readonly cards: CardsService) {}

  @Get()
  list(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string) {
    return this.cards.listPublic(auth.userId, roomId);
  }
  @Get('mine')
  @Header('Cache-Control', 'no-store')
  readManual(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string) {
    return this.cards.readManual(auth.userId, roomId);
  }

  @Put('mine')
  @HttpCode(204)
  saveManual(
    @CurrentUser() auth: AuthUser,
    @Param('roomId') roomId: string,
    @Body(new ZodValidationPipe(ManualSituationCard)) card: ManualSituationCard,
  ) {
    return this.cards.saveManual(auth.userId, roomId, card, auth);
  }

  @Delete('mine')
  @HttpCode(204)
  deleteManual(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string) {
    return this.cards.deleteManual(auth.userId, roomId);
  }
}

/** What each disclosure level would show the room, for the signed-in member only (spec 051). */
@Controller('rooms/:roomId/privacy/preview')
export class DisclosurePreviewController {
  constructor(@Inject(CardsService) private readonly cards: CardsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  preview(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string) {
    return this.cards.preview(auth.userId, roomId);
  }
}
