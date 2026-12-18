import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet } from 'react-router';
import { RoomApiProvider, useConnection, useLiveRoomList } from '../api';
import { fetchMe, meQueryKey, useMe } from '../api/auth';
import { createLiveRoomApi, type LiveRoomApi } from '../api/live-room-api';
import { type SessionCheck, SessionCheckContext } from '../api/session-check';
import { Notice } from '../components/Notice';

let nextSerial = 0;

/**
 * Chat screens for the signed-in user. One room server session (REST + one socket) per account;
 * signing out or switching accounts disposes it and drops its cache.
 */
export function RoomLayout() {
  const { data: me } = useMe();
  const queryClient = useQueryClient();
  const [api, setApi] = useState<LiveRoomApi | null>(null);
  const userId = me?.id;
  const name = me?.displayName;

  useEffect(() => {
    if (!userId || !name) return;
    const live = createLiveRoomApi({
      user: { id: userId, name },
      serial: ++nextSerial,
      onSessionEnded: () => void queryClient.invalidateQueries({ queryKey: meQueryKey }),
    });
    setApi(live);
    return () => {
      live.dispose();
      void queryClient.cancelQueries({ queryKey: live.scope });
      queryClient.removeQueries({ queryKey: live.scope });
      setApi(null);
    };
  }, [userId, name, queryClient]);

  if (!api)
    return (
      <div className="felt-screen h-full">
        <Notice loading title="연결을 준비하는 중이에요" />
      </div>
    );
  return (
    <RoomApiProvider api={api}>
      <ChatSession />
    </RoomApiProvider>
  );
}

function ChatSession() {
  useLiveRoomList();
  const connection = useConnection();
  const queryClient = useQueryClient();
  const [check, setCheck] = useState<SessionCheck>('idle');
  const run = useRef(0);

  const runCheck = useCallback(async () => {
    const id = ++run.current;
    setCheck('checking');
    try {
      const me = await queryClient.fetchQuery({
        queryKey: meQueryKey,
        queryFn: fetchMe,
        staleTime: 0,
      });
      // Null: the session ended. RequireAuth sends the user to sign-in and this layout unmounts.
      if (id === run.current && me) setCheck('ok');
    } catch {
      if (id === run.current) setCheck('failed');
    }
  }, [queryClient]);

  useEffect(() => {
    if (connection.status === 'stopped') void runCheck();
    else {
      run.current++;
      setCheck('idle');
    }
  }, [connection.status, runCheck]);

  const value = useMemo(() => ({ check, retry: () => void runCheck() }), [check, runCheck]);

  if (check === 'failed') {
    return (
      <div className="felt-screen h-full">
        <Notice
          role="alert"
          title="연결 상태를 확인하지 못했어요"
          body="네트워크를 확인한 뒤 다시 시도해 주세요."
          action={{ label: '다시 시도', onClick: value.retry }}
        />
      </div>
    );
  }
  return (
    <SessionCheckContext.Provider value={value}>
      <Outlet />
    </SessionCheckContext.Provider>
  );
}
