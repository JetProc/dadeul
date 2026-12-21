import { z } from 'zod';

/** Request bodies for `/auth/*`. App-internal API, so they live here, not in room-protocol. */
export const MigrationStartInput = z.object({ email: z.email().max(254) });
export type MigrationStartInput = z.infer<typeof MigrationStartInput>;

export const MigrationVerifyInput = z.object({
  email: z.email().max(254),
  code: z.string().regex(/^\d{6}$/),
});
export type MigrationVerifyInput = z.infer<typeof MigrationVerifyInput>;

export const UpdateMeInput = z
  .object({
    displayName: z.string().trim().min(1).max(40).optional(),
    avatarColor: z.number().int().min(1).max(8).optional(),
  })
  .refine((v) => v.displayName !== undefined || v.avatarColor !== undefined, {
    message: 'displayName or avatarColor is required',
  });
export type UpdateMeInput = z.infer<typeof UpdateMeInput>;

/** base64url, as produced by `base64url(sha256(verifier))` or 32+ random bytes. */
const base64url = z.string().regex(/^[A-Za-z0-9_-]{43,128}$/);

export const HandoffCreateInput = z.object({ codeChallenge: base64url });
export type HandoffCreateInput = z.infer<typeof HandoffCreateInput>;

export const HandoffExchangeInput = z.object({ code: base64url, codeVerifier: base64url });
export type HandoffExchangeInput = z.infer<typeof HandoffExchangeInput>;
