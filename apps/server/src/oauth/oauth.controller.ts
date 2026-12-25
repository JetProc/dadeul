import { replacementQuestion, withKoreanParticle } from '@dadeul/room-protocol';
import {
  type ArgumentsHost,
  BadRequestException,
  Body,
  Catch,
  ConflictException,
  Controller,
  type ExceptionFilter,
  Get,
  Header,
  HttpCode,
  HttpException,
  Inject,
  Logger,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CurrentUser, Public } from '../auth/auth.decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { checkAuthorizeRequest, redirectWith } from './authorize-request.js';
import { isCimdClientId } from './cimd-fetcher.js';
import { ClientsService, type DcrInput } from './clients.service.js';
import {
  isPoppyCompanyHost,
  mcpResource,
  OAuthRateLimit,
  poppyCompanyOrigin,
  publicBaseUrl,
  webBaseUrl,
} from './oauth.config.js';
import { detectProvider, providerDisplayName } from './providers.js';
import { SUPPORTED_SCOPES, scopeLabels } from './scopes.js';
import { SIGNING_ALGORITHMS } from './signed-jwt.js';
import {
  ConnectionConflict,
  TokenError,
  type TokenResponse,
  TokensService,
} from './tokens.service.js';

export function protectedResourceMetadata(resource = mcpResource()) {
  return {
    resource,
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
    token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
    token_endpoint_auth_signing_alg_values_supported: SIGNING_ALGORITHMS,
    revocation_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
    revocation_endpoint_auth_signing_alg_values_supported: SIGNING_ALGORITHMS,
    authorization_response_iss_parameter_supported: true,
    scopes_supported: SUPPORTED_SCOPES,
    protected_resources: [base, mcpResource()],
  };
}

const DecisionInput = z.object({
  /** The authorization request's query string, exactly as the consent page received it. */
  request: z.string().max(8192),
  approve: z.boolean(),
  replace_id: z.string().min(1).max(128).optional(),
});
type DecisionInput = z.infer<typeof DecisionInput>;

/**
 * What the consent page shows (spec 013 US1.3, FR-004a; 022 FR-006, FR-011). Only the provider's
 * display name is shown: no client or product names.
 */
export interface ConsentDetails {
  /** "<표시 이름> 계정에 <provider 표시 이름>을/를 연결합니다". */
  title: string;
  provider: string;
  provider_name: string;
  account: { display_name: string | null; masked_email: string | null };
  /** Shown when the account already has a connection of this provider (022 US4.2). */
  replace_notice: string | null;
  /** Set when this approval would be refused (022 US1.3); the page shows it instead of 허용. */
  blocked: string | null;
  replace_id?: string;
  scopes: { scope: string; label: string }[];
}

/** 013 FR-004a: `ab***@example.test`; one or two letters become `***@example.test`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 0) return '***';
  const local = email.slice(0, at);
  return `${local.length >= 3 ? local.slice(0, 2) : ''}***${email.slice(at)}`;
}

/** Shown when the client's provider is not on the server's allow list (022 FR-002). */
export const UNKNOWN_PROVIDER_MESSAGE = '다들에 연결할 수 없는 AI 비서예요.';

const FATAL_MESSAGE = {
  // 013 FR-003b: one sentence a non-developer can follow.
  invalid_client:
    '다들 연결이 오래돼 다시 추가가 필요해요. AI 앱에서 다들 연결을 지우고 다시 추가해 주세요.',
  invalid_metadata: 'AI 앱의 연결 설정을 확인할 수 없어요. 앱 관리자에게 문의해 주세요.',
  metadata_unavailable: 'AI 앱의 연결 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.',
  invalid_redirect_uri: '에이전트가 등록하지 않은 주소로 돌아가려고 해요.',
} as const;

function form(body: unknown): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  if (body && typeof body === 'object')
    for (const [k, v] of Object.entries(body)) {
      if (k === 'resource' && typeof v !== 'string')
        throw new HttpException({ error: 'invalid_request' }, 400);
      if (typeof v === 'string') out[k] = v;
      if (Array.isArray(v)) throw new HttpException({ error: 'invalid_request' }, 400);
    }
  return out;
}

