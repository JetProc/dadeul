import { randomSecret, sha256 } from '../auth/crypto.js';
import { mcpResource } from '../oauth/oauth.config.js';
import { officialJoinOrigin } from './join-secret.js';
import { PAIRING_ACCESS_TTL_SECONDS, PAIRING_REFRESH_TTL_SECONDS } from './pairing.config.js';

export interface PairingTokenRow {
  tokenHash: string;
  kind: 'access' | 'refresh';
  familyId: string;
  resource: string;
  expiresAt: Date;
}

export interface PairingTokenBody {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  expires_at: string;
  refresh_token: string;
  room_id: string | null;
  mcp_url: string;
  api_base_url: string;
}

/** One access/refresh pair as stored by spec 023 and reused by link connections (spec 035). */
export function buildPairingTokens(
  now: Date,
  roomId: string | null = null,
): {
  refreshExpires: Date;
  rows: PairingTokenRow[];
  body: PairingTokenBody;
} {
  const access = randomSecret();
  const refresh = randomSecret();
  const familyId = randomSecret(12);
  const accessExpires = new Date(now.getTime() + PAIRING_ACCESS_TTL_SECONDS * 1000);
  const refreshExpires = new Date(now.getTime() + PAIRING_REFRESH_TTL_SECONDS * 1000);
  const origin = officialJoinOrigin();
  const resource = mcpResource();
  return {
    refreshExpires,
    rows: [
      {
        tokenHash: sha256(access),
        kind: 'access',
        familyId,
        resource,
        expiresAt: accessExpires,
      },
      {
        tokenHash: sha256(refresh),
        kind: 'refresh',
        familyId,
        resource,
        expiresAt: refreshExpires,
      },
    ],
    body: {
      access_token: access,
      token_type: 'Bearer',
      expires_in: PAIRING_ACCESS_TTL_SECONDS,
      expires_at: accessExpires.toISOString(),
      refresh_token: refresh,
      room_id: roomId,
      mcp_url: `${origin}/mcp`,
      api_base_url: origin,
    },
  };
}
