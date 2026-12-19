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

| Capability                   | Status                                      |
| ---------------------------- | ------------------------------------------- |
| Share sheet                  | React Native `Share`                        |
| App lifecycle events         | React Native `AppState`                     |
| Deep links                   | React Native `Linking` (scheme `dadeul://`) |
| Push token and notifications | TODO stub                                   |
| OAuth in the system browser  | Expo WebBrowser                             |
| Secure storage               | Expo SecureStore                            |
| Haptics                      | no-op stub                                  |

For Kakao and Google sign-in, use a native development or release build with the configured
`dadeul://` scheme and an HTTPS `EXPO_PUBLIC_WEB_URL`. Expo Go cannot register this app scheme.

The WebView only loads pages from the configured web origin, and the bridge ignores messages
from any other origin.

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
