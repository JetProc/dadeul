import { createPublicKey, verify } from 'node:crypto';
import { z } from 'zod';

/** Only server-selected diagnostic strings may reach the log. */
export class AssertionFailure extends Error {}

export interface AssertionInput {
  assertion?: string | undefined;
  assertionType?: string | undefined;
}
const headerSchema = z.object({
  alg: z.literal('RS256'),
  kid: z.string().min(1),
  crit: z.never().optional(),
});
const claimsSchema = z.object({
  iss: z.string(),
  sub: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number().int(),
  nbf: z.number().int().optional(),
  iat: z.number().int().optional(),
  jti: z.string().min(1),
});
const keySchema = z.object({
  kid: z.string(),
  kty: z.literal('RSA'),
  n: z.string(),
  e: z.string(),
  alg: z.literal('RS256').optional(),
  use: z.literal('sig').optional(),
  key_ops: z.array(z.string()).optional(),
});

export async function verifyAssertion(
  input: AssertionInput,
  clientId: string,
  issuer: string,
  now: Date,
  loadKeys: () => Promise<unknown>,
) {
  if (!input.assertion) throw new AssertionFailure('missing_assertion');
  if (input.assertionType !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer')
    throw new AssertionFailure('bad_assertion_type');
  if (input.assertion.length > 16384) throw new AssertionFailure('oversize');
  const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(input.assertion);
  const [, header, payload, signature] = match ?? [];
  if (!header || !payload || !signature) throw new AssertionFailure('bad_format');
  const decode = (segment: string) =>
    JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  const parsedHeader = headerSchema.safeParse(decode(header));
  if (!parsedHeader.success) {
    const field = parsedHeader.error.issues[0]?.path[0];
    throw new AssertionFailure(
      field === 'alg' ? 'bad_alg' : field === 'kid' ? 'missing_kid' : 'bad_header',
    );
  }
  const { kid } = parsedHeader.data;
  const parsed = claimsSchema.safeParse(decode(payload));
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    throw new AssertionFailure(field === 'jti' ? 'bad_jti' : 'bad_claims');
  }
  const claims = parsed.data;
  const seconds = Math.floor(now.getTime() / 1000);
  const audiences = [claims.aud].flat();
  if (claims.iss !== clientId) throw new AssertionFailure('bad_iss');
  if (claims.sub !== clientId) throw new AssertionFailure('bad_sub');
  if (!audiences.some((a) => a === issuer || a === issuer + '/oauth/token')) {
    const received = audiences
      .map((a) =>
        [issuer + '/', issuer + '/mcp', clientId].includes(a)
          ? a === clientId
            ? 'client_id'
            : a
          : 'other',
      )
      .slice(0, 3);
    throw new AssertionFailure(
      'bad_aud expected=' +
        issuer +
        ' or ' +
        issuer +
        '/oauth/token received=' +
        received.join(','),
    );
  }
  if (claims.exp <= seconds) throw new AssertionFailure('expired');
  if (claims.exp > seconds + 600) throw new AssertionFailure('exp_too_far');
  if ((claims.nbf ?? 0) > seconds || (claims.iat ?? 0) > seconds)
    throw new AssertionFailure('not_yet_valid');
  const document = await loadKeys().catch(() => {
    throw new AssertionFailure('jwks_fetch_failed');
  });
  const jwks = z.object({ keys: z.array(z.unknown()) }).safeParse(document);
  if (!jwks.success) throw new AssertionFailure('bad_jwks');
  const { keys } = jwks.data;
  const candidates = keys
    .map((key) => keySchema.safeParse(key))
    .flatMap((result) =>
      result.success &&
      result.data.kid === kid &&
      (!result.data.key_ops || result.data.key_ops.includes('verify'))
        ? [result.data]
        : [],
    );
  const [candidate] = candidates;
  if (!candidate || candidates.length !== 1)
    throw new AssertionFailure('kid_not_found_or_ambiguous');
  const key = createPublicKey({ key: candidate, format: 'jwk' });
  if (
    (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
    !verify(
      'RSA-SHA256',
      Buffer.from(header + '.' + payload),
      key,
      Buffer.from(signature, 'base64url'),
    )
  )
    throw new AssertionFailure('bad_signature');
  return claims;
}
