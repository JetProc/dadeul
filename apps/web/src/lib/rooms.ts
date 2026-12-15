import { useQuery } from '@tanstack/react-query';

export interface RoomSummary {
  id: string;
  name: string;
  lastMessage?: string;
  memberCount: number;
}

/**
 * Rooms the signed-in user belongs to.
 * TODO(M1): fetch from the room server once rooms and auth exist.
 */
export async function fetchRooms(): Promise<RoomSummary[]> {
  return [];
}

export function useRooms() {
  return useQuery({ queryKey: ['rooms'], queryFn: fetchRooms });
}
