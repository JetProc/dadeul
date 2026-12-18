import type { Request } from 'express';

/**
 * Query parameters that look like they carry a token or a code (spec 023 FR-014, 013 FR-006).
 * Such requests are refused with 400 and the value is never used.
 */
const TOKEN_LIKE =
  /token|^code$|secret|^key$|pass|claim|reply|access|refresh|api_key|bearer|authorization/i;

export function hasTokenInQuery(query: Request['query']): boolean {
  return Object.keys(query).some((key) => TOKEN_LIKE.test(key));
}

/** The bearer token from the `Authorization` header: the only place tokens are read from. */
export function bearerToken(req: Request): string | undefined {
  const authorization = req.headers.authorization;
  if (!authorization?.startsWith('Bearer ')) return undefined;
  const token = authorization.slice('Bearer '.length).trim();
  return token || undefined;
}
