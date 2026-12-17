import type { OAuthClient } from '../generated/prisma/client.js';
import { CimdError } from './cimd-fetcher.js';
import type { ClientsService } from './clients.service.js';
import { mcpResource, publicBaseUrl } from './oauth.config.js';
import { parseScopes, type Scope } from './scopes.js';

export interface AuthorizeParams {
  client: OAuthClient;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  scopes: Scope[];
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
  if (!redirectUri || !client.redirectUris.includes(redirectUri))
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
  const resource = single(query, 'resource');
  if (resource !== mcpResource()) return fail('invalid_target');
  const scopes = parseScopes(single(query, 'scope'));
  if (!scopes) return fail('invalid_scope');
  return { kind: 'ok', params: { client, redirectUri, codeChallenge, resource, scopes, state } };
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
