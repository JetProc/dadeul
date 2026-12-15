import { createContext, type ReactNode, useContext } from 'react';
import type { RoomApi } from './room-api';

const RoomApiContext = createContext<RoomApi | null>(null);

export function RoomApiProvider({ api, children }: { api: RoomApi; children: ReactNode }) {
  return <RoomApiContext.Provider value={api}>{children}</RoomApiContext.Provider>;
}

export function useRoomApi(): RoomApi {
  const api = useContext(RoomApiContext);
  if (!api) throw new Error('useRoomApi must be used inside <RoomApiProvider>');
  return api;
}
