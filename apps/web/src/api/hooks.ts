import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useRoomApi } from './context';
import type { Message, SendMessageInput } from './types';

export const queryKeys = {
  currentUser: ['current-user'] as const,
  rooms: ['rooms'] as const,
  room: (roomId: string) => ['rooms', roomId] as const,
  messages: (roomId: string) => ['rooms', roomId, 'messages'] as const,
};

export function useCurrentUser() {
  const api = useRoomApi();
  return useQuery({ queryKey: queryKeys.currentUser, queryFn: () => api.getCurrentUser() });
}

/** Rooms the signed-in user belongs to. */
export function useRooms() {
  const api = useRoomApi();
  return useQuery({ queryKey: queryKeys.rooms, queryFn: () => api.listRooms() });
}

export function useRoom(roomId: string) {
  const api = useRoomApi();
  return useQuery({ queryKey: queryKeys.room(roomId), queryFn: () => api.getRoom(roomId) });
}

function appendMessage(list: Message[] = [], message: Message): Message[] {
  return list.some((m) => m.id === message.id) ? list : [...list, message];
}

/** Messages in a room, oldest first, kept live through `subscribeToRoom`. */
export function useMessages(roomId: string) {
  const api = useRoomApi();
  const queryClient = useQueryClient();

  useEffect(
    () =>
      api.subscribeToRoom(roomId, (message) => {
        queryClient.setQueryData<Message[]>(queryKeys.messages(roomId), (list) =>
          appendMessage(list, message),
        );
        void queryClient.invalidateQueries({ queryKey: queryKeys.rooms, exact: true });
      }),
    [api, queryClient, roomId],
  );

  return useQuery({
    queryKey: queryKeys.messages(roomId),
    queryFn: () => api.listMessages(roomId),
    // A snapshot can finish after live messages or send acknowledgements reached the cache.
    structuralSharing: (cached, snapshot) => {
      if (cached === snapshot) return cached;
      const messages = new Map<string, Message>();
      for (const message of snapshot as Message[]) messages.set(message.id, message);
      for (const message of (cached as Message[] | undefined) ?? []) {
        if (!messages.has(message.id)) messages.set(message.id, message);
      }
      return [...messages.values()];
    },
  });
}

export function useSendMessage() {
  const api = useRoomApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SendMessageInput) => api.sendMessage(input),
    onSuccess: (message, { roomId }) => {
      queryClient.setQueryData<Message[]>(queryKeys.messages(roomId), (list) =>
        appendMessage(list, message),
      );
    },
  });
}
