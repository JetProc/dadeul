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
| OAuth in the system browser  | TODO stub                                   |
| Secure storage               | TODO stub                                   |
| Haptics                      | no-op stub                                  |

The WebView only loads pages from the configured web origin, and the bridge ignores messages
from any other origin.
