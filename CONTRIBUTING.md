# Contributing to dadeul

Thanks for helping. dadeul is pre-alpha, so expect things to move quickly. This guide explains how
changes get in.

## Before you start

- **Small fixes** (typos, docs, obvious bugs): open a pull request directly.
- **Anything bigger**: comment on an existing issue or open a new one first, so we can agree on the
  approach before you spend time on it. Issues labelled
  [`good first issue`](https://github.com/JetProc/dadeul/labels/good%20first%20issue) are scoped for
  newcomers; [`help wanted`](https://github.com/JetProc/dadeul/labels/help%20wanted) ones are open
  for anyone.
- **Questions and ideas**: use [Discussions](https://github.com/JetProc/dadeul/discussions).
- **Security issues**: never in public issues; see [SECURITY.md](SECURITY.md).
- Write issues and pull requests in English. A one-line Korean summary at the top is welcome
  (한국어 한 줄 요약을 맨 위에 적어 주세요).

## Fork and pull request flow

Only the maintainer can push to this repository, and `main` is protected. Everyone (including the
maintainer) changes `main` through pull requests.

1. Fork the repository and clone your fork.
2. Add the upstream remote: `git remote add upstream https://github.com/JetProc/dadeul.git`
3. Create a branch from an up-to-date `main`:
   `git fetch upstream && git switch -c feat/room-websocket upstream/main`
4. Make your change with tests, then run the checks below.
5. Push to your fork and open a pull request against `JetProc/dadeul:main`. Fill in the template
   and link the issue (`Closes #12`).
6. CI must pass and the maintainer must approve. Pull requests are **squash-merged**, so the pull
   request title becomes the commit message on `main`.

### Branch names

`<type>/<short-description>` in lowercase kebab case, using the same types as commits:
`feat/vote-card`, `fix/card-expiry-timezone`, `docs/contributing-typo`, `chore/bump-prisma`.

### Commit messages and PR titles

Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):

```
<type>(<optional scope>): <summary in the imperative>

feat(server): broadcast room messages over socket.io
fix(privacy-guard): keep busy titles private at time level "availability"
docs: explain disclosure levels in the README
```

Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `chore`, `ci`, `build`.
Scopes are usually a package or app: `server`, `web`, `mobile`, `room-protocol`,
`privacy-guard`, `native-bridge`, `agent-sdk`. Mark breaking changes with `!`
(`feat(room-protocol)!: rename card.update input`).

## Development setup

Requirements: Node.js 22+ (see `.nvmrc`), pnpm via `corepack enable`, Docker for the database.

```sh
pnpm install
pnpm lint          # Biome lint + format check (pnpm lint:fix to fix)
pnpm typecheck     # TypeScript in every package
pnpm test          # Vitest in every package (builds dependencies first)
```

Work on one package: `pnpm --filter @dadeul/privacy-guard test` (or `--filter @dadeul/web dev`).

Database (server):

```sh
docker compose up -d
cp apps/server/.env.example apps/server/.env
pnpm --filter @dadeul/server db:migrate   # create a migration after editing prisma/schema.prisma
pnpm --filter @dadeul/server db:check     # verify migrations match the schema (CI runs this)
```

## Where things go

| Change                                   | Place                                                                                          |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Screens and UI                           | `apps/web` (never product UI in `apps/mobile`)                                                 |
| A native capability (push, haptics, ...) | method/event in `packages/native-bridge`, handler in `apps/mobile`, fallback in the web client |
| Anything an agent sends or receives      | schema in `packages/room-protocol` first, then the server                                      |
| A privacy rule                           | `packages/privacy-guard`, with tests, then wire it into the server                             |

## Rules that matter here

- **Privacy rules are code with tests.** Any change to `packages/privacy-guard` needs tests that
  show what is shared and what is not. Label such pull requests `privacy`.
- **UI rules** (from the [approved mockup](docs/ui/flow-v4.html)): system fonts only, no emoji,
  blue chips mean "the AI checked its owner's real context", green chips mean "the server hid or
  protected information".
- **No secrets or personal data** in code, tests, fixtures, logs or screenshots. Use made-up names.
- Breaking changes to `packages/room-protocol` or `packages/native-bridge` must be called out in
  the pull request; bridge wire changes must bump `BRIDGE_PROTOCOL_VERSION`.
- Keep pull requests focused. Several small ones review faster than one large one.

## License of contributions

By contributing you agree that your contribution is licensed under the license of the directory
you change: Apache-2.0 for `packages/room-protocol`, `packages/agent-sdk` and
`packages/native-bridge`, AGPL-3.0 for everything else. See the License section of the
[README](README.md#license).
