import { Readable } from 'node:stream';
import { JOIN_MESSAGES, type ToolName } from '@dadeul/room-protocol';
import { legacyStatelessFallback } from '@modelcontextprotocol/server';
import { All, Controller, Inject, Logger, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../auth/auth.decorators.js';
import { sha256 } from '../auth/crypto.js';
import { webOrigins } from '../env.js';
import { mcpResource, protectedResourceMetadataUrl } from '../oauth/oauth.config.js';
import { type Scope, SUPPORTED_SCOPES, TOOL_SCOPES } from '../oauth/scopes.js';
import {
  AccessSessionMismatch,
  type AgentPrincipal,
  TokensService,
} from '../oauth/tokens.service.js';
import { AnomalyService, extractSignals } from '../pairing/anomaly.js';
import { hasTokenInQuery } from '../pairing/bearer.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  createAgentMcpServer,
  MCP_PROTOCOL_VERSIONS,
  type RoomAccess,
  toolOffered,
} from './mcp-tools.js';
import { MentionReplyService } from './mention-reply.service.js';
import { REPLY_HEADER } from './mention-reply-retry.js';
import { PoppySessionVerifier } from './poppy-session.js';
import type { RateLimiter } from './rate-limiter.js';

export const ROOM_ACCESS = Symbol('ROOM_ACCESS');
export const MCP_RATE_LIMITER = Symbol('MCP_RATE_LIMITER');

/**
 * The remote MCP endpoint (spec 013 FR-001, FR-006, FR-010). Checks run in this order, each
 * failing closed: query-string token, `Origin`, Session proof, bearer token and its audience, rate limit,
 * protocol version, scope of a tool call. Only then is the request handed to the MCP SDK.
 * Logs carry no tokens, codes, emails or room names (constitution X).
 */
@Public()
@Controller('mcp')
export class McpController {
  private readonly logger = new Logger('MCP');

  constructor(
    @Inject(MentionReplyService) private readonly replies: MentionReplyService,
    @Inject(TokensService) private readonly tokens: TokensService,
    @Inject(ROOM_ACCESS) private readonly rooms: RoomAccess,
    @Inject(MCP_RATE_LIMITER) private readonly limiter: RateLimiter,
    @Inject(PoppySessionVerifier) private readonly poppy: PoppySessionVerifier,
    @Inject(AnomalyService) private readonly anomaly: AnomalyService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  @All()
  async handle(@Req() req: Request, @Res() res: Response): Promise<void> {
    res.once('finish', () => this.logger.log(`mcp_response status=${res.statusCode}`));
    if (
      hasTokenInQuery(req.query) ||
      Object.keys(req.query).some((key) => /^poppy[-_]session$/i.test(key))
    ) {
      this.logger.warn('mcp_auth_failed reason=query_token');
      res.status(400).json({ error: 'invalid_request' });
      return;
    }
    const origin = req.headers.origin;
    if (origin !== undefined && !webOrigins().includes(origin)) {
      this.logger.warn('mcp_auth_failed reason=origin_not_allowed');
      res.status(403).json({ error: 'origin_not_allowed' });
      return;
    }

    const session = req.headers['poppy-session'];
    const authorization = req.headers.authorization;
    const token =
      (session !== undefined
        ? /^Bearer +([^\s,]+)$/i.exec(authorization ?? '')?.[1]
        : authorization?.startsWith('Bearer ')
          ? authorization.slice('Bearer '.length).trim()
          : undefined) || undefined;
    let sessionClientId: string | undefined;
    if (session !== undefined) {
      const checked = await this.poppy.verify({
        session,
        version: req.headers['poppy-version'],
        method: req.method,
        host: req.headers.host,
        path: req.path,
        token,
      });
      if ('retryAfter' in checked) {
        res
          .status(429)
          .setHeader('Retry-After', String(checked.retryAfter))
          .json({ error: 'rate_limited' });
        return;
      }
      if ('error' in checked) {
        res.status(400).json({ error: checked.error });
        return;
      }
      sessionClientId = checked.identity.clientId;
    }
    if (!token) {
      this.challenge(
        res,
        session !== undefined && authorization !== undefined ? 'invalid_token' : undefined,
        session === undefined ? undefined : requiredScope(req.body),
      );
      return;
    }
    let principal: AgentPrincipal | null;
    try {
      principal = await this.tokens.verifyAccess(
        token,
        mcpResource(),
        sessionClientId === undefined ? {} : { sessionClientId },
      );
    } catch (error) {
      if (!(error instanceof AccessSessionMismatch)) throw error;
      res.status(400).json({ error: 'invalid_session' });
      return;
    }
    if (!principal) {
      this.challenge(res, 'invalid_token');
      return;
    }

    const wait = this.limiter.take(sha256(token));
    if (wait > 0) {
      res.status(429).setHeader('Retry-After', String(wait)).json({ error: 'rate_limited' });
      return;
    }

    // Link-derived credentials get the same role-separated anomaly check as the REST agent API,
    // whether the link was issued for a room or for the account (spec 046).
    {
      const link = await this.prisma.connectionLink.findFirst({
        where: { grantId: principal.grantId },
        select: { id: true, userId: true },
      });
      if (link) {
        const signals = extractSignals(req);
        const verdict = this.anomaly.observe({
          linkId: link.id,
          role: 'assistant',
          signals,
          credential: true,
        });
        if (verdict.blocked) {
          await this.anomaly.enforce({
            linkId: link.id,
            ownerId: link.userId,
            reason: verdict.reason ?? 'anomaly',
            signals,
          });
          res.status(403).json({ error: 'connection_revoked', message: JOIN_MESSAGES.anomaly });
          return;
        }
      }
    }

    const version = req.headers['mcp-protocol-version'];
    if (version !== undefined && !MCP_PROTOCOL_VERSIONS.includes(String(version))) {
      res.status(400).json({ error: 'unsupported_protocol_version' });
      return;
    }

    const body: unknown = req.body;
    // 2025-11-25 has no JSON-RPC batching; refusing arrays also keeps the scope check below whole.
    if (Array.isArray(body)) {
      res.status(400).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Batch requests are not supported' },
      });
      return;
    }
    if (req.method === 'POST') {
      const needed = requiredScope(body);
      if (needed && !principal.scopes.includes(needed)) {
        this.logger.warn('mcp_auth_failed reason=insufficient_scope');
        res
          .status(403)
          .setHeader(
            'WWW-Authenticate',
            `Bearer error="insufficient_scope", scope="${needed}", resource_metadata="${protectedResourceMetadataUrl()}"`,
          )
          .json({ error: 'insufficient_scope' });
        return;
      }
    }

