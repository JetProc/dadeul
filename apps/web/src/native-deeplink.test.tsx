import {
  BRIDGE_PROTOCOL_VERSION,
  type BridgeWindow,
  createBridgeClient,
  ROOM_LINK_READY,
} from '@dadeul/native-bridge';
import { act, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { subscribeToNativeRoomLinks } from './native-deeplink';
import { renderAt } from './test/render-chat';

function emitLink(win: BridgeWindow, url: string) {
  win.__dadeulBridge?.receive(
    JSON.stringify({
      v: BRIDGE_PROTOCOL_VERSION,
      kind: 'event',
      event: 'deeplink.received',
      payload: { url },
    }),
  );
}

it('subscribes before sending readiness and forwards launch and warm room links', () => {
  const postMessage = vi.fn(() => emitLink(win, 'dadeul://rooms/r_launch'));
  const win: BridgeWindow = { ReactNativeWebView: { postMessage } };
  const navigate = vi.fn();
  const unsubscribe = subscribeToNativeRoomLinks(
    createBridgeClient({ window: win }),
    win.ReactNativeWebView,
    navigate,
  );
  expect(postMessage).toHaveBeenCalledExactlyOnceWith(ROOM_LINK_READY);
  emitLink(win, 'dadeul://rooms/r_warm');
  emitLink(win, 'dadeul://auth?code=fixture');
  emitLink(win, 'dadeul://rooms/%2F..%2Fsettings');
  unsubscribe?.();
  emitLink(win, 'dadeul://rooms/r_after_unmount');
  expect(navigate.mock.calls).toEqual([['/rooms/r_launch'], ['/rooms/r_warm']]);
});

it('routes inaccessible room links through the existing room access screen', async () => {
  const { router } = renderAt('/');
  const win: BridgeWindow = { ReactNativeWebView: { postMessage: vi.fn() } };
  const unsubscribe = subscribeToNativeRoomLinks(
    createBridgeClient({ window: win }),
    win.ReactNativeWebView,
    (path) => void router.navigate(path),
  );
  act(() => emitLink(win, 'dadeul://rooms/no_room_access'));
  await screen.findByText('없는 방이거나 참여하지 않은 방이에요.');
  expect(router.state.location.pathname).toBe('/rooms/no_room_access');
  unsubscribe?.();
});
