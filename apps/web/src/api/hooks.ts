import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { RoomTimeline, type TimelineState } from './chat-sync';
import { useRoomApi } from './context';
import type { RoomApi } from './room-api';
import type { Room, RoomSummary } from './types';

/** Every chat query key starts with the session scope (`RoomApi.scope`). */
export const queryKeys = {
  currentUser: (scope: readonly unknown[]) => [...scope, 'current-user'] as const,
  rooms: (scope: readonly unknown[]) => [...scope, 'rooms'] as const,
  room: (scope: readonly unknown[], roomId: string) => [...scope, 'room', roomId] as const,
};

export function useCurrentUser() {
  const api = useRoomApi();
  return useQuery({
    queryKey: queryKeys.currentUser(api.scope),
    queryFn: () => api.getCurrentUser(),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * Rooms the signed-in user belongs to, most recently active first. Read again whenever the screen
 * comes back into view, so a room left on another device disappears.
 */
export function useRooms() {
  const api = useRoomApi();
  return useQuery({
    queryKey: queryKeys.rooms(api.scope),
    queryFn: () => api.listRooms(),
    staleTime: 0,
  });
}

function roomQuery(api: RoomApi, roomId: string) {
  return {
    queryKey: queryKeys.room(api.scope, roomId),
    queryFn: () => api.getRoom(roomId),
    staleTime: 0,
  };
}

/** Room detail. Also the permission check: read again on focus to notice a leave elsewhere. */
export function useRoom(roomId: string, enabled = true) {
  const api = useRoomApi();
  return useQuery({ ...roomQuery(api, roomId), enabled });
}

/** Drop everything cached about a room the user can no longer read. */
export function forgetRoom(queryClient: QueryClient, api: RoomApi, roomId: string): void {
  const key = queryKeys.room(api.scope, roomId);
  void queryClient.cancelQueries({ queryKey: key });
  queryClient.removeQueries({ queryKey: key });
  queryClient.setQueryData<RoomSummary[]>(queryKeys.rooms(api.scope), (rooms) =>
    rooms?.filter((room) => room.id !== roomId),
  );
  void queryClient.invalidateQueries({ queryKey: queryKeys.rooms(api.scope) });
}

/** Read the room detail again now (not from cache). */
export function recheckRoom(queryClient: QueryClient, api: RoomApi, roomId: string) {
  return queryClient.fetchQuery({ ...roomQuery(api, roomId), retry: false });
}

/**
 * Keep the room list current for the whole session: any new message in any of the user's rooms,
 * and every (re)connection, reads the list again. Messages never add rooms by themselves.
 */
export function useLiveRoomList(): void {
  const api = useRoomApi();
  const queryClient = useQueryClient();
  useEffect(() => {
    const refresh = () =>
      void queryClient.invalidateQueries({ queryKey: queryKeys.rooms(api.scope) });
    let readyCount = api.connection.getState().readyCount;
    const offMessages = api.subscribeToAll(refresh);
    // N11: a join or leave changes the open room's member count and the list's previews.
    const offMembers = api.subscribeRoomMembers?.(({ room_id }) => {
      refresh();
      void queryClient.invalidateQueries({ queryKey: queryKeys.room(api.scope, room_id) });
    });
    const offConnection = api.connection.subscribe((state) => {
      if (state.readyCount !== readyCount) {
        readyCount = state.readyCount;
        refresh();
      }
    });
    return () => {
      offMessages();
      offMembers?.();
      offConnection();
    };
  }, [api, queryClient]);
}

export function useConnection() {
  const api = useRoomApi();
  return useSyncExternalStore(api.connection.subscribe, api.connection.getState);
}

const idleTimeline: TimelineState = { status: 'loading', recovery: 'idle', messages: [] };
const noTimeline = {
  timeline: null,
  subscribe: () => () => {},
  getState: () => idleTimeline,
};

/**
 * Messages in a room for this screen. Listens first, checks access with the room detail, then
 * reads the newest page. Leaving the screen stops listening and drops the room's cache, so late
 * replies and messages are not applied to the next room.
 */
export function useRoomTimeline(roomId: string, enabled = true) {
  const api = useRoomApi();
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState<{
    timeline: RoomTimeline | null;
    subscribe: (listener: () => void) => () => void;
    getState: () => TimelineState;
  }>(noTimeline);

  useEffect(() => {
    if (!enabled) return;
    const timeline = new RoomTimeline({
      subscribe: (onMessage) => api.subscribeToRoom(roomId, onMessage),
      connection: api.connection,
      verify: async () => {
        await recheckRoom(queryClient, api, roomId);
      },
      loadPage: (page) => api.listMessages(roomId, page),
    });
    timeline.start();
    setCurrent({ timeline, subscribe: timeline.subscribe, getState: timeline.getState });
    return () => {
      timeline.dispose();
      setCurrent(noTimeline);
      const key = queryKeys.room(api.scope, roomId);
      void queryClient.cancelQueries({ queryKey: key });
      queryClient.removeQueries({ queryKey: key });
    };
  }, [api, queryClient, roomId, enabled]);

  const state = useSyncExternalStore(current.subscribe, current.getState);
  return { ...state, timeline: current.timeline };
}

/**
 * Create a room or join one by invite code (spec 020). On success the room is cached and the room
 * list is read again; the invite code itself is never cached.
 */
export function useEnterRoom() {
  const api = useRoomApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { kind: 'create'; name: string } | { kind: 'join'; code: string }) =>
      input.kind === 'create' ? api.createRoom(input.name) : api.joinRoom(input.code),
    onSuccess: (room: Room) => {
      queryClient.setQueryData(queryKeys.room(api.scope, room.id), room);
      void queryClient.invalidateQueries({ queryKey: queryKeys.rooms(api.scope) });
    },
  });
}
