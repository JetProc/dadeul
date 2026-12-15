import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { createMockRoomApi, type MockRoomApi, type RoomApi, RoomApiProvider } from '../api';
import { chatRoutes } from '../router';

/** Renders the chat routes at `path` with a fresh query client and a mock RoomApi. */
export function renderAt<Api extends RoomApi = MockRoomApi>(
  path: string,
  api: Api = createMockRoomApi() as RoomApi as Api,
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(chatRoutes, { initialEntries: [path] });
  const result = render(
    <RoomApiProvider api={api}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </RoomApiProvider>,
  );
  return { ...result, api, router };
}
