import type { BridgeWindow } from '@dadeul/native-bridge';
import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { RouterProvider } from 'react-router';
import { bridge } from './lib/bridge';
import { createQueryClient } from './lib/query-client';
import { subscribeToNativeRoomLinks } from './native-deeplink';
import { createRouter } from './router';

export function App() {
  const [queryClient] = useState(createQueryClient);
  const [router] = useState(createRouter);

  useEffect(
    () =>
      subscribeToNativeRoomLinks(bridge, (window as BridgeWindow).ReactNativeWebView, (path) => {
        void router.navigate(path);
      }),
    [router],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
