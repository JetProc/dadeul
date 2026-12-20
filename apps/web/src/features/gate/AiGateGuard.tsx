import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useMe } from '../../api/auth';
import { apiFetch } from '../../api/http';
import { Notice } from '../../components/Notice';
import { AI_GATE_ONBOARDING_PATH, isAiGateAllowedPath } from './allowlist';
import { useRoomAiGate } from './use-room-ai-gate';

/**
 * Sends a signed-in user with no connected AI and no rooms to onboarding (FR-015/FR-018).
 * Allowlisted paths and users who already belong to a room are never redirected.
 */
export function AiGateGuard({ children }: { children: ReactNode }) {
  const location = useLocation();
  const roomMatch = /^\/rooms\/([^/]+)(?:\/|$)/.exec(location.pathname);
  let currentRoomId: string | undefined;
  if (roomMatch?.[1]) {
    try {
      currentRoomId = decodeURIComponent(roomMatch[1]);
    } catch {
      currentRoomId = roomMatch[1];
    }
  }
  const { connected, reviewExemptRoomIds } = useRoomAiGate(currentRoomId);
  const { data: me, isPending } = useMe();
  const allowed = isAiGateAllowedPath(location.pathname);
  const exempt = currentRoomId !== undefined && reviewExemptRoomIds.includes(currentRoomId);
  const needsRooms = !allowed && !exempt && connected === false && Boolean(me?.displayName);

  const rooms = useQuery({
    queryKey: ['ai-gate', 'rooms'],
    queryFn: () => apiFetch<{ id: string }[]>('/rooms'),
    enabled: needsRooms,
    staleTime: 0,
    retry: false,
  });

  if (allowed) return children;
  if (isPending) {
    return (
      <div className="h-full">
        <Notice loading title="로그인 상태를 확인하는 중이에요" />
      </div>
    );
  }
  if (!needsRooms) return children;
  if (rooms.isPending) {
    return (
      <div className="h-full">
        <Notice loading title="연결 상태를 확인하는 중이에요" />
      </div>
    );
  }
  if (rooms.isError) {
    return (
      <div className="h-full">
        <Notice
          role="alert"
          title="연결 상태를 확인하지 못했어요"
          body="잠시 후 다시 시도해 주세요."
          action={{ label: '다시 시도', onClick: () => void rooms.refetch() }}
        />
      </div>
    );
  }
  if (rooms.data.length === 0) return <Navigate to={AI_GATE_ONBOARDING_PATH} replace />;
  return children;
}
