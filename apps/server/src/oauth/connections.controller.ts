import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
} from '@nestjs/common';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { providerDisplayName } from './providers.js';
import { SCOPE_LABELS, type Scope } from './scopes.js';
import { TokensService } from './tokens.service.js';

/**
 * One connection on the owner's list (spec 013 US3.1, 022 US4.3). Only the provider's display
 * name is shown: no client, product or redirect names (022 FR-011).
 */
export interface AgentConnection {
  id: string;
  provider: string;
  provider_name: string;
  scopes: { scope: string; label: string }[];
  created_at: string;
  /** Null when the connection has never been used. */
  last_used_at: string | null;
}

/** The owner's agent connections: list and disconnect. */
@Controller('agent-connections')
export class ConnectionsController {
  constructor(@Inject(TokensService) private readonly tokens: TokensService) {}

  @Get()
  async list(@CurrentUser() auth: AuthUser): Promise<AgentConnection[]> {
    const grants = await this.tokens.listForUser(auth.userId);
    return grants.map((g) => ({
      id: g.id,
      provider: g.provider,
      provider_name: providerDisplayName(g.provider),
      scopes: (g.scopes as Scope[]).map((scope) => ({ scope, label: SCOPE_LABELS[scope] })),
      created_at: g.createdAt.toISOString(),
      last_used_at: g.lastUsedAt?.toISOString() ?? null,
    }));
  }

  @Delete(':id')
  @HttpCode(204)
  async disconnect(@CurrentUser() auth: AuthUser, @Param('id') id: string): Promise<void> {
    if (!(await this.tokens.disconnect(auth.userId, id))) throw new NotFoundException();
  }
}
