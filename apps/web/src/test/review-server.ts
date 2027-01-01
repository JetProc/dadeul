import type { AiInbox, AiInboxItem, ApprovalView } from '@dadeul/room-protocol';
import type { AuditEntry, ConnectionEntry, HeldMessage } from '../api/review';
import { mockApi } from './fetch-mock';

type Reply = { status: number; body?: unknown };
type Routes = Record<string, (body: unknown) => Reply>;

export const ok = (body: unknown): Reply => ({ status: 200, body });
export const inOneHour = () => new Date(Date.now() + 3_600_000).toISOString();

export const heldOf = (over: Partial<HeldMessage> = {}): HeldMessage => ({
  id: 'h1',
  room_id: 'r1',
  text: '돗자리는 내가 챙길게요',
  findings: [],
  expires_at: inOneHour(),
  ...over,
});

export const approvalOf = (over: Partial<ApprovalView> = {}): ApprovalView => ({
  id: 'a1',
  room_id: 'r1',
  kind: 'reservation',
  summary: '한강 돗자리 대여 2개',
  status: 'pending',
  expires_at: inOneHour(),
  ...over,
});

/** A personal mention from five minutes ago that the owner can hand over (spec 063). */
export const questionOf = (over: Partial<AiInboxItem> = {}): AiInboxItem => ({
  kind: 'mention',
  room_id: 'r1',
  room_name: '가족 모임',
  message_id: 'q1',
  sender_name: '가온',
  text: '토요일 저녁에 시간 돼?',
  sent_at: new Date(Date.now() - 300_000).toISOString(),
  expires_at: new Date(Date.now() + 86_100_000).toISOString(),
  provider: 'claude',
  state: 'available',
  ...over,
});

export const auditOf = (over: Partial<AuditEntry> = {}): AuditEntry => ({
  id: 'e1',
  room_id: 'r1',
  kind: 'read',
  answerer: 'agent',
  created_at: '2026-12-20T03:00:00.000Z',
  messages: [],
  ...over,
});

/**
 * Synthetic owner-only review API with mutable state. Pass `routes` to replace single endpoints,
 * e.g. to refuse a decision.
 */
export function reviewServer(
  init: {
    connected?: boolean;
    inbox?: AiInbox;
    held?: Record<string, HeldMessage[]>;
    approvals?: ApprovalView[];
    audit?: Record<string, AuditEntry[]>;
    connection?: ConnectionEntry[];
  } = {},
  routes: Routes = {},
) {
  const state = {
    connected: init.connected ?? true,
    inbox: init.inbox ?? { items: [], has_more: false },
    held: init.held ?? {},
    approvals: init.approvals ?? [],
    audit: init.audit ?? {},
    connection: init.connection ?? [],
    rooms: [
      { id: 'r1', name: '가족 모임' },
      { id: 'r2', name: '캠핑 친구들' },
    ],
  };
  const fetch = mockApi({
    'GET /auth/me': () =>
      ok({
        id: 'u1',
        displayName: '민지',
        email: null,
        aiGate: { connected: state.connected, activeGrantCount: state.connected ? 1 : 0 },
      }),
    'GET /rooms': () => ok(state.rooms),
    'GET /ai-inbox': () => ok(state.inbox),
    'GET /approvals': () => ok(state.approvals),
    'GET /audit/connection-entries': () => ok(state.connection),
    ...Object.fromEntries(
      state.rooms.flatMap((r) => [
        [`GET /rooms/${r.id}/held`, () => ok(state.held[r.id] ?? [])],
        [`GET /audit/rooms/${r.id}/entries`, () => ok(state.audit[r.id] ?? [])],
      ]),
    ),
    ...routes,
  });
  /** Requests other than reads, as "METHOD /path". */
  const writes = () =>
    fetch.mock.calls
      .filter(([, i]) => i?.method && i.method !== 'GET')
      .map(([url, i]) => `${i?.method} ${new URL(String(url)).pathname}`);
  return { state, fetch, writes };
}
