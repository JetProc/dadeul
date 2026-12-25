import type { ApprovalView } from '@dadeul/room-protocol';
import { useQueries, useQuery } from '@tanstack/react-query';
import { ApiError, apiFetch } from './http';

/** Why the server held or masked a message: labels only, never the matched value. */
export interface ReviewFinding {
  kind: string;
  label: string;
}

/** One of the owner's held messages (spec 011). */
export interface HeldMessage {
  id: string;
  room_id: string;
  text: string;
  findings: ReviewFinding[];
  expires_at: string;
}

/** One entry of the owner's room audit record (spec 018). */
export interface AuditEntry {
  id: string;
  room_id: string;
  kind: string;
  answerer: string;
  created_at: string;
  messages: ({ id: string; deleted: false; text: string } | { id: string; deleted: true })[];
  findings?: ReviewFinding[];
  request_ids?: string[];
  action?: string;
  rule?: string;
  stage?: string;
  /** Names and levels of the owner's own items a `context.read` gave (spec 041 US7.8). */
  own_context?: { item: string; level: string }[];
  memory_count?: number;
}

/** One entry of the owner's AI connection record (spec 023 FR-018). */
export interface ConnectionEntry {
  id: string;
  kind: string;
  createdAt: string;
  room_id?: string | null;
  message?: string;
}

export interface ReviewRoom {
  id: string;
  name: string;
}

const enc = encodeURIComponent;

export const reviewKeys = {
  all: (owner: string) => ['review', owner] as const,
  rooms: (owner: string) => ['review', owner, 'rooms'] as const,
  approvals: (owner: string) => ['review', owner, 'approvals'] as const,
  held: (owner: string, roomId: string) => ['review', owner, 'held', roomId] as const,
  history: (owner: string, source: string) => ['review', owner, 'history', source] as const,
};

export const fetchHeld = (roomId: string) => apiFetch<HeldMessage[]>(`/rooms/${enc(roomId)}/held`);
export const fetchApprovals = () => apiFetch<ApprovalView[]>('/approvals');

export type HeldDecision = { action: 'approve' | 'reject' } | { action: 'revise'; text: string };

/**
 * Post, revise or reject one hold. Resolves with the labels of what the server masked while
 * posting; empty when it posted the text unchanged or posted nothing.
 */
export async function decideHeld(held: HeldMessage, decision: HeldDecision): Promise<string[]> {
  const posted = await apiFetch<{ protection_labels?: string[] } | undefined>(
    `/rooms/${enc(held.room_id)}/held/${enc(held.id)}/${decision.action}`,
    {
      method: 'POST',
      ...(decision.action === 'revise' ? { body: { text: decision.text } } : {}),
    },
  );
  return posted?.protection_labels ?? [];
}

/** Decide exactly the approval that was on screen; a changed summary has another id (spec 045). */
export function decideApproval(id: string, approve: boolean): Promise<ApprovalView> {
  return apiFetch(`/approvals/${enc(id)}/${approve ? 'approve' : 'reject'}`, { method: 'POST' });
}

/** Everything waiting for the owner. Holds are read per room, so one room can fail alone. */
export function usePendingReview(owner: string) {
  const rooms = useQuery({
    queryKey: reviewKeys.rooms(owner),
    queryFn: () => apiFetch<ReviewRoom[]>('/rooms'),
    staleTime: 0,
    gcTime: 0,
  });
  const approvals = useQuery({
    queryKey: reviewKeys.approvals(owner),
    queryFn: fetchApprovals,
    staleTime: 0,
    gcTime: 0,
  });
  const held = useQueries({
    queries: (rooms.data ?? []).map((room) => ({
      queryKey: reviewKeys.held(owner, room.id),
      queryFn: () => fetchHeld(room.id),
      staleTime: 0,
      gcTime: 0,
    })),
  });
  return { rooms, approvals, held };
}

/** `connection` for AI connection entries, otherwise a room id prefixed with `room:`. */
export type HistorySource = 'connection' | `room:${string}`;

const historyPath = (source: HistorySource) =>
  source === 'connection'
    ? '/audit/connection-entries'
    : `/audit/rooms/${enc(source.slice('room:'.length))}/entries`;

export function useHistoryEntries(owner: string, source: HistorySource) {
  return useQuery({
    queryKey: reviewKeys.history(owner, source),
    queryFn: () => apiFetch<(AuditEntry | ConnectionEntry)[]>(historyPath(source)),
    staleTime: 0,
    gcTime: 0,
  });
}

/** Delete one entry, or all entries of the source without `entryId`. */
export async function deleteHistory(source: HistorySource, entryId?: string): Promise<void> {
  if (entryId === undefined) return apiFetch(historyPath(source), { method: 'DELETE' });
  const base = source === 'connection' ? '/audit/connection-entries' : '/audit/entries';
  try {
    await apiFetch(`${base}/${enc(entryId)}`, { method: 'DELETE' });
  } catch (error) {
    // Already gone, e.g. deleted on another device or past retention.
    if (!(error instanceof ApiError && error.status === 404)) throw error;
  }
}
