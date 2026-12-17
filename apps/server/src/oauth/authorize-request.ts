import type { OAuthClient } from '../generated/prisma/client.js';
import { CimdError } from './cimd-fetcher.js';
import type { ClientsService } from './clients.service.js';
import { mcpResource, poppyCompanyOrigin, publicBaseUrl } from './oauth.config.js';
import { detectProvider } from './providers.js';
import { isPoppyRedirectUri, matchesPoppyRedirect } from './redirect-uris.js';
import { parsePoppyScopes, parseScopes, type Scope } from './scopes.js';

export interface AuthorizeParams {
  client: OAuthClient;
  redirectUri: string;
  codeChallenge: string;
  resources: string[];
  scopes: Scope[];
  strictScope: boolean;
  poppyRequired: boolean;
  state: string | undefined;
}

/**
 * Result of checking an authorization request (RFC 6749 §4.1.2.1). Problems with the client or
 * redirect URI must not redirect anywhere; the rest go back to the client as `error=...`.
 */
export type AuthorizeCheck =
  | { kind: 'ok'; params: AuthorizeParams }
  | {
      kind: 'fatal';
      reason:
        | 'invalid_metadata'
        | 'metadata_unavailable'
        | 'invalid_client'
        | 'invalid_redirect_uri';
    }
  | { kind: 'redirect'; url: string };

type Query = Record<string, unknown>;

function single(query: Query, key: string): string | undefined {
  const value = query[key];
  return typeof value === 'string' ? value : undefined;
}

export async function checkAuthorizeRequest(
  query: Query,
  clients: ClientsService,
): Promise<AuthorizeCheck> {
  const clientId = single(query, 'client_id');
  let client: OAuthClient | null;
  try {
    client = clientId ? await clients.resolve(clientId) : null;
  } catch (error) {
    if (!(error instanceof CimdError)) throw error;
    return {
      kind: 'fatal',
      reason: ['dns', 'network', 'timeout', 'status'].includes(error.reason)
        ? 'metadata_unavailable'
        : 'invalid_metadata',
    };
  }
  if (!client) {
    if (!clientId) clients.logUnknown(undefined);
    return {
      kind: 'fatal',
      reason: clientId?.startsWith('dcr_') ? 'invalid_client' : 'invalid_metadata',
    };
  }
  const redirectUri = single(query, 'redirect_uri');
  const exactRedirect = redirectUri !== undefined && client.redirectUris.includes(redirectUri);
  const poppyRedirect =
    redirectUri !== undefined &&
    client.poppyMetadata &&
    isPoppyRedirectUri(redirectUri, client.clientId) &&
    client.redirectUris.some((registered) => matchesPoppyRedirect(redirectUri, registered));
  if (!redirectUri || (!exactRedirect && !poppyRedirect))
    return { kind: 'fatal', reason: 'invalid_redirect_uri' };

  const state = single(query, 'state');
  const fail = (error: string) => ({
    kind: 'redirect' as const,
    url: redirectWith(redirectUri, { error, state }),
  });
  if (single(query, 'response_type') !== 'code') return fail('unsupported_response_type');
  const codeChallenge = single(query, 'code_challenge');
  if (
    !codeChallenge ||
    !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge) ||
    single(query, 'code_challenge_method') !== 'S256'
  )
    return fail('invalid_request');
  const chatGptDefault =
    query.resource === undefined &&
    client.kind === 'dcr' &&
    exactRedirect &&
    redirectUri === process.env.CHATGPT_DIRECTORY_CALLBACK &&
    /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(redirectUri) &&
    detectProvider(client) === 'chatgpt';
  const resource = chatGptDefault ? mcpResource() : query.resource;
  const resources = resource === undefined ? [] : Array.isArray(resource) ? resource : [resource];
  const standardMcp = resources.length === 1 && resources[0] === mcpResource();
  const poppyRequired =
    !standardMcp ||
    !exactRedirect ||
    !!(client.signingAlgorithm && client.signingAlgorithm !== 'RS256');
  if (poppyRequired && (!client.poppyMetadata || !poppyCompanyOrigin())) {
    return standardMcp ? { kind: 'fatal', reason: 'invalid_metadata' } : fail('invalid_target');
  }
  if (
    !resources.every(
      (value): value is string => value === publicBaseUrl() || value === mcpResource(),
    )
  )
    return fail('invalid_target');
  if (poppyRequired && !detectProvider(client)) return fail('invalid_client');
  const strictScope = parsePoppyScopes(single(query, 'scope')) !== null;
  if ((poppyRequired && !strictScope) || Array.isArray(query.scope)) return fail('invalid_scope');
  const scopes = parseScopes(single(query, 'scope'));
  if (!scopes) return fail('invalid_scope');
  return {
    kind: 'ok',
    params: {
      client,
      redirectUri,
      codeChallenge,
      resources,
      scopes,
      state,
      strictScope,
      poppyRequired,
    },
  };
}

/** The client's redirect URI with response parameters and `iss` (RFC 9207) added. */
export function redirectWith(
  redirectUri: string,
  params: Record<string, string | undefined>,
): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries({ ...params, iss: publicBaseUrl() }))
    if (value !== undefined) url.searchParams.set(key, value);
  return url.toString();
}
