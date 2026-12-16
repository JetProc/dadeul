import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Inject,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CurrentUser, Public } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { checkAuthorizeRequest, redirectWith } from './authorize-request.js';
import { ClientsService, type DcrInput } from './clients.service.js';
import { mcpResource, publicBaseUrl, webBaseUrl } from './oauth.config.js';
import { SCOPE_LABELS, SUPPORTED_SCOPES } from './scopes.js';
import { TokenError, type TokenResponse, TokensService } from './tokens.service.js';

export function protectedResourceMetadata() {
  return {
    resource: mcpResource(),
    authorization_servers: [publicBaseUrl()],
    scopes_supported: SUPPORTED_SCOPES,
    bearer_methods_supported: ['header'],
  };
}

export function authorizationServerMetadata() {
  const base = publicBaseUrl();
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    revocation_endpoint: `${base}/oauth/revoke`,
    registration_endpoint: `${base}/oauth/register`,
    client_id_metadata_document_supported: true,
    code_challenge_methods_supported: ['S256'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    response_types_supported: ['code'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    authorization_response_iss_parameter_supported: true,
    scopes_supported: SUPPORTED_SCOPES,
  };
}

const DecisionInput = z.object({
  /** The authorization request's query string, exactly as the consent page received it. */
  request: z.string().max(8192),
  approve: z.boolean(),
});
type DecisionInput = z.infer<typeof DecisionInput>;

/** What the consent page shows. Client names are untrusted, so the redirect host is shown too. */
export interface ConsentDetails {
  client_name: string;
  registration: 'cimd' | 'dcr';
  redirect_host: string;
  scopes: { scope: string; label: string }[];
}

const FATAL_MESSAGE = {
  invalid_client: '등록되지 않았거나 확인할 수 없는 에이전트예요.',
  invalid_redirect_uri: '에이전트가 등록하지 않은 주소로 돌아가려고 해요.',
} as const;

function form(body: unknown): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  if (body && typeof body === 'object')
    for (const [k, v] of Object.entries(body)) if (typeof v === 'string') out[k] = v;
  return out;
}

/** OAuth 2.1 authorization server for agent connections (spec 013 US1, US3). */
@Controller()
export class OAuthController {
  constructor(
    @Inject(ClientsService) private readonly clients: ClientsService,
    @Inject(TokensService) private readonly tokens: TokensService,
  ) {}

  @Public()
  @Get(['.well-known/oauth-protected-resource', '.well-known/oauth-protected-resource/mcp'])
  protectedResource() {
    return protectedResourceMetadata();
  }

  @Public()
  @Get('.well-known/oauth-authorization-server')
  authorizationServer() {
    return authorizationServerMetadata();
  }

  @Public()
  @Post('oauth/register')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  async register(@Body() body: DcrInput, @Req() req: Request) {
    const client = await this.clients.register(body ?? {}, req.ip ?? 'unknown');
    return {
      client_id: client.clientId,
      client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
      client_name: client.name,
      redirect_uris: client.redirectUris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    };
  }

  /**
   * Start of the browser flow. Valid requests continue on the web app's consent page, which asks
   * the user to sign in first (002) if needed.
   */
  @Public()
  @Get('oauth/authorize')
  async authorize(
    @Query() query: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const check = await checkAuthorizeRequest(query, this.clients);
    if (check.kind === 'fatal') {
      res.status(400).type('text/plain; charset=utf-8').send(FATAL_MESSAGE[check.reason]);
      return;
    }
    if (check.kind === 'redirect') {
      res.redirect(302, check.url);
      return;
    }
    const search = req.originalUrl.slice(req.originalUrl.indexOf('?'));
    res.redirect(302, `${webBaseUrl()}/connect-agent${search}`);
  }

  /** Consent page data. Needs the user's session. */
  @Get('oauth/authorize/request')
  async consentDetails(@Query() query: Record<string, unknown>): Promise<ConsentDetails> {
    const check = await checkAuthorizeRequest(query, this.clients);
    if (check.kind !== 'ok') throw new BadRequestException({ error: 'invalid_request' });
    const { client, redirectUri, scopes } = check.params;
    return {
      client_name: client.name,
      registration: client.kind,
      redirect_host: new URL(redirectUri).host,
      scopes: scopes.map((scope) => ({ scope, label: SCOPE_LABELS[scope] })),
    };
  }

  /** The user's answer on the consent page. Only an explicit approval issues a code. */
  @Post('oauth/authorize/decision')
  @HttpCode(200)
  async decide(
    @CurrentUser() auth: AuthUser,
    @Body(new ZodValidationPipe(DecisionInput)) body: DecisionInput,
  ): Promise<{ redirect_to: string }> {
    const query = Object.fromEntries(new URLSearchParams(body.request));
    const check = await checkAuthorizeRequest(query, this.clients);
    if (check.kind === 'fatal') throw new BadRequestException({ error: check.reason });
    if (check.kind === 'redirect') return { redirect_to: check.url };
    const { params } = check;
    if (!body.approve)
      return {
        redirect_to: redirectWith(params.redirectUri, {
          error: 'access_denied',
          state: params.state,
        }),
      };
    const code = await this.tokens.approve({
      userId: auth.userId,
      clientRowId: params.client.id,
      scopes: params.scopes,
      codeChallenge: params.codeChallenge,
      redirectUri: params.redirectUri,
      resource: params.resource,
    });
    return { redirect_to: redirectWith(params.redirectUri, { code, state: params.state }) };
  }

  @Public()
  @Post('oauth/token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async token(@Body() raw: unknown): Promise<TokenResponse> {
    const body = form(raw);
    try {
      if (body.grant_type === 'authorization_code') {
        const { code, code_verifier, redirect_uri, resource, client_id } = body;
        if (!code || !code_verifier || !redirect_uri || !resource || !client_id)
          throw new TokenError('invalid_request');
        return await this.tokens.exchangeCode({
          code,
          codeVerifier: code_verifier,
          redirectUri: redirect_uri,
          resource,
          clientId: client_id,
        });
      }
      if (body.grant_type === 'refresh_token') {
        if (!body.refresh_token) throw new TokenError('invalid_request');
        return await this.tokens.refresh({
          refreshToken: body.refresh_token,
          resource: body.resource,
          clientId: body.client_id,
        });
      }
      throw new HttpException({ error: 'unsupported_grant_type' }, 400);
    } catch (error) {
      if (error instanceof TokenError) throw new HttpException({ error: error.error }, 400);
      throw error;
    }
  }

  /** RFC 7009. Always 200, whether or not the token existed. */
  @Public()
  @Post('oauth/revoke')
  @HttpCode(200)
  async revoke(@Body() raw: unknown): Promise<void> {
    const body = form(raw);
    if (body.token) await this.tokens.revoke(body.token, body.client_id);
  }
}
