import { createNativeBridge, toInjectedScript } from '@dadeul/native-bridge';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef } from 'react';
import { AppState, Linking, StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import { WEB_ORIGIN, WEB_URL } from './config';
import { nativeHandlers } from './native-handlers';

/**
 * The whole native app: a full-screen WebView showing apps/web, plus the bridge.
 * No product UI lives here; build screens in apps/web.
 */
// react-native-webview's class defaults its extra-props generic to `undefined`, which makes the
// props type `never` under strict TypeScript; pin it to `object` (no extra props).
type ShellWebView = WebView<object>;

export function Shell() {
  const webView = useRef<ShellWebView>(null);

  const bridge = useMemo(
    () =>
      createNativeBridge({
        handlers: nativeHandlers,
        allowedOrigins: [WEB_ORIGIN],
        send: (json) => webView.current?.injectJavaScript(toInjectedScript(json)),
      }),
    [],
  );

  useEffect(() => {
    const lifecycle = AppState.addEventListener('change', (state) => {
      if (state === 'active' || state === 'inactive' || state === 'background') {
        bridge.emit('app.lifecycle', { state });
      }
    });
    const links = Linking.addEventListener('url', ({ url }) => {
      if (!url.startsWith('dadeul://auth?')) bridge.emit('deeplink.received', { url });
    });
    // TODO(bridge): forward expo-notifications events as `push.received`.
    return () => {
      lifecycle.remove();
      links.remove();
    };
  }, [bridge]);

  const onMessage = (event: WebViewMessageEvent) => {
    void bridge.handleMessage(event.nativeEvent.data, event.nativeEvent.url);
  };

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      <WebView<object>
        ref={webView}
        source={{ uri: WEB_URL }}
        originWhitelist={[WEB_ORIGIN]}
        onMessage={onMessage}
        onShouldStartLoadWithRequest={(req: WebViewNavigation) => {
          // Keep the WebView on our own origin; open anything else in the system browser.
          if (new URL(req.url).origin === WEB_ORIGIN) return true;
          void Linking.openURL(req.url);
          return false;
        }}
        style={styles.root}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F5F6F8' },
});
