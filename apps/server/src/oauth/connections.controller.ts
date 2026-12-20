import { AiProfile } from '@dadeul/room-protocol';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Put,
} from '@nestjs/common';
import { ConnectionEventsService } from '../audit/connection-events.service.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ConnectionLinkService } from '../pairing/link.service.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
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
  /** `mcp_oauth`, or `pairing_code` for a connection made with a one-time code (spec 023). */
  transport: string;
  /** False when the provider is only what the owner picked (spec 023 FR-016, FR-023). */
  provider_verified: boolean;
  created_at: string;
  active: boolean;
  status: 'active' | 'expired' | 'revoked';
  /** Null when the connection has never been used. */
  last_used_at: string | null;
}

/** The owner's agent connections: list and disconnect. */
@Controller('agent-connections')
export class ConnectionsController {
  constructor(
    @Inject(TokensService) private readonly tokens: TokensService,
    @Inject(ConnectionEventsService) private readonly events: ConnectionEventsService,
    @Inject(ConnectionLinkService) private readonly links: ConnectionLinkService,
    @Inject(PersonalAiGateService) private readonly gate: PersonalAiGateService,
  ) {}

  @Get()
  async list(@CurrentUser() auth: AuthUser): Promise<AgentConnection[]> {
    const grants = await this.tokens.listForUser(auth.userId);
    const rows: AgentConnection[] = [];
    for (const g of grants) {
      const state = await this.gate.statusForGrant(auth.userId, g.id);
      rows.push({
        ...(g.profile ? { profile: AiProfile.parse(g.profile) } : {}),
        id: g.id,
        provider: g.provider,
        provider_name: providerDisplayName(g.provider),
        scopes: (g.scopes as Scope[]).map((scope) => ({ scope, label: SCOPE_LABELS[scope] })),
        transport: g.transport,
        provider_verified: g.providerVerified,
        created_at: g.createdAt.toISOString(),
        last_used_at: g.lastUsedAt?.toISOString() ?? null,
        active: state.active,
        status: state.status,
      });
    }
    return rows;
  }

  @Put(':id/profile')
  @HttpCode(204)
  async saveProfile(@CurrentUser() auth: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const parsed = AiProfile.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    if (!(await this.tokens.saveProfile(auth.userId, id, parsed.data)))
      throw new NotFoundException();
  }

  @Delete(':id')
  @HttpCode(204)
  async disconnect(@CurrentUser() auth: AuthUser, @Param('id') id: string): Promise<void> {
    const grant = (await this.tokens.listForUser(auth.userId)).find((g) => g.id === id);
    if (!(await this.tokens.disconnect(auth.userId, id))) throw new NotFoundException();
    await this.links.cancelForUser(auth.userId, 'disconnected', false);
    await this.gate.emitChanged(auth.userId);
    // Spec 023 FR-018: disconnecting is recorded with the provider only.
    await this.events.record({
      ownerId: auth.userId,
      kind: 'disconnected',
      ...(grant ? { provider: grant.provider, transport: grant.transport } : {}),
    });
  }
}
