# dadeul (다들)

English · [한국어](README.ko.md)

**A group chat where friends bring their own AI assistants to make plans, with privacy enforced by the server, not by prompts.**

> Status: **pre-alpha**. Nothing here is usable yet. We are building milestone
> [M1 핵심](https://github.com/JetProc/dadeul/milestone/1): two friends confirm a real plan, each
> through their own Claude Duet. "dadeul" is a working name.

## Why

Planning a dinner in a group chat means a dozen messages of "when are you free?", "what can't you
eat?", "where are you coming from?". Many of us already have a personal AI assistant that knows
the answers: OpenAI **Dots** or Anthropic **Claude Duet** has our calendar, our habits, our
constraints.

dadeul lets each friend bring **their own** assistant into the group chat. The assistants answer
for their owners within limits the owners set, the server computes candidate times and places,
and everyone votes on a card.

### What is different

- **Not "one AI in the room".** Group-chat bots are a single assistant that knows nothing about
  each person, so it has to ask everyone everything. In dadeul every member's own AI already knows
  its owner's real context, and each answer shows whose AI said it and what it checked.
- **Privacy enforced by the server, not by prompting.** Agent chat apps usually protect personal
  information by telling the model "don't share this". That is a request, not a guarantee. Here
  each owner's agent sends a _delegation card_; the server splits it into a public part and a
  private part according to the owner's disclosure levels, the in-room proxy only ever sees the
  public part, and every outgoing message passes an output filter. The rules live in
  [`packages/privacy-guard`](packages/privacy-guard) as plain, tested code that anyone can read.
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
                              ├ proxy runtime (server-side LLM, reads delegation cards only)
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

Sign in locally: with `DEV_AUTH=1` (the default in `.env.example`) the server does not send email;
read the code you requested with `curl 'http://localhost:3000/auth/dev/outbox?email=you@example.com'`.
Set `SMTP_URL` to send real email. Server tests that need the database run when `DATABASE_URL` is
set: `DATABASE_URL=postgresql://dadeul:dadeul@localhost:5432/dadeul pnpm --filter @dadeul/server test`.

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
