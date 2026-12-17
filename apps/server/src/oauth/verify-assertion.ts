import { z } from 'zod';
import { decodeJwt, verifyWithJwks } from './signed-jwt.js';

/** Only server-selected diagnostic strings may reach the log. */
export class AssertionFailure extends Error {}

export interface AssertionInput {
  assertion?: string | undefined;
  assertionType?: string | undefined;
}
const claimsSchema = z.object({
  iss: z.string(),
  sub: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number().int(),
  nbf: z.number().int().optional(),
  iat: z.number().int().optional(),
  jti: z.string().min(1),
});

export async function verifyAssertion(
  input: AssertionInput,
  clientId: string,
  issuer: string,
  now: Date,
  loadKeys: () => Promise<unknown>,
  options: { poppyRequired?: boolean; registeredAlgorithm?: string | null | undefined } = {},
) {
  if (!input.assertion) throw new AssertionFailure('missing_assertion');
  if (input.assertionType !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer')
    throw new AssertionFailure('bad_assertion_type');

  const jwt = decodeJwt(input.assertion, 16384);
  const { alg, typ, poppy_dlg } = jwt.header;
  const poppy = alg !== 'RS256';
  if (
    (options.poppyRequired && !poppy) ||
    (!poppy && jwt.header.kid === undefined) ||
    (options.registeredAlgorithm && alg !== options.registeredAlgorithm) ||
    typ === 'poppy-session+jwt' ||
    typ === 'poppy-delegation+jwt' ||
    poppy_dlg !== undefined
  )
    throw new AssertionFailure('bad_header');

  const parsed = claimsSchema.safeParse(jwt.claims);
  if (!parsed.success) throw new AssertionFailure('bad_claims');
  const claims = parsed.data;
  const seconds = Math.floor(now.getTime() / 1000);
  if (claims.iss !== clientId || claims.sub !== clientId) throw new AssertionFailure('bad_client');
  // Existing RS256 MCP clients may address the token endpoint or use an array.
  const audienceMatches = poppy
    ? claims.aud === issuer
    : [claims.aud].flat().some((aud) => aud === issuer || aud === `${issuer}/oauth/token`);
  if (!audienceMatches) throw new AssertionFailure('bad_aud');
  if (claims.exp <= seconds) throw new AssertionFailure('expired');
  if ((claims.nbf ?? 0) > seconds || (claims.iat ?? 0) > seconds)
    throw new AssertionFailure('not_yet_valid');
  if (
    poppy
      ? claims.iat === undefined || claims.exp <= claims.iat || claims.exp - claims.iat > 300
      : claims.exp > seconds + 600
  )
    throw new AssertionFailure('bad_lifetime');

  const document = await loadKeys().catch(() => {
    throw new AssertionFailure('jwks_fetch_failed');
  });
  if (!verifyWithJwks(jwt, document)) throw new AssertionFailure('bad_signature');
  return { jti: claims.jti, exp: claims.exp, poppy };
}

/** An unverified lookup hint. Revocation still authenticates against the registered keys. */
export function poppyAssertionClientId(assertion: string | undefined): string | undefined {
  if (!assertion) return undefined;
  try {
    const jwt = decodeJwt(assertion, 16384);
    if (jwt.header.alg === 'RS256') return undefined;
    return z.object({ iss: z.string() }).parse(jwt.claims).iss;
  } catch {
    return undefined;
  }
}
