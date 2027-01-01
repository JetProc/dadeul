import { type AiInbox, MentionAllHandoffEvent } from '@dadeul/room-protocol';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { subscribeAiConnectionChanged } from './ai-events';
import { acquireChatSocket } from './chat-socket';
import { apiFetch } from './http';

const POLL_MS = 10_000;

export const aiInboxKey = (owner: string) => ['ai-inbox', owner] as const;

/**
 * Questions from every room the owner can hand to their AI (spec 063). Kept only while a screen
 * shows it. `live` also reads again on the owner's own events, at the next deadline and every ten
 * seconds: answers, holds and removals have no event (FR-012).
 */
export function useAiInbox(owner: string, live = false) {
  const query = useQuery({
    queryKey: aiInboxKey(owner),
    queryFn: ({ signal }) => apiFetch<AiInbox>('/ai-inbox', { signal }),
    staleTime: 0,
    gcTime: 0,
    refetchInterval: live ? POLL_MS : false,
  });
  const refetch = useRef(query.refetch);
  refetch.current = query.refetch;

  useEffect(() => {
    if (!live) return;
    const read = () => void refetch.current();
    const chat = acquireChatSocket();
    chat.socket.on(MentionAllHandoffEvent, read);
    const offReady = chat.subscribeReady(read);
    const offConnection = subscribeAiConnectionChanged(read);
    return () => {
      chat.socket.off(MentionAllHandoffEvent, read);
      offReady();
      offConnection();
      chat.release();
    };
  }, [live]);

  const next = query.data?.items
    .map((item) => Date.parse(item.expires_at))
    .filter((at) => at > Date.now())
    .reduce((a, b) => Math.min(a, b), Number.POSITIVE_INFINITY);
  useEffect(() => {
    if (!live || next === undefined || !Number.isFinite(next)) return;
    const timer = setTimeout(() => void refetch.current(), next - Date.now() + 500);
    return () => clearTimeout(timer);
  }, [live, next]);

  return query;
}

const mark = (messageId: string, action: 'handoff' | 'dismiss') =>
  apiFetch<void>(`/ai-inbox/${encodeURIComponent(messageId)}/${action}`, {
    method: 'POST',
    keepalive: true,
  });

/** Record that the owner pressed the handoff. Opening the AI app never waits for this (FR-010). */
export const recordHandoff = (messageId: string) => mark(messageId, 'handoff');

/** Take a personal mention off the owner's list on every device (FR-015). */
export const dismissQuestion = (messageId: string) => mark(messageId, 'dismiss');