@Catch(OAuthRateLimit)
class OAuthRateLimitFilter implements ExceptionFilter<OAuthRateLimit> {
  catch(error: OAuthRateLimit, host: ArgumentsHost) {
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(429)
      .setHeader('Retry-After', String(error.retryAfter))
      .json({ error: error.code });
  }
}

/** OAuth 2.1 authorization server for agent connections (spec 013 US1, US3). */
@Controller()
@UseFilters(OAuthRateLimitFilter)
export class OAuthController {
  constructor(
    @Inject(ClientsService) private readonly clients: ClientsService,
    @Inject(TokensService) private readonly tokens: TokensService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  @Public()
  @Get('.well-known/openai-apps-challenge')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  openAiChallenge() {
    const token = process.env.OPENAI_APPS_CHALLENGE;
    if (!token || !/^[a-zA-Z0-9_-]+$/.test(token)) throw new NotFoundException();
    return token;
  }

  @Public()
  @Get('.well-known/oauth-protected-resource/mcp')
  protectedResource() {
    return protectedResourceMetadata();
  }

  @Public()
  @Get('.well-known/oauth-protected-resource')
  companyResource() {
    return protectedResourceMetadata(publicBaseUrl());
  }

  @Public()
  @Get('.well-known/poppy.json')
  poppy(@Req() req: Request) {
    const url = poppyCompanyOrigin();
    if (!url || !isPoppyCompanyHost(url, req.headers.host)) throw new NotFoundException();
    return {
      protocol_version: '1.0',
      organization: { name: '다들', domain: url.host },
      auth: { issuer: url.origin, scopes: scopeLabels() },
      apis: [
        {
          type: 'mcp',
          url: mcpResource(),
          description: '각자의 AI와 대화 속 심부름과 기억해 둘 일을 챙기는 다들 메신저',
        },
      ],
    };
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
  async consentDetails(
    @CurrentUser() auth: AuthUser,
    @Query() query: Record<string, unknown>,
  ): Promise<ConsentDetails> {
    const check = await checkAuthorizeRequest(query, this.clients);
    if (check.kind !== 'ok') throw new BadRequestException({ error: 'invalid_request' });
    const { client, scopes } = check.params;
    const provider = detectProvider(client);
    if (!provider)
      throw new BadRequestException({
        error: 'unknown_provider',
        message: UNKNOWN_PROVIDER_MESSAGE,
      });
    const providerName = providerDisplayName(provider);
    const [user, current] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: auth.userId },
        select: {
          displayName: true,
          identities: { where: { provider: 'email' }, take: 1, select: { subject: true } },
        },
      }),
      this.tokens.currentFor(auth.userId),
    ]);
    const email = user.identities[0]?.subject;
    return {
      title: `${user.displayName ?? '내'} 계정에 ${withKoreanParticle(providerName, '을/를')} 연결합니다`,
      provider,
      provider_name: providerName,
      account: {
        display_name: user.displayName,
        masked_email: email ? maskEmail(email) : null,
      },
      replace_notice:
        current && current.provider !== provider
          ? replacementQuestion(providerDisplayName(current.provider), providerName)
          : current
            ? `기존 ${providerName} 연결은 해제되고 새 연결로 바뀝니다`
            : null,
      ...(current && current.provider !== provider ? { replace_id: current.id } : {}),
      blocked: null,
      scopes: scopes.map((scope) => ({ scope, label: scopeLabels()[scope] })),
    };
  }

  /**
   * The user's answer on the consent page. Only an explicit approval issues a code, and only when
   * the connection policy allows it (spec 022 FR-001–FR-003); a refusal answers 409 with the
   * message to show, and nothing is issued.
   */
  @Post('oauth/authorize/decision')
  @HttpCode(200)
  async decide(
    @CurrentUser() auth: AuthUser,
    @Body(new ZodValidationPipe(DecisionInput)) body: DecisionInput,
  ): Promise<{ redirect_to: string }> {
    const search = new URLSearchParams(body.request);
    const query = Object.fromEntries(
      [...new Set(search.keys())].map((key) => {
        const values = search.getAll(key);
        return [key, values.length > 1 ? values : values[0]];
      }),
    );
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
    const provider = detectProvider(params.client);
    if (!provider)
      throw new BadRequestException({
        error: 'unknown_provider',
        message: UNKNOWN_PROVIDER_MESSAGE,
      });
    let code: string;
    try {
      const approval = {
        userId: auth.userId,
        clientRowId: params.client.id,
        replaceId: body.replace_id,
        provider,
        scopes: params.scopes,
        codeChallenge: params.codeChallenge,
        redirectUri: params.redirectUri,
      };
      code = params.client.jwksUri
        ? await this.tokens.approveSigned({
            ...approval,
            resources: params.resources,
            strictScope: params.strictScope,
            poppyRequired: params.poppyRequired,
          })
        : await this.tokens.approve({ ...approval, resource: mcpResource() });
    } catch (error) {
      if (error instanceof ConnectionConflict)
        throw new ConflictException({ error: error.reason, message: error.message });
      throw error;
    }
    return { redirect_to: redirectWith(params.redirectUri, { code, state: params.state }) };
  }

  @Public()
  @Post('oauth/token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async token(@Body() raw: unknown): Promise<TokenResponse> {
    const body = form(raw);
    const grant =
      body.grant_type === 'authorization_code' || body.grant_type === 'refresh_token'
        ? body.grant_type
        : 'other';
    const logger = new Logger('OAuthToken');
    const id = body.client_id;
    const kind = !id
      ? 'unspecified'
      : isCimdClientId(id)
        ? 'cimd'
        : id.startsWith('dcr_')
          ? 'dcr'
          : 'other';
    logger.log(`token_request grant=${grant} client_kind=${kind}`);
    try {
      if (body.grant_type === 'authorization_code') {
        const { code, code_verifier, redirect_uri, resource, client_id } = body;
        if (!code || !code_verifier || !redirect_uri || (!client_id && !body.client_assertion))
          throw new TokenError('invalid_request');
        return await this.tokens.exchangeCode({
          code,
          assertion: body.client_assertion,
          assertionType: body.client_assertion_type,
          codeVerifier: code_verifier,
          redirectUri: redirect_uri,
          resource,
          clientId: client_id,
        });
      }
      if (body.grant_type === 'refresh_token') {
        if (!body.refresh_token) throw new TokenError('invalid_request');
        return await this.tokens.refresh({
          assertion: body.client_assertion,
          assertionType: body.client_assertion_type,
          refreshToken: body.refresh_token,
          resource: body.resource,
          scope: body.scope,
          clientId: body.client_id,
        });
      }
      throw new HttpException({ error: 'unsupported_grant_type' }, 400);
    } catch (error) {
      const reason =
        error instanceof TokenError
          ? (error.detail ?? error.error)
          : grant === 'other'
            ? 'unsupported_grant_type'
            : 'internal_error';
      const missing =
        grant === 'authorization_code'
          ? ['code', 'code_verifier', 'redirect_uri', 'resource']
              .filter((field) => !body[field])
              .join(',')
          : '';
      logger.warn(
        'token_request_failed grant=' +
          grant +
          ' reason=' +
          reason +
          (missing ? ` missing=${missing}` : ''),
      );
      if (error instanceof TokenError) throw new HttpException({ error: error.error }, 400);
      throw error;
    }
  }

  /** RFC 7009. Always 200, whether or not the token existed. */
  @Public()
  @Post('oauth/revoke')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async revoke(@Body() raw: unknown): Promise<void> {
    const body = form(raw);
    if (body.token) {
      try {
        await this.tokens.revoke(body.token, body.client_id, {
          assertion: body.client_assertion,
          assertionType: body.client_assertion_type,
        });
      } catch (error) {
        if (error instanceof TokenError) throw new HttpException({ error: error.error }, 400);
        throw error;
      }
    }
  }
}
