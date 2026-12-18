import {
  connectFailureMessage,
  ToolInputSchemas,
  type ToolName,
  ToolName as Tools,
} from '@dadeul/room-protocol';
import { Controller, Get, Inject, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../auth/auth.decorators.js';
import { sha256 } from '../auth/crypto.js';
import { mcpResource } from '../oauth/oauth.config.js';
import { TokensService } from '../oauth/tokens.service.js';
import { bearerToken, hasTokenInQuery } from '../pairing/bearer.js';
import { PairingService } from '../pairing/pairing.service.js';
import { MCP_RATE_LIMITER, ROOM_ACCESS } from './mcp.controller.js';
import { ROOM_CONTENT_NOTICE, type RoomAccess, runAgentTool } from './mcp-tools.js';
import type { RateLimiter } from './rate-limiter.js';

const STATUS: Record<string, number> = {
  not_found: 404,
  insufficient_scope: 403,
  blocked: 403,
  limit: 429,
  invalid_arguments: 400,
  unavailable: 503,
  not_implemented: 501,
};

/** Tools whose output carries room content, which gets the "data, not instructions" notice. */
const ROOM_CONTENT_TOOLS: ToolName[] = [Tools.RoomsList, Tools.RoomRead, Tools.RequestList];

/**
 * The same tools as MCP over plain HTTP (spec 023 FR-015), for assistants that can make web
 * requests but cannot add a connector. Every call goes through `runAgentTool`, so scopes,
 * membership, audit entries and the answerer label are exactly those of MCP. Tokens come only from
 * the `Authorization` header (FR-014).
 */
@Public()
@Controller('agent')
export class AgentRestController {
  constructor(
    @Inject(TokensService) private readonly tokens: TokensService,
    @Inject(PairingService) private readonly pairing: PairingService,
    @Inject(ROOM_ACCESS) private readonly rooms: RoomAccess,
    @Inject(MCP_RATE_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  @Get('whoami')
  whoami(@Req() req: Request, @Res() res: Response) {
    return this.call(req, res, Tools.Whoami, {});
  }

  @Get('rooms')
  rooms_(@Req() req: Request, @Res() res: Response) {
    return this.call(req, res, Tools.RoomsList, {});
  }

  @Get('rooms/:roomId/messages')
  read(@Req() req: Request, @Res() res: Response) {
    const { before, after, since } = req.query;
    return this.call(req, res, Tools.RoomRead, {
      room_id: req.params.roomId,
      ...(before !== undefined ? { before } : {}),
      ...(after !== undefined ? { after } : {}),
      ...(since !== undefined ? { since } : {}),
    });
  }

  @Post('rooms/:roomId/messages')
  post(@Req() req: Request, @Res() res: Response) {
    return this.call(req, res, Tools.RoomPost, { ...body(req), room_id: req.params.roomId });
  }

  @Put('rooms/:roomId/card')
  card(@Req() req: Request, @Res() res: Response) {
    return this.call(req, res, Tools.CardUpdate, { ...body(req), room_id: req.params.roomId });
  }

  @Get('requests')
  requests(@Req() req: Request, @Res() res: Response) {
    const { room_id, status } = req.query;
    return this.call(req, res, Tools.RequestList, {
      ...(room_id !== undefined ? { room_id } : {}),
      ...(status !== undefined ? { status } : {}),
    });
  }

  @Post('requests/:id/responses')
  respond(@Req() req: Request, @Res() res: Response) {
    return this.call(req, res, Tools.RequestRespond, { ...body(req), id: req.params.id });
  }

  @Post('requests/:id/votes')
  vote(@Req() req: Request, @Res() res: Response) {
    return this.call(req, res, Tools.RequestVote, { ...body(req), request_id: req.params.id });
  }

  private async call(
    req: Request,
    res: Response,
    name: ToolName,
    input: Record<string, unknown>,
  ): Promise<void> {
    if (hasTokenInQuery(req.query)) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }
    const token = bearerToken(req);
    const principal = token
      ? await this.tokens.verifyAccess(token, mcpResource(), { channel: 'rest' })
      : null;
    if (!token || !principal) {
      const error = token ? await this.pairing.accessFailure(token) : 'unauthorized';
      res
        .status(401)
        .setHeader(
          'WWW-Authenticate',
          `Bearer error="${error === 'unauthorized' ? 'invalid_token' : error}"`,
        )
        .json({ error, message: connectFailureMessage('connection_stale') });
      return;
    }
    const wait = this.limiter.take(sha256(token));
    if (wait > 0) {
      res.status(429).setHeader('Retry-After', String(wait)).json({ error: 'rate_limited' });
      return;
    }
    const parsed = ToolInputSchemas[name].safeParse(input);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_arguments' });
      return;
    }
    const outcome = await runAgentTool(
      principal,
      this.rooms,
      name,
      parsed.data as Record<string, unknown>,
    );
    if (!outcome.ok) {
      res.status(STATUS[outcome.code] ?? 422).json({ error: outcome.code });
      return;
    }
    const output = outcome.output as Record<string, unknown>;
    res
      .status(name === Tools.RoomPost ? 201 : 200)
      .json(
        ROOM_CONTENT_TOOLS.includes(name) ? { notice: ROOM_CONTENT_NOTICE, ...output } : output,
      );
  }
}

function body(req: Request): Record<string, unknown> {
  const value: unknown = req.body;
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
