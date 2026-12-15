# Contributing to dadeul

Thanks for helping. dadeul is pre-alpha, so expect things to move quickly. This guide explains how
changes get in.

## Before you start

- **Small fixes** (typos, docs, obvious bugs): open a pull request directly.
- **Anything bigger**: comment on an existing issue or open a new one first, so we can agree on the
  approach before you spend time on it. Feature work then goes through a spec pull request before
  any code; see [Spec-driven development](#spec-driven-development). Issues labelled
  [`good first issue`](https://github.com/JetProc/dadeul/labels/good%20first%20issue) are scoped for
  newcomers; [`help wanted`](https://github.com/JetProc/dadeul/labels/help%20wanted) ones are open
  for anyone.
- **Questions and ideas**: use [Discussions](https://github.com/JetProc/dadeul/discussions).
- **Security issues**: never in public issues; see [SECURITY.md](SECURITY.md).
- Write issues and pull requests in English. A one-line Korean summary at the top is welcome
  (한국어 한 줄 요약을 맨 위에 적어 주세요).

## Spec-driven development

dadeul uses [GitHub Spec Kit](https://github.com/github/spec-kit) (v1.5) for feature work. A
feature is specified, planned and broken into tasks in Markdown, reviewed, and only then built. The
rules every spec and pull request must follow are in the
[constitution](.specify/memory/constitution.md).

### Two pull requests per feature

1. **Spec pull request.** Adds `specs/NNN-short-name/` with `spec.md` (what and why, no tech
   choices), `plan.md` (how, including the Constitution Check), `tasks.md` (ordered, testable
   tasks), and the answers to clarification questions recorded in the `## Clarifications` section of
   `spec.md`. Optional files the commands create (`research.md`, `data-model.md`, `contracts/`,
   `quickstart.md`, `checklists/`) go in the same directory. No product code. The maintainer reviews
   and merges it.
2. **Implementation pull request.** Opened after the spec is merged. Its description links the
   merged spec in the **Spec** field of the template and implements the tasks in `tasks.md`, ticking
   them off in the same pull request. If the implementation has to differ from the spec, update the
   spec files in this pull request and say so in the description; anything bigger than a detail
   goes back to a spec pull request first.

Large features may be split into several implementation pull requests against one spec; each says
which tasks it covers.

### Naming

- Spec directories: `specs/NNN-short-name`, where `NNN` is the next free three-digit number in
  `specs/` (Spec Kit picks it) and `short-name` is two to four kebab-case words
  (`specs/007-vote-card`). The number is not the issue number.
- Spec pull request: branch `docs/spec-NNN-short-name`, title `docs(spec): NNN short name`
  (for example `docs(spec): 007 vote card`).
- Implementation pull request: the usual `<type>/<short-description>` branch and Conventional Commit
  title (`feat/vote-card`, `feat(server): add vote card`).

### Specs and GitHub issues

The issue stays the place for the problem, discussion and status; the spec is the agreed answer.

- Start from an issue. The spec's header links it (`**Issue**: #12`), and the spec pull request says
  `Part of #12` so the issue stays open.
- The implementation pull request says `Closes #12` and links the spec.
- One issue usually maps to one spec. If a spec covers several issues, list them all; if work found
  during implementation is out of scope, open a new issue rather than growing the spec.

### Running the Spec Kit commands

Install the Specify CLI once (requires Python 3.11+ and [uv](https://docs.astral.sh/uv/)):

```sh
uv tool install specify-cli --from git+https://github.com/github/spec-kit.git@v1.5.0
specify check
```

The repository already contains the shared Spec Kit files (`.specify/`) and the Claude Code commands
(`.claude/skills/speckit-*`). In Claude Code, run the commands in the agent chat, in this order:

| Command                          | Produces                                                   |
| -------------------------------- | ---------------------------------------------------------- |
| `/speckit-specify <description>` | `specs/NNN-short-name/spec.md`                             |
| `/speckit-clarify`               | asks up to five questions and records the answers in spec  |
| `/speckit-plan <tech notes>`     | `plan.md` plus research, data model, contracts, quickstart |
| `/speckit-tasks`                 | `tasks.md`                                                 |
| `/speckit-analyze` (optional)    | consistency report across spec, plan and tasks             |
| `/speckit-implement`             | the code, in the implementation pull request only          |

Run `/speckit-clarify` before planning whenever the spec contains `[NEEDS CLARIFICATION]` markers;
a spec pull request must not contain unresolved markers. Commit the generated files and edit them by
hand as needed; they are ordinary Markdown.

**Other coding agents.** Spec Kit supports many agents (Copilot, Codex, Gemini, Cursor and more; see
`specify integration list`). Install your agent's commands locally with
`specify integration install <key>`, then run the same steps with your agent's command syntax. The
templates, scripts and constitution under `.specify/` are shared by all agents. Do not commit the
files this generates (your agent's command directory and the changes to `.specify/integration.json`
and `.specify/integrations/`) unless your pull request is specifically about adding that agent for
everyone. Without any agent, copy the templates from `.specify/templates/` and fill them in by hand.

### When a spec can be skipped

Every feature or behavior change needs a spec, whatever its size. Only these may skip one:

- Typo and docs fixes that do not change documented behavior.
- Dependency bumps with no public API or behavior change.
- CI and tooling configuration.
- Pure refactors with no behavior change: tests unchanged and green.
- Bug fixes that restore behavior an existing merged spec already describes. The pull request must
  link that spec and the requirement it restores (for example
  `specs/004-disclosure-visibility/spec.md` FR-003).

Everything else needs a spec, including any new dependency and any change to
`packages/privacy-guard`. If you are unsure, ask in the issue.

### Spec Kit files in this repo

- `.specify/memory/constitution.md`: the project rules. Change it only in a dedicated pull request
  approved by the owner (see its Governance section).
- `.specify/templates/overrides/`: dadeul's versions of the spec and plan templates (a mandatory
  Privacy Impact section and the Constitution Check table). Spec Kit uses them ahead of the core
  templates in `.specify/templates/`, which are left as generated so `specify` upgrades stay clean.
- Backfilled specs (written after the code, for work that predates Spec Kit) say so in their
  **Status** line and list remaining work in `tasks.md`.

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
