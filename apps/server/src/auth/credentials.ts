import type { IncomingHttpHeaders } from 'node:http';
import type { CredentialSource } from './auth.types.js';
import { readCookie, SESSION_COOKIE } from './cookies.js';

/**
 * Find the session token in a request or socket.io handshake: `Authorization: Bearer <token>`
 * (native shell), then the session cookie (web). `explicitToken` is socket.io's `auth.token`.
 */
export function extractCredential(
  headers: IncomingHttpHeaders,
  explicitToken?: unknown,
): { token: string; source: CredentialSource } | null {
  if (typeof explicitToken === 'string' && explicitToken)
    return { token: explicitToken, source: 'bearer' };
  const authorization = headers.authorization;
  if (authorization?.startsWith('Bearer ')) {
    const token = authorization.slice('Bearer '.length).trim();
    if (token) return { token, source: 'bearer' };
  }
  const cookie = readCookie(headers.cookie, SESSION_COOKIE);
  if (cookie) return { token: cookie, source: 'cookie' };
  return null;
}
