/** The signed-in caller, attached to HTTP requests and sockets by the auth guard. */
export interface AuthUser {
  userId: string;
  sessionId: string;
}

export interface ResolvedSession extends AuthUser {
  expiresAt: Date;
}

/** Where a credential came from. Cookie-authenticated writes get an extra origin check. */
export type CredentialSource = 'cookie' | 'bearer';
