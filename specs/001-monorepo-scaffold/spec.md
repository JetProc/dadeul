# Feature Specification: Monorepo scaffold

**Feature**: `001-monorepo-scaffold`
**Created**: 2026-12-15
**Status**: Retrospective draft for [PR #18](https://github.com/JetProc/dadeul/pull/18) at `c00bd1c`
**Issue**: None (M1 scaffold)
**Input**: Backfill. Describes what PR #18 built; it does not add behavior.

## Comparison with the original scope

The baseline predates issue tracking for these features. #14–16 cover native work. No linked implementation issue was identified.

## Summary

A runnable skeleton for every later M1 issue: a NestJS room server, a Vite React web app, an Expo
native shell that hosts the web app, four shared packages, CI and the open-source project files.
No live room is available yet; the shell and SDK have no standalone test suite.

## User Scenarios & Testing

### User Story 1 - A contributor can set up and check the repo (Priority: P1)

A new contributor clones the repo, installs once and runs the same checks CI runs.

**Why this priority**: every other issue depends on a working, checked baseline.

**Independent Test**: on a clean clone, `pnpm install && pnpm lint && pnpm typecheck && pnpm test`
passes.

**Acceptance Scenarios**:

1. **US1.1** **Given** Node 22+ and pnpm via corepack, **When** the contributor runs `pnpm install` and the
   three checks, **Then** all pass and all configured suites run.
2. **US1.2** **Given** a pull request, **When** CI runs, **Then** lint, typecheck and test run, and a second
   job applies the Prisma migrations to PostgreSQL 17 and fails if they drift from the schema.

### User Story 2 - The apps boot (Priority: P1)

**Independent Test**: start each app and observe the stated result.

**Acceptance Scenarios**:

1. **US2.1** **Given** the web dev server, **When** a user opens it, **Then** an empty chat list renders with
   system fonts and the mockup v4 tokens.
2. **US2.2** **Given** a local PostgreSQL (`docker compose up -d`) and applied migrations, **When** the server
   starts, **Then** `GET /health` answers and the socket.io gateway answers `ping`.
3. **US2.3** **Given** the Expo shell, **When** it starts, **Then** it shows the web app full screen in a
   WebView and only pages from the configured web origin may load or call the bridge.

### User Story 3 - Shared contracts exist before features (Priority: P2)

Feature work imports shared types instead of inventing them.

**Acceptance Scenarios**:

1. **US3.1** **Given** `@dadeul/room-protocol`, **When** imported, **Then** it exports zod schemas and types for the delegation
   card (product spec §3), the MCP tool names and inputs (§4) and the events `room.mention`,
   `request.created`, `request.updated`.
2. **US3.2** **Given** `@dadeul/privacy-guard`, **When** imported, **Then** it exports the disclosure levels and visibility scopes
   with their defaults, `coarsenCard()` that splits a card into public and private parts, and
   `isCardExpired()`.
3. **US3.3** **Given** `@dadeul/native-bridge`, **When** used, **Then** the web client calls native methods by a versioned,
   typed protocol and falls back to browser APIs outside the shell.

### Edge Cases

- Web app outside the native shell: every bridge method has a browser fallback; secure storage falls
  back to memory only, never `localStorage`.
- Bridge message from a page outside the allowed origin: dropped.
- Delegation card timestamps without a UTC offset: rejected by the schema.
- Card past `valid_until`: `isCardExpired` returns true (the caller discards it).

## Requirements

### Functional Requirements

- **FR-001**: The repo MUST be a pnpm workspace orchestrated by Turborepo with `apps/server`,
  `apps/web`, `apps/mobile` and `packages/{room-protocol,privacy-guard,native-bridge,agent-sdk}`.
- **FR-002**: `pnpm lint`, `pnpm typecheck` and `pnpm test` MUST run across every package, building
  shared packages before their dependents.
- **FR-003**: The server MUST expose `GET /health`, a socket.io gateway, a `ZodValidationPipe` for
  room-protocol schemas, and a Prisma schema with an initial migration for `User`, `Room`,
  `RoomMember`, `Message` (with `authorKind` = `human | proxy | agent | system`) and
  `DelegationCard` (public and private parts stored separately).
- **FR-004**: The web app MUST boot to an empty chat list using React Router, TanStack Query,
  Zustand and Tailwind CSS v4 with the mockup v4 tokens and system fonts.
- **FR-005**: The native shell MUST host the web app in a WebView and implement share, app
  lifecycle and deep links; push, OAuth browser, secure storage and haptics MAY be stubs.
- **FR-006**: `coarsenCard(card, levels)` MUST put each payload field in one part (room id and expiry accompany both), except busy
  windows at time level `availability` (window public, title private); standing rules MUST always be
  private; the input MUST NOT be mutated.
- **FR-007**: Default disclosure levels MUST be time = `availability`, location = `station`,
  budget = `none`, food = `none`; default visibility scope MUST be `schedule_signals`.
- **FR-008**: Bridge wire changes MUST bump `BRIDGE_PROTOCOL_VERSION`.
- **FR-009**: The repo MUST ship README (English then Korean), CONTRIBUTING, Code of Conduct,
  SECURITY (private vulnerability reporting), issue forms, PR template, CODEOWNERS, Dependabot and
  per-directory licenses (Apache-2.0 for room-protocol, agent-sdk, native-bridge; AGPL-3.0 for the
  rest).

### Key Entities

- **Delegation card**: room id, `valid_until`, availability slots (`free` or `tentative`), busy
  reasons, food likes and avoids, origin station, budget per person (KRW), standing rules.
- **Coarsened card**: `public` part (what the proxy may say) and `private` part (server computation
  only, never output).
- **Bridge message**: request, response or event, each with protocol version `v`.

## Privacy Impact

| Data                                                      | Source                | Disclosure level / visibility scope | Who can see it                     | Hidden from                                                  | Stored? Retention                                                |
| --------------------------------------------------------- | --------------------- | ----------------------------------- | ---------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------- |
| User ids, display names and creation dates                | Account schema        | Identity                            | Account and member-facing services | Unrelated rooms                                              | FR-003, account lifetime                                         |
| Room id, name, creation time and membership ids/join time | Room schema           | Room only                           | Members                            | Non-members                                                  | FR-003, until room deletion or membership removal                |
| Message id, room/user ids, author kind, body and time     | Sender                | Room only                           | Members                            | Outsiders                                                    | FR-003, room lifetime, user reference nulled on account deletion |
| Card keys, split JSON, update and expiry times            | Owner                 | Availability and station by default | Room gets public fields only       | Titles, rules, budget and food withheld from room and models | FR-003/006, delete at expiry or room deletion                    |
| Bridge arguments and events                               | Allowed page or shell | One origin                          | Calling app and native handler     | Foreign origins                                              | FR-005, transient, browser storage fallback in memory            |

- **privacy-guard functions involved**: `coarsenCard`, `isCardExpired`. The schema alone neither ingests nor purges cards.
- **New stored fields**: FR-003 covers all five tables in the privacy table. Room cascades exist. Expiry cleanup belongs to #4.
- **Logged**: Nest defaults. No structured field allow-list established.
- **External actions**: Only user-initiated sharing invokes the platform share sheet. No automatic action.

## Success Criteria

- **SC-001**: A clean clone passes lint, typecheck and test (44 tests across 5 packages in the baseline).
- **SC-002**: Migrations apply to an empty PostgreSQL 17 with no schema drift (CI job).
- **SC-003**: `expo export --platform ios` bundles the shell.

## Decisions recorded in PR #18

TypeScript ~6.0 repo-wide; Vitest everywhere including Nest; shared packages build to `dist` with
`tsc`; Nest without third-party telemetry; Prisma 7 with `@prisma/adapter-pg`, generated client
git-ignored; food disclosure defaults to private (food restrictions can reveal health or religion);
event payloads carry ids only; package names `@dadeul/*`.

## Follow-ups (not in scope; tracked elsewhere)

- Native bridge capabilities (push, OAuth browser, secure storage): #14. Haptics: #15.
- Native shell production URL, offline screen, back button, builds: #16.
- `packages/agent-sdk` is an empty client stub until the MCP server (#3) exists.
- The socket gateway stub and the hard-coded empty room list are replaced by
  [003](../003-rooms-realtime-chat/spec.md) and [008](../008-web-chat-ui/spec.md).
