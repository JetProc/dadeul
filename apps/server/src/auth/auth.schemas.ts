import { z } from 'zod';

/** Request bodies for `/auth/*`. App-internal API, so they live here, not in room-protocol. */
export const EmailStartInput = z.object({ email: z.email().max(254) });
export type EmailStartInput = z.infer<typeof EmailStartInput>;

export const EmailVerifyInput = z.object({
  email: z.email().max(254),
  code: z.string().regex(/^\d{6}$/),
  /**
   * How to deliver the session: `cookie` (web, default) sets an HttpOnly cookie; `token` returns a
   * bearer token in the body for the native shell to keep in secure storage.
   */
  delivery: z.enum(['cookie', 'token']).default('cookie'),
});
export type EmailVerifyInput = z.infer<typeof EmailVerifyInput>;

export const UpdateMeInput = z.object({ displayName: z.string().trim().min(1).max(40) });
export type UpdateMeInput = z.infer<typeof UpdateMeInput>;

/** base64url, as produced by `base64url(sha256(verifier))` or 32+ random bytes. */
const base64url = z.string().regex(/^[A-Za-z0-9_-]{43,128}$/);

export const HandoffCreateInput = z.object({ codeChallenge: base64url });
export type HandoffCreateInput = z.infer<typeof HandoffCreateInput>;

export const HandoffExchangeInput = z.object({ code: base64url, codeVerifier: base64url });
export type HandoffExchangeInput = z.infer<typeof HandoffExchangeInput>;
