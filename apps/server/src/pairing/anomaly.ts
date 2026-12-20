import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Request } from 'express';
import { sha256 } from '../auth/crypto.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { trustProxyHops } from '../http-setup.js';
import { PersonalAiGateService } from '../personal-ai-gate/personal-ai-gate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export type AnomalyRole = 'assistant' | 'owner';

export interface SourceSignals {
  ipHash: string;
  band: string;
  asn: string;
  country: string;
  region: string;
}

export interface AnomalyVerdict {
  blocked: boolean;
  reason?: 'distinct_band' | 'distinct_asn' | 'burst' | 'country_change' | 'region_asn_change';
  allowedBy?: 'owner_network_switch';
}

interface Observation extends SourceSignals {
  at: number;
}

interface LinkState {
  observations: Partial<Record<AnomalyRole, Observation[]>>;
  requests: Partial<Record<AnomalyRole, number[]>>;
  established: Partial<Record<AnomalyRole, { at: number; signals: SourceSignals }>>;
}

export const ANOMALY_WINDOW_MS = 10 * 60 * 1000;
export const BURST_WINDOW_MS = 60 * 1000;
/** More than this many requests in a 60-second window for one link+role triggers auto-block. */
export const BURST_LIMIT = 60;
const MAX_STATE = 5_000;

function header(value: unknown): string {
  return Array.isArray(value) ? String(value[0] ?? '') : typeof value === 'string' ? value : '';
}

function clean(value: string, max = 32): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_:-]/g, '')
    .slice(0, max);
}

/** Client address from the last trusted proxy hop only; untrusted forwarding headers are ignored. */
export function clientAddress(req: Request): string {
  const hops = trustProxyHops();
  const remote = req.socket?.remoteAddress ?? req.ip ?? 'unknown';
  if (hops <= 0) return remote;
  const chain = header(req.headers['x-forwarded-for'])
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const trustedIndex = chain.length - hops;
  return (trustedIndex >= 0 ? chain[trustedIndex] : chain[0]) ?? req.ip ?? remote;
}

