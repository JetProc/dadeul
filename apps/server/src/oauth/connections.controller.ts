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
import { SCOPE_LABELS, type Scope } from './scopes.js';
import { TokensService } from './tokens.service.js';

export interface AgentConnection {
  id: string;
  client_name: string;
  registration: 'cimd' | 'dcr';
  redirect_hosts: string[];
  scopes: { scope: string; label: string }[];
  created_at: string;
}

/** The owner's agent connections: list and disconnect (US3.1). */
@Controller('agent-connections')
export class ConnectionsController {
  constructor(@Inject(TokensService) private readonly tokens: TokensService) {}

  @Get()
  async list(@CurrentUser() auth: AuthUser): Promise<AgentConnection[]> {
    const grants = await this.tokens.listForUser(auth.userId);
    return grants.map((g) => ({
      id: g.id,
      client_name: g.client.name,
      registration: g.client.kind,
      redirect_hosts: [...new Set(g.client.redirectUris.map((u) => new URL(u).host))],
      scopes: (g.scopes as Scope[]).map((scope) => ({ scope, label: SCOPE_LABELS[scope] })),
      created_at: g.createdAt.toISOString(),
    }));
  }

  @Delete(':id')
  @HttpCode(204)
  async disconnect(@CurrentUser() auth: AuthUser, @Param('id') id: string): Promise<void> {
    if (!(await this.tokens.disconnect(auth.userId, id))) throw new NotFoundException();
  }
}
