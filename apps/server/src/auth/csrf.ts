import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { webOrigins } from '../env.js';
import { officialJoinOrigin, safeEqualString } from '../pairing/join-secret.js';
import type { AuthUser } from './auth.types.js';

/**
 * Session-changing endpoints (spec 035 FR-017): signed-in session + CSRF token bound to that
 * session + exact Origin in the allowed list. Missing or mismatched Origin/CSRF is 403.
 */
export function assertSessionWrite(req: Request, auth: AuthUser): void {
  const origin = req.headers.origin;
  const allowedOrigins = [...webOrigins(), officialJoinOrigin()];
  if (typeof origin !== 'string' || !allowedOrigins.includes(origin))
    throw new ForbiddenException({ error: 'origin_forbidden' });
  const provided = req.headers['x-csrf-token'] ?? req.headers['x-xsrf-token'];
  const csrf = Array.isArray(provided) ? provided[0] : provided;
  const expected = (req as Request & { csrfToken?: string }).csrfToken ?? auth.csrfToken;
  if (!csrf || !expected || !safeEqualString(csrf, expected))
    throw new ForbiddenException({ error: 'csrf_forbidden' });
}
