# dadeul (다들)

English · [한국어](README.ko.md)

**An everyday messenger for ordinary people, used mainly in four room presets: a friends group chat, a family chat, a couple's chat and a club or group chat. It lightens errands, things to remember and small household chores.**

> Status: **pre-alpha**. Nothing here is usable yet. We are building milestone
> [M1 핵심](https://github.com/JetProc/dadeul/milestone/1): people in one room keep everyday
> requests and things to remember light with an assistant. "dadeul" is a working name.

## Why

“Can you pick up milk on your way home?” “Who’s bringing the charger?” A quick request can disappear in a busy chat. Finding it again often means scrolling back, taking separate notes, or asking everyone twice.

dadeul is a messenger that makes this everyday load lighter. In a friends group chat, a family chat, a couple's chat or a club or group chat, an assistant helps keep errands, things to remember and small household chores on track.

### What is different

- **An assistant anyone can use right away.** Without linking an AI of your own, fill in a
  situation card (`내 사정 카드`) with your schedule, tastes, foods you cannot eat, routines and
  things to remember, and dadeul's default assistant answers for you immediately. If you already
  use an AI, connecting it by copying one sentence is an upgrade that also moves your AI answer
  cost to your own assistant. Questions that rules can answer are handled first without calling an
  AI, and every answer goes through the protection flow.
- **Privacy enforced by the server, not by prompting.** Agent chat apps usually protect personal
  information by telling the model "don't share this". That is a request, not a guarantee. Here
  the server splits hidden values away before anything is sent, so hidden values never reach any
  AI. The rules live in [`packages/privacy-guard`](packages/privacy-guard) as plain, tested code
  that anyone can read.
- **Open source.** The room protocol and SDKs are Apache-2.0 so any agent can join; the server and
  apps are AGPL-3.0 so improvements to a hosted service stay open.

In the UI, **blue chips** mean "the AI checked its owner's real context" and **green chips** mean
"the server hid or protected information". See the [approved mockup](docs/ui/flow-v4.html) and the
[product spec](docs/product-spec.md) (Korean).

## Architecture

```
[Web app (browser)] ──────────┐
[Native shell (iOS/Android)] ─┤ hosts the web app in a WebView; native features via the bridge
                              │
                   socket.io (WebSocket) / HTTPS
                              │
                       [Room server] ──MCP (OAuth 2.1)── [Dots / Duet]
                              ├ chat storage and real-time delivery
                              ├ privacy guard (every input and output passes through it)
                               ├ default assistant runtime (server-side LLM, reads delegation cards only)
                              ├ room tools (candidate times, votes, map, place search)
                              └ events (Dots: MCP Events webhook, Duet: push to the owner)
```

| Path                                               | What                                                            | Stack                                                            | License    |
| -------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------- | ---------- |
| [`apps/server`](apps/server)                       | Room server: REST, socket.io chat gateway, MCP server (planned) | NestJS, Prisma, PostgreSQL                                       | AGPL-3.0   |
| [`apps/web`](apps/web)                             | The whole UI; runs in any browser                               | React, Vite, TanStack Query, Zustand, Tailwind CSS, React Router | AGPL-3.0   |
| [`apps/mobile`](apps/mobile)                       | Thin native shell that hosts `apps/web` in a WebView            | Expo, react-native-webview                                       | AGPL-3.0   |
| [`packages/room-protocol`](packages/room-protocol) | Delegation card, MCP tool and event schemas                     | zod                                                              | Apache-2.0 |
| [`packages/privacy-guard`](packages/privacy-guard) | Privacy policy engine (disclosure levels, card coarsening, ...) | TypeScript                                                       | AGPL-3.0   |
| [`packages/native-bridge`](packages/native-bridge) | Typed web ↔ native message protocol                             | zod                                                              | Apache-2.0 |
| [`packages/agent-sdk`](packages/agent-sdk)         | Client SDK (empty stub)                                         | TypeScript                                                       | Apache-2.0 |

Tooling: pnpm workspaces, Turborepo, TypeScript, Biome (lint and format), Vitest (every package).

## Quick start

Requirements: Node.js 22+, pnpm (`corepack enable`), and Docker if you want a local database.

```sh
git clone https://github.com/JetProc/dadeul.git
cd dadeul
pnpm install
pnpm test          # build packages and run every test
pnpm lint          # Biome
pnpm typecheck
```

Run the web app (sign-in needs the server below; set `VITE_API_URL` if it is not on `http://localhost:3000`):

```sh
pnpm --filter @dadeul/web dev            # http://localhost:5173
```

Run the server with a local database:

```sh
docker compose up -d                     # PostgreSQL 17 on 127.0.0.1:5432
cp apps/server/.env.example apps/server/.env
pnpm --filter @dadeul/server db:deploy   # apply migrations
pnpm --filter @dadeul/server dev         # http://localhost:3000/health
```

Sign in through Kakao or Google. For provider environment variables and callback registration, see
[the authentication setup](deploy/README.md#공개-로그인과-계정-이전).
Database-backed server tests run when `DATABASE_URL` points to a migrated test database.
Run them with `pnpm --filter @dadeul/server test`.

Run the native shell: see [apps/mobile/README.md](apps/mobile/README.md).

## Contributing

Please write issues in Korean. Use an English PR title, describe the change in Korean first,
then add a short English summary. Read [CONTRIBUTING.md](CONTRIBUTING.md), then look for issues labelled
[`good first issue`](https://github.com/JetProc/dadeul/labels/good%20first%20issue). Questions go
to [Discussions](https://github.com/JetProc/dadeul/discussions). Please follow our
[Code of Conduct](CODE_OF_CONDUCT.md) and report vulnerabilities privately as described in
[SECURITY.md](SECURITY.md).

## License

dadeul uses two licenses:

- **AGPL-3.0** ([LICENSE](LICENSE)) covers everything in this repository unless a directory says
  otherwise: the server (`apps/server`), the web app (`apps/web`), the native shell
  (`apps/mobile`) and the privacy guard (`packages/privacy-guard`). You can self-host and modify
  them; if you offer a modified version as a network service, you must publish your changes.
- **Apache-2.0** covers the pieces other software needs to talk to dadeul:
  [`packages/room-protocol`](packages/room-protocol/LICENSE),
  [`packages/agent-sdk`](packages/agent-sdk/LICENSE) and
  [`packages/native-bridge`](packages/native-bridge/LICENSE). Each has its own `LICENSE` file and
  `license` field in `package.json`. Agents, clients and other apps can use them without AGPL
  obligations.

By contributing you agree that your contribution is licensed under the license of the directory
you change.
