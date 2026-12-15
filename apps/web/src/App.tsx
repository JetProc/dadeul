import { QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { RouterProvider } from 'react-router';
import { createMockRoomApi, RoomApiProvider } from './api';
import { createQueryClient } from './lib/query-client';
import { createRouter } from './router';

export function App() {
  const [queryClient] = useState(createQueryClient);
  const [router] = useState(createRouter);
  // TODO(#1, #2): replace the mock with the room server client once it implements RoomApi.
  const [roomApi] = useState(createMockRoomApi);

  return (
    <RoomApiProvider api={roomApi}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </RoomApiProvider>
  );
}
