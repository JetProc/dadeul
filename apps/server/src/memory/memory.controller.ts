import {
  Body,
  Controller,
  Delete,
  Get,
  GoneException,
  Header,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { MemoryService } from './memory.service.js';

const categories = z.enum([
  'schedule',
  'food',
  'favorites',
  'dates',
  'errands',
  'places',
  'contact',
  'health',
]);
const createItem = z.strictObject({
  // 040 FR-019: health is read and delete only until the legal review.
  category: categories.exclude(['health']),
  content: z.string().trim().min(1).max(200),
  public_field: z.literal('none'),
  field_level: z.literal('none'),
  source: z.literal('manual'),
  visibility: z.strictObject({ kind: z.literal('owner_only') }).optional(),
});
const editItem = z.strictObject({
  content: z.string().trim().min(1).max(200),
  version: z.number().int().positive(),
});
const candidateDecision = z.strictObject({ decision: z.enum(['remember', 'just_once', 'wrong']) });
const noStore = () => Header('Cache-Control', 'no-store');

@Controller('memory')
export class MemoryController {
  constructor(@Inject(MemoryService) private readonly memory: MemoryService) {}

  @Get()
  @noStore()
  home(@CurrentUser() auth: AuthUser) {
    return this.memory.home(auth.userId);
  }

  @Get('categories/:category')
  @noStore()
  category(@CurrentUser() auth: AuthUser, @Param('category') category: string) {
    if (!categories.safeParse(category).success) throw new NotFoundException();
    return this.memory.category(auth.userId, category);
  }

  @Post('items')
  @noStore()
  create(
    @CurrentUser() auth: AuthUser,
    @Body(new ZodValidationPipe(createItem)) input: z.infer<typeof createItem>,
  ) {
    return this.memory.create(auth.userId, input.category, input.content, auth);
  }

  @Patch('items/:id')
  @noStore()
  edit(
    @CurrentUser() auth: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(editItem)) input: z.infer<typeof editItem>,
  ) {
    return this.memory.edit(auth.userId, id, input.version, input.content, auth);
  }

  @Delete('items/:id')
  @HttpCode(204)
  remove(@CurrentUser() auth: AuthUser, @Param('id') id: string) {
    return this.memory.remove(auth.userId, id);
  }

  @Get('candidates')
  @noStore()
  listCandidates(@CurrentUser() auth: AuthUser) {
    return this.memory.listCandidates(auth.userId);
  }

  @Post('candidates/utterance/:id/decision')
  @HttpCode(204)
  async decide(
    @CurrentUser() auth: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(candidateDecision)) input: z.infer<typeof candidateDecision>,
  ) {
    if (!(await this.memory.decide(auth.userId, id, input.decision, auth))) {
      throw new GoneException('candidate_stale');
    }
  }
  @Get('audit')
  @noStore()
  audit(@CurrentUser() auth: AuthUser) {
    return this.memory.listAudit(auth.userId);
  }

  @Delete('audit/:id')
  @HttpCode(204)
  deleteAudit(@CurrentUser() auth: AuthUser, @Param('id') id: string) {
    return this.memory.removeAudit(auth.userId, id);
  }

  @Delete('audit')
  @HttpCode(204)
  clearAudit(@CurrentUser() auth: AuthUser) {
    return this.memory.removeAudit(auth.userId);
  }
}
