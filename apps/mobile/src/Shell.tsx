import {
  createNativeBridge,
  ROOM_LINK_READY,
  roomPathFromLink,
  toInjectedScript,
} from '@dadeul/native-bridge';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { WEB_ORIGIN, WEB_URL } from './config';
import { nativeHandlers } from './native-handlers';
import { subscribeToPushSignals } from './push-notifications';

/**
 * The whole native app: a full-screen WebView showing apps/web, plus the bridge.
 * No product UI lives here; build screens in apps/web.
 */
// react-native-webview's class defaults its extra-props generic to `undefined`, which makes the
// props type `never` under strict TypeScript; pin it to `object` (no extra props).
type ShellWebView = WebView<object>;

function isWebOrigin(url: string) {
  try {
    return new URL(url).origin === WEB_ORIGIN;
  } catch {
    return false;
  }
}

function openExternalPage(url: string) {
  if (/^https?:\/\//i.test(url)) void Linking.openURL(url).catch(() => {});
}

export function Shell() {
  const webView = useRef<ShellWebView>(null);
  const canGoBack = useRef(false);
  const webReady = useRef(false);
  const pendingRoomLink = useRef<string | undefined>(undefined);
  const failedDocuments = useRef(new Set<string>());
  const initialIosLoad = useRef<'idle' | 'pending' | 'loaded'>('idle');
  const [page, setPage] = useState<'loading' | 'ready' | 'error'>('loading');

  const bridge = useMemo(
    () =>
      createNativeBridge({
        handlers: nativeHandlers,
        allowedOrigins: WEB_ORIGIN ? [WEB_ORIGIN] : [],
        send: (json) => {
          webView.current?.injectJavaScript(
            `if (window.location.origin === ${JSON.stringify(WEB_ORIGIN)}) { ${toInjectedScript(json)} } true;`,
          );
        },
      }),
    [],
  );

  useEffect(() => {
    const stopPush = subscribeToPushSignals(
      () => webReady.current,
      (payload) => bridge.emit('push.received', payload),
    );
    const lifecycle = AppState.addEventListener('change', (state) => {
      if (state === 'active' || state === 'inactive' || state === 'background') {
        bridge.emit('app.lifecycle', { state });
      }
    });
    let active = true;
    let receivedRoomLink = false;
    const receiveRoomLink = (url: string) => {
      if (!roomPathFromLink(url)) return;
      receivedRoomLink = true;
      if (webReady.current) {
        bridge.emit('deeplink.received', { url });
      } else {
        pendingRoomLink.current = url;
      }
    };
    const links = Linking.addEventListener('url', ({ url }) => receiveRoomLink(url));
    void Linking.getInitialURL()
      .then((url) => {
        if (active && !receivedRoomLink && url) receiveRoomLink(url);
      })
      .catch(() => {});
    const back =
      Platform.OS === 'android'
        ? BackHandler.addEventListener('hardwareBackPress', () => {
            if (!canGoBack.current || !webView.current) return false;
            webView.current.goBack();
            return true;
          })
        : undefined;
    return () => {
      active = false;
      lifecycle.remove();
      links.remove();
      back?.remove();
      stopPush?.();
    };
  }, [bridge]);

  const onMessage = (event: WebViewMessageEvent) => {
    const { data, url } = event.nativeEvent;
    if (data === ROOM_LINK_READY) {
      if (!isWebOrigin(url)) return;
      webReady.current = true;
      const pending = pendingRoomLink.current;
      pendingRoomLink.current = undefined;
      if (pending) bridge.emit('deeplink.received', { url: pending });
      return;
    }
    void bridge.handleMessage(data, url);
  };

  const showLoadFailure = (url: string) => {
    if (!isWebOrigin(url)) return;
    if (initialIosLoad.current === 'pending') initialIosLoad.current = 'idle';
    failedDocuments.current.add(url);
    setPage('error');
  };

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      {WEB_URL && (
        <WebView<object>
          ref={webView}
          source={{ uri: WEB_URL }}
          // Apply an exact origin check here instead of the WebView's prefix whitelist.
          originWhitelist={['*']}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          onMessage={onMessage}
          onShouldStartLoadWithRequest={(request) => {
            if (isWebOrigin(request.url)) return true;
            if (request.isTopFrame !== false) openExternalPage(request.url);
            return false;
          }}
          onOpenWindow={({ nativeEvent: { targetUrl } }) => {
            if (isWebOrigin(targetUrl)) {
              webView.current?.injectJavaScript(
                `window.location.assign(${JSON.stringify(targetUrl)});true;`,
              );
            } else {
              openExternalPage(targetUrl);
            }
          }}
          onNavigationStateChange={(navigation) => {
            canGoBack.current = navigation.canGoBack;
          }}
          onLoadStart={({ nativeEvent }) => {
            const trusted = isWebOrigin(nativeEvent.url);
            // iOS calls onLoadStart after allowing a top-frame request but before WKWebView loads it.
            if (Platform.OS === 'ios' && initialIosLoad.current !== 'loaded') {
              initialIosLoad.current = trusted && nativeEvent.url === WEB_URL ? 'pending' : 'idle';
            }
            // Android also reports same-document history changes as load starts.
            if (trusted && (Platform.OS === 'ios' || nativeEvent.loading)) {
              webReady.current = false;
              failedDocuments.current.delete(nativeEvent.url);
            }
          }}
          onLoad={({ nativeEvent: { url } }) => {
            // Android may report completion for an HTTP error document, even during back navigation.
            if (!isWebOrigin(url) || failedDocuments.current.has(url)) return;
            if (Platform.OS === 'ios') initialIosLoad.current = 'loaded';
            failedDocuments.current.clear();
            setPage('ready');
          }}
          onError={(event) => {
            // The shell owns the error view, including errors it intentionally ignores.
            event.preventDefault();
            const { nativeEvent } = event;
            if (
              Platform.OS === 'ios' &&
              nativeEvent.url === '' &&
              initialIosLoad.current === 'pending' &&
              WEB_URL
            ) {
              // Fabric forwards an empty URL without the provisional-navigation flag.
              showLoadFailure(WEB_URL);
              return;
            }
            showLoadFailure(nativeEvent.url);
          }}
          onHttpError={({ nativeEvent }) => {
            if (nativeEvent.statusCode >= 400) showLoadFailure(nativeEvent.url);
          }}
          style={styles.root}
        />
      )}
      {(!WEB_URL || page !== 'ready') && (
        <View style={styles.status}>
          {!WEB_URL ? (
            <Text accessibilityRole="alert">앱의 웹 주소를 확인해 주세요.</Text>
          ) : page === 'error' ? (
            <View style={styles.error}>
              <Text accessibilityRole="alert">다들에 연결하지 못했어요.</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setPage('loading');
                  webView.current?.reload();
                }}
                style={styles.retry}
              >
                <Text>다시 시도</Text>
              </Pressable>
            </View>
          ) : (
            <ActivityIndicator accessibilityLabel="다들을 불러오는 중" />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F5F6F8' },
  status: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F5F6F8',
  },
  retry: { padding: 14, marginTop: 8 },
  error: { alignItems: 'center' },
});