    await this.dispatch(req, res, principal, body, sha256(token));
  }

  private async dispatch(
    req: Request,
    res: Response,
    principal: AgentPrincipal,
    body: unknown,
    tokenHash: string,
  ): Promise<void> {
    const prepared = this.replies.handler(req.headers[REPLY_HEADER], { principal, tokenHash });
    const handler = legacyStatelessFallback(
      () => createAgentMcpServer(principal, this.rooms, prepared),
      (error) => this.logger.warn(`request failed: ${error.name}`),
    );
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (
        value === undefined ||
        key === 'content-length' ||
        key === 'poppy-session' ||
        key === REPLY_HEADER
      )
        continue;
      headers.set(key, Array.isArray(value) ? value.join(', ') : value);
    }
    const hasBody = req.method === 'POST';
    const request = new globalThis.Request(new URL(req.originalUrl, 'http://localhost'), {
      method: req.method,
      headers,
      body: hasBody ? JSON.stringify(body ?? null) : undefined,
    });
    const response = await handler(request, hasBody ? { parsedBody: body } : undefined);
    res.status(response.status);
    response.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    if (!response.body) {
      res.end();
      return;
    }
    const stream = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
    req.on('close', () => stream.destroy());
    stream.pipe(res);
  }

  private challenge(res: Response, error: 'invalid_token' | undefined, scope?: Scope): void {
    this.logger.warn(`mcp_auth_failed reason=${error ?? 'missing_bearer'}`);
    const parts = [
      ...(error ? [`error="${error}"`] : []),
      `resource_metadata="${protectedResourceMetadataUrl()}"`,
      `scope="${scope ?? SUPPORTED_SCOPES.join(' ')}"`,
    ];
    res
      .status(401)
      .setHeader('WWW-Authenticate', `Bearer ${parts.join(', ')}`)
      .json({
        error: error ?? 'unauthorized',
      });
  }
}

/** The scope a JSON-RPC `tools/call` needs, if the body is one. */
function requiredScope(body: unknown): Scope | undefined {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const message = body as { method?: unknown; params?: { name?: unknown } };
  if (message.method !== 'tools/call') return undefined;
  const name = message.params?.name;
  // A tool this server does not offer is unknown, whatever the token may do.
  if (!toolOffered(name)) return undefined;
  return typeof name === 'string' && name in TOOL_SCOPES
    ? (TOOL_SCOPES[name as ToolName] ?? undefined)
    : undefined;
}