function expandIpv6(input: string): string[] | null {
  let value = (input.split('%')[0] ?? '').toLowerCase();
  if (!value.includes(':')) return null;
  // Convert an embedded dotted IPv4 tail (e.g. ::ffff:192.0.2.1) into two hex groups.
  const lastColon = value.lastIndexOf(':');
  const tail = value.slice(lastColon + 1);
  if (tail.includes('.')) {
    const octets = tail.split('.').map((part) => Number(part));
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255))
      return null;
    const [a, b, c, d] = octets as [number, number, number, number];
    value = `${value.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = value.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const groups =
    halves.length === 2
      ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
      : left;
  if (groups.length !== 8) return null;
  const normalized: string[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    normalized.push(Number.parseInt(group, 16).toString(16));
  }
  return normalized;
}

export function bandOf(ip: string): string {
  const normalized = ip.startsWith('::ffff:') ? ip.slice('::ffff:'.length) : ip;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(normalized)) {
    const [a, b, c] = normalized.split('.');
    return `${a}.${b}.${c}.0/24`;
  }
  if (normalized.includes(':')) {
    const groups = expandIpv6(normalized);
    if (!groups) return normalized.toLowerCase() || 'unknown';
    return `${groups.slice(0, 3).join(':')}::/48`;
  }
  return normalized || 'unknown';
}

export function extractSignals(req: Request): SourceSignals {
  const ip = clientAddress(req);
  const hops = trustProxyHops();
  // Coarse network metadata is only read from a trusted proxy; never from an arbitrary client.
  const fromProxy = (keys: string[]) =>
    hops > 0 ? (keys.map((k) => header(req.headers[k])).find((v) => v.trim() !== '') ?? '') : '';
  return {
    ipHash: sha256(`ip:${ip}`).slice(0, 24),
    band: bandOf(ip),
    asn: clean(fromProxy(['x-join-asn', 'x-asn', 'cf-asn', 'x-forwarded-asn', 'x-asn-number'])),
    country: clean(
      fromProxy(['x-join-country', 'cf-ipcountry', 'x-country', 'x-geo-country', 'x-country-code']),
      2,
    ),
    region: clean(
      fromProxy(['x-join-region', 'cf-region', 'cf-region-code', 'x-region', 'x-coarse-region']),
      24,
    ),
  };
}

/**
 * Role-separated anomaly tracker (spec 035 FR-040). `assistant` covers exchange, claim, refresh,
 * summary GET, agent API and events; `owner` covers session issuance, approval, read-only,
 * disconnect, reply prepare/confirm. Only requests for the same role and same link are compared.
 * Guide GET/HEAD (/join, /llms.txt) is never passed here.
 */
@Injectable()
export class AnomalyService {
  private readonly logger = new Logger('ConnectionAnomaly');
  private readonly states = new Map<string, LinkState>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(PersonalAiGateService) private readonly gate?: PersonalAiGateService,
  ) {}

  /** Record one request and decide whether it is anomalous. Pure in-memory; no side effects. */
  observe(input: {
    linkId: string;
    role: AnomalyRole;
    signals: SourceSignals;
    now?: Date;
    /** When this request belongs to an already approved/claimed credential. */
    credential?: boolean;
  }): AnomalyVerdict {
    const now = (input.now ?? this.clock.now()).getTime();
    const key = input.linkId;
    let state = this.states.get(key);
    if (!state) {
      if (this.states.size > MAX_STATE) this.sweep(now);
      state = { observations: {}, requests: {}, established: {} };
      this.states.set(key, state);
    }
    const requests = (state.requests[input.role] ?? []).filter((t) => now - t < BURST_WINDOW_MS);
    requests.push(now);
    state.requests[input.role] = requests;
    if (requests.length > BURST_LIMIT) return { blocked: true, reason: 'burst' };

    const previous = (state.observations[input.role] ?? []).filter(
      (o) => now - o.at < ANOMALY_WINDOW_MS,
    );
    const last = previous.at(-1);
    const sig = input.signals;
    const sameCountryRegion =
      Boolean(last?.country && last?.region) &&
      last?.country === sig.country &&
      last?.region === sig.region;

    // Owner mobile-network exception is evaluated before the blocking criteria. It does not enter
    // the distinct band/ASN counts or the ASN+region criterion.
    if (input.role === 'owner' && last && sameCountryRegion && last.asn !== sig.asn) {
      // Do not include the switched network in the distinct band/ASN counts.
      state.observations.owner = [{ ...sig, at: now }];
      this.checkEstablished(state, input.role, sig, now, true);
      return { blocked: false, allowedBy: 'owner_network_switch' };
    }

    const next = [...previous, { ...sig, at: now }];
    state.observations[input.role] = next.slice(-200);
    if (input.credential) {
      const change = this.checkEstablished(state, input.role, sig, now, false);
      if (change) return change;
    }
    const bands = new Set(next.map((o) => o.band).filter((v) => v && v !== 'unknown'));
    if (bands.size >= 2) return { blocked: true, reason: 'distinct_band' };
    const asns = new Set(next.map((o) => o.asn).filter(Boolean));
    if (asns.size >= 2) return { blocked: true, reason: 'distinct_asn' };
    return { blocked: false };
  }

  hasEstablished(linkId: string, role: AnomalyRole): boolean {
    return this.states.get(linkId)?.established[role] !== undefined;
  }

  /** Remember the network baseline at approval/claim for the post-approval change rule. */
  establish(input: {
    linkId: string;
    role: AnomalyRole;
    signals: SourceSignals;
    now?: Date;
  }): void {
    const now = (input.now ?? this.clock.now()).getTime();
    let state = this.states.get(input.linkId);
    if (!state) {
      state = { observations: {}, requests: {}, established: {} };
      this.states.set(input.linkId, state);
    }
    state.established[input.role] = { at: now, signals: input.signals };
  }

  private checkEstablished(
    state: LinkState,
    role: AnomalyRole,
    sig: SourceSignals,
    now: number,
    ownerException: boolean,
  ): AnomalyVerdict | null {
    const base = state.established[role];
    if (!base || now - base.at > ANOMALY_WINDOW_MS) return null;
    if (
      base.signals.country &&
      base.signals.region &&
      sig.country &&
      sig.region &&
      base.signals.country === sig.country &&
      base.signals.region === sig.region
    ) {
      if (role === 'owner' && base.signals.asn !== sig.asn) return null;
      // Same country/region with assistant ASN change is caught by distinct_asn already.
      if (base.signals.asn !== sig.asn) return { blocked: true, reason: 'distinct_asn' };
      return null;
    }
    if (base.signals.country && sig.country && base.signals.country !== sig.country)
      return { blocked: true, reason: 'country_change' };
    if (
      base.signals.asn &&
      sig.asn &&
      base.signals.region &&
      sig.region &&
      base.signals.asn !== sig.asn &&
      base.signals.region !== sig.region
    )
      return { blocked: true, reason: 'region_asn_change' };
    if (ownerException) return null;
    return null;
  }

  /**
   * Automatically disconnect a link and its derived credentials before any data is returned,
   * alert the owner once and record a coarse reason code in the audit log.
   */
  async enforce(input: {
    linkId: string;
    ownerId: string;
    roomId?: string;
    reason: string;
    signals?: SourceSignals;
  }): Promise<void> {
    const now = this.clock.now();
    const row = await this.prisma.connectionLink.findUnique({
      where: { id: input.linkId },
      select: { id: true, userId: true, roomId: true, grantId: true, status: true },
    });
    if (!row) return;
    const already = row.status === 'revoked' || row.status === 'locked';
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.connectionLink.updateMany({
        where: { id: row.id, status: { notIn: ['revoked', 'locked'] } },
        data: {
          status: 'revoked',
          revokedAt: now,
          replyRefHash: null,
          replyExpiresAt: null,
          claimKeyHash: null,
        },
      });
      if (row.grantId) {
        await tx.agentGrant.deleteMany({ where: { id: row.grantId, userId: row.userId } });
      }
      await tx.replyPrepare.updateMany({
        where: { linkId: row.id, consumedAt: null, invalidatedAt: null },
        data: { invalidatedAt: now },
      });
      if (updated.count === 1 && !already) {
        await tx.agentConnectionEvent.create({
          data: {
            ownerId: row.userId,
            kind: 'anomaly_disconnected',
            provider: null,
            transport: 'connection_link',
            reason: input.reason,
            requestId: row.id,
            roomId: row.roomId,
          },
        });
      }
    });
    if (!already) {
      await this.gate?.emitChanged(row.userId);
      this.logger.warn(
        JSON.stringify({
          event: 'connection_link.anomaly_disconnected',
          reason: input.reason,
        }),
      );
    }
  }

  private sweep(now: number): void {
    for (const [key, state] of this.states) {
      const times = [
        ...(state.observations.assistant ?? []),
        ...(state.observations.owner ?? []),
      ].map((o) => o.at);
      if (times.every((t) => now - t >= ANOMALY_WINDOW_MS)) this.states.delete(key);
    }
  }
}
