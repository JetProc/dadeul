# @dadeul/mobile

Native shell for iOS and Android (Expo). It only hosts the web app (`apps/web`) in a WebView
and exposes native capabilities to it through [`@dadeul/native-bridge`](../../packages/native-bridge).
**Do not build product UI here**; build it in `apps/web`.

```sh
# From the repository root after pnpm install
cp apps/mobile/.env.example apps/mobile/.env # set EXPO_PUBLIC_WEB_URL to your web dev server
pnpm --filter @dadeul/native-bridge build
pnpm --filter @dadeul/web dev # in another terminal
pnpm --filter @dadeul/mobile dev
```

| Capability                  | Status                                      |
| --------------------------- | ------------------------------------------- |
| Share sheet                 | React Native `Share`                        |
| App lifecycle events        | React Native `AppState`                     |
| Deep links                  | React Native `Linking` (scheme `dadeul://`) |
| Push permission and events  | Expo Notifications, token provider pending  |
| OAuth in the system browser | Expo WebBrowser                             |
| Secure storage              | Expo SecureStore                            |
| Haptics                     | no-op stub                                  |

For Kakao and Google sign-in, use a native development or release build with the configured
`dadeul://` scheme and an HTTPS `EXPO_PUBLIC_WEB_URL`. Expo Go cannot register this app scheme.

The WebView only loads pages from the configured web origin, and the bridge ignores messages
from any other origin.

## Shell configuration

Metro development uses `EXPO_PUBLIC_WEB_URL` and defaults to `http://localhost:5173`.
Bundled builds use `EXPO_PUBLIC_BUILD_WEB_URL` from their build environment, with
`expo.extra.webUrl` in `app.json` as the default. Set an HTTPS address for a bundled build.
The shell shows a configuration error if that address is missing or invalid.

`eas.json` defines development and preview internal distribution profiles and a production
store profile. These profiles use a web bundle URL rather than a Metro server. Set each
environment's URL and use the operator-approved app identifiers and signing configuration
when preparing actual builds.

Room links such as `dadeul://rooms/r_example` open the matching route after the trusted
web app subscribes. Room membership and authentication continue to be checked by the web app
and server.

## Native notifications

`push.getToken` checks or requests notification permission in a native build and returns
`token: null` while a token provider is pending. The shell forwards foreground receipt
and default-tap signals to the ready, trusted WebView as `push.received`. Signals contain
an `opened` flag and empty `data`. Notification content, links and tokens stay out of
the bridge events and logs. The shell does not replay cold-start taps.

Use synthetic notification fixtures to verify the adapter before approving token
registration, payload contents, signing or live delivery.

## Local verification

From the repository root, after building `@dadeul/native-bridge` as shown above:

```sh
pnpm --filter @dadeul/mobile test
pnpm --filter @dadeul/mobile typecheck
EXPO_OFFLINE=1 pnpm --filter @dadeul/mobile exec expo install --check
EXPO_OFFLINE=1 pnpm --filter @dadeul/mobile exec expo export --platform ios --platform android
```

The Vitest tests exercise the shell and handlers in Node with native modules mocked.
Use a native build to verify actual WebView navigation, OAuth returns and secure storage
across app restarts.

## Release checklist

- [ ] Confirm the operator-approved preview and production HTTPS origins. Check each
      bundle's resolved URL and redirects against the WebView origin restriction.
- [ ] On iOS and Android, verify startup loading, offline retry and recovery, external
      browser handoff, safe areas, and room links from both an open and a stopped app.
      Check WebView history and the system back fallback on Android.
- [ ] In a native build, verify OAuth completion and cancellation. Verify secure
      storage reads after restart and deletion on sign-out.
- [ ] Decide the push provider, token registration, retention and revocation, permitted notification
      content, and delivery timing after a push tap starts a stopped app.
- [ ] Verify notification permissions and receipt and tap signals on native builds.
      Verify token acquisition and failures once the token provider is approved.
- [ ] Approve the haptic dependency and verify all six haptic styles on supported devices.
- [ ] Confirm iOS and Android app identifiers, credential owners, and the preview and
      production EAS environments. Perform registration, signing, live sends and
      deployment only in an explicitly approved release task.
