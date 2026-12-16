import { QueryClient } from '@tanstack/react-query';
import { RoomAccessError, SessionEndedError } from '../api/room-api';

/** Retry a failed read once, but never a refusal or an ended session. */
export function retryTransient(failureCount: number, error: unknown): boolean {
  if (error instanceof RoomAccessError || error instanceof SessionEndedError) return false;
  return failureCount < 1;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, retry: retryTransient },
    },
  });
}
