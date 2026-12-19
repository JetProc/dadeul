import {
  type BridgeClient,
  type BridgeWindow,
  ROOM_LINK_READY,
  roomPathFromLink,
} from '@dadeul/native-bridge';

export function subscribeToNativeRoomLinks(
  bridge: BridgeClient,
  webView: BridgeWindow['ReactNativeWebView'],
  navigate: (path: string) => void,
) {
  if (!bridge.isNative || !webView) return;
  const unsubscribe = bridge.on('deeplink.received', ({ url }) => {
    const path = roomPathFromLink(url);
    if (path) navigate(path);
  });
  const ready = () => webView.postMessage(ROOM_LINK_READY);
  if (document.readyState === 'complete') ready();
  else window.addEventListener('load', ready, { once: true });
  return () => {
    window.removeEventListener('load', ready);
    unsubscribe();
  };
}
