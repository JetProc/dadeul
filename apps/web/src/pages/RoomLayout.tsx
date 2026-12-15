import { useState } from 'react';
import { Outlet } from 'react-router';
import { createMockRoomApi, RoomApiProvider } from '../api';

export function RoomLayout() {
  // TODO(#1, #2): replace the mock once the room server client implements RoomApi.
  const [roomApi] = useState(createMockRoomApi);
  return (
    <RoomApiProvider api={roomApi}>
      <Outlet />
    </RoomApiProvider>
  );
}
