import type { DirectoryReviewPortal } from '../generated/prisma/client.js';

/** The signed-in caller, attached to HTTP requests and sockets by the auth guard. */
export interface AuthUser {
  userId: string;
  sessionId: string;
  reviewPortal?: DirectoryReviewPortal;
  /** HMAC-derived CSRF token for this session (spec 035 FR-017). */
  csrfToken?: string;
  source?: CredentialSource;
}

export interface ResolvedSession extends AuthUser {
  expiresAt: Date;
}

/** Where a credential came from. Cookie-authenticated writes get an extra origin check. */
export type CredentialSource = 'cookie' | 'bearer';

export type AiGate = { connected: boolean; activeGrantCount: number };
