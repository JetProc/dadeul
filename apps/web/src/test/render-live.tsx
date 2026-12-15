import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { RoomApiProvider, useLiveRoomList } from '../api';
import { createLiveRoomApi } from '../api/live-room-api';
import { chatRoutes } from '../router';
import type { FakeChatServer } from './chat-socket';

let serial = 1000;

function LiveList({ children }: { children?: ReactNode }) {
  useLiveRoomList();
  return children ?? <Outlet />;
}

/**
 * Render the chat routes for one synthetic user against the fake server: the real live RoomApi
 * with an in-memory REST client and a fake socket. Several can share one document.
 */
export function renderLive(
  server: FakeChatServer,
  user: { id: string; displayName: string },
  path: string,
) {
  const socket = server.socket(user.id);
  const api = createLiveRoomApi({
    user: { id: user.id, name: user.displayName },
    serial: ++serial,
    socket: socket.asSocket,
    rest: server.client(user.id),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ element: <LiveList />, children: chatRoutes }], {
    initialEntries: [path],
  });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <RoomApiProvider api={api}>
        <RouterProvider router={router} />
      </RoomApiProvider>
    </QueryClientProvider>,
  );
  return { ...result, api, socket, router, queryClient };
}
