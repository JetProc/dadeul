import { Controller, Get, Inject, Param } from '@nestjs/common';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CardsService } from './cards.service.js';

/** Public parts of a room's delegation cards, for members only (spec 014 E6, US4). */
@Controller('rooms/:roomId/cards')
export class CardsController {
  constructor(@Inject(CardsService) private readonly cards: CardsService) {}

  @Get()
  list(@CurrentUser() auth: AuthUser, @Param('roomId') roomId: string) {
    return this.cards.listPublic(auth.userId, roomId);
  }
}
