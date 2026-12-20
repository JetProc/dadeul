import { describe, expect, it } from 'vitest';
import {
  connectionStateOf,
  type GateGrant,
  type GateLink,
  type GateToken,
  isActivePersonalAiConnection,
} from './personal-ai-gate.service.js';

const now = new Date('2026-12-21T00:00:00.000Z');
const future = new Date(now.getTime() + 60_000);
const past = new Date(now.getTime() - 1);

function grant(
  transport: GateGrant['transport'],
  pairingRefreshExpiresAt: Date | null = future,
): GateGrant {
  return { id: 'g1', transport, pairingRefreshExpiresAt };
}

function token(overrides: Partial<GateToken> = {}): GateToken {
  return {
    kind: 'access',
    revokedAt: null,
    expiresAt: future,
    pairingState: null,
    ...overrides,
  };
}

const noLinks: GateLink[] = [];

describe('isActivePersonalAiConnection (spec 046 FR-001/FR-002)', () => {
  it.each(['mcp_oauth', 'pairing_code', 'connection_link'] as const)(
    'accepts a live access token for %s',
    (transport) => {
      expect(isActivePersonalAiConnection(grant(transport), [token()], noLinks, now)).toBe(true);
    },
  );

  it('treats expiresAt == now as expired', () => {
    expect(
      isActivePersonalAiConnection(grant('mcp_oauth'), [token({ expiresAt: now })], noLinks, now),
    ).toBe(false);
  });

  it('accepts a live refresh token when the access token is expired', () => {
    const tokens = [
      token({ expiresAt: past }),
      token({ kind: 'refresh', pairingState: 'pending' }),
    ];
    expect(isActivePersonalAiConnection(grant('mcp_oauth'), tokens, noLinks, now)).toBe(true);
    expect(isActivePersonalAiConnection(grant('pairing_code'), tokens, noLinks, now)).toBe(true);
  });

  it('requires a live pairingRefreshExpiresAt for pairing_code and connection_link refresh', () => {
    const tokens = [token({ kind: 'refresh' })];
    expect(isActivePersonalAiConnection(grant('pairing_code', null), tokens, noLinks, now)).toBe(
      false,
    );
    expect(isActivePersonalAiConnection(grant('connection_link', past), tokens, noLinks, now)).toBe(
      false,
    );
    expect(isActivePersonalAiConnection(grant('connection_link', now), tokens, noLinks, now)).toBe(
      false,
    );
    expect(
      isActivePersonalAiConnection(grant('connection_link', future), tokens, noLinks, now),
    ).toBe(true);
  });

  it('rejects revoked, superseded, expired refresh and blocked links', () => {
    expect(
      isActivePersonalAiConnection(grant('mcp_oauth'), [token({ revokedAt: now })], noLinks, now),
    ).toBe(false);
    expect(
      isActivePersonalAiConnection(
        grant('mcp_oauth'),
        [token({ kind: 'refresh', pairingState: 'superseded' })],
        noLinks,
        now,
      ),
    ).toBe(false);
    expect(
      isActivePersonalAiConnection(
        grant('mcp_oauth'),
        [token({ kind: 'refresh', expiresAt: now })],
        noLinks,
        now,
      ),
    ).toBe(false);
    for (const link of [
      { status: 'revoked', revokedAt: null },
      { status: 'locked', revokedAt: null },
      { status: 'full_claimed', revokedAt: now },
    ]) {
      expect(isActivePersonalAiConnection(grant('connection_link'), [token()], [link], now)).toBe(
        false,
      );
    }
  });

  it('ignores rotated history when the current pair expired naturally', () => {
    const tokens = [
      token({ expiresAt: past, revokedAt: past }),
      token({ kind: 'refresh', expiresAt: past, revokedAt: past }),
      token({ expiresAt: past }),
      token({ kind: 'refresh', expiresAt: past }),
    ];
    expect(connectionStateOf(grant('pairing_code'), tokens, noLinks, now)).toEqual({
      active: false,
      status: 'expired',
    });
  });

  it('derives active, expired and revoked status without deleting rows', () => {
    expect(connectionStateOf(grant('mcp_oauth'), [token()], noLinks, now)).toEqual({
      active: true,
      status: 'active',
    });
    expect(
      connectionStateOf(grant('pairing_code', null), [token({ expiresAt: past })], noLinks, now),
    ).toEqual({ active: false, status: 'expired' });
    expect(
      connectionStateOf(
        grant('pairing_code'),
        [token({ kind: 'refresh', pairingState: 'superseded' })],
        noLinks,
        now,
      ),
    ).toEqual({ active: false, status: 'revoked' });
    expect(
      connectionStateOf(
        grant('connection_link'),
        [token()],
        [{ status: 'revoked', revokedAt: now }],
        now,
      ),
    ).toEqual({ active: false, status: 'revoked' });
  });
});
