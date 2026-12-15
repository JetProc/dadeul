# @dadeul/native-bridge

Typed message protocol between the dadeul web app and its native shell (`apps/mobile`, an Expo
app that hosts the web app in a WebView).

- **Web side**: `createBridgeClient()` — call native capabilities and subscribe to native events.
  Outside the native shell it falls back to browser APIs or no-ops, so the web app runs in any
  browser.
- **Native side**: `createNativeBridge({ handlers, allowedOrigins, send })` — validates requests,
  drops messages from pages outside `allowedOrigins`, and calls your handlers.

## Wire format

Every message is a JSON string with a protocol version `v` (currently `1`).

| Direction    | Shape                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------- |
| web → native | `{ v, kind: "request", id, method, params }` via `window.ReactNativeWebView.postMessage`          |
| native → web | `{ v, kind: "response", id, ok: true, result }` or `{ ..., ok: false, error: { code, message } }` |
| native → web | `{ v, kind: "event", event, payload }`                                                            |

Native delivers messages by injecting `toInjectedScript(json)`, which calls
`window.__dadeulBridge.receive(json)`.

## Methods and events

| Method                                    | Browser fallback                                 |
| ----------------------------------------- | ------------------------------------------------ |
| `push.getToken`                           | `{ token: null, platform: "web" }`               |
| `auth.openBrowser`                        | throws `unsupported`: use a normal redirect flow |
| `secureStorage.get` / `secureStorage.set` | in-memory only (never `localStorage`)            |
| `haptics.impact`                          | `navigator.vibrate` or no-op                     |
| `share.open`                              | `navigator.share` or `{ shared: false }`         |

Events: `push.received`, `deeplink.received`, `app.lifecycle` (the browser fallback emits
`app.lifecycle` on `visibilitychange`).

Any breaking change to the wire format must bump `BRIDGE_PROTOCOL_VERSION`.

License: Apache-2.0 (see [LICENSE](./LICENSE)).
