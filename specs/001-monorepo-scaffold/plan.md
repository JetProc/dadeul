# Implementation Plan: Monorepo scaffold

**Feature**: `001-monorepo-scaffold` | **Date**: 2026-12-15 | **Spec**: [spec.md](./spec.md)
**Status**: Retrospective draft for [PR #18](https://github.com/JetProc/dadeul/pull/18) at `c00bd1c`

## Summary

pnpm + Turborepo monorepo with a NestJS 12 server, a Vite React 19 web app, an Expo SDK 58 WebView
shell and four shared TypeScript packages, with Vitest suites in five packages and checked in GitHub Actions.

## Technical Context

**Language/Version**: TypeScript ~6.0, Node.js 22 (`.nvmrc`)
**Primary Dependencies**: NestJS 12 (ESM, Express), Prisma 7 + `@prisma/adapter-pg`, socket.io;
React 19, React Router (data router), TanStack Query, Zustand, Tailwind CSS v4; Expo SDK 58,
`react-native-webview`; zod
**Storage**: PostgreSQL 17 (local via `docker-compose.yml`)
**Testing**: Vitest suites in five packages; Testing Library for web; server e2e via Nest testing module
**Target Platform**: browsers, iOS and Android (shell), Linux server
**Project Type**: monorepo (web service + web app + mobile shell + libraries)
**Constraints**: no third-party telemetry; generated Prisma client not committed; config via plain
`process.env` and Node's built-in `.env` loader

**Scope**: Server, browser, Expo and four packages. No throughput target. CI checks a fresh installation.

**Retention**: FR-003 covers all five tables in the privacy table. Room cascades exist. Expiry cleanup belongs to #4. See the [field inventory](./spec.md#privacy-impact).

## Constitution Check

This is a retrospective review of [PR #18](https://github.com/JetProc/dadeul/pull/18) at `c00bd1c` relative to `b8b0c19`. Fail marks a gap, not an approved exception. The task inventory records evidence and open work. It does not authorize implementation.

| Principle                                                                           | Result | Evidence                                                                                                       |
| ----------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------- |
| I. Server enforces privacy (NON-NEGOTIABLE)                                         | Pass   | coarsenCard splits card data before use.                                                                       |
| II. Disclosure defaults, hidden values, expiry (NON-NEGOTIABLE parts)               | Pass   | Defaults and expiry predicate covered. No ingestion yet.                                                       |
| III. External-action approval (NON-NEGOTIABLE)                                      | Pass   | Only user-initiated sharing invokes the platform share sheet. No automatic action.                             |
| IV. Card scope and visible answer labels                                            | N/A    | No agent-authored message displayed or sent.                                                                   |
| V. Room messages are data; per-room tool scope                                      | N/A    | No tool invocation or model prompt.                                                                            |
| VI. Conversation order                                                              | N/A    | No automated conversation loop.                                                                                |
| VII. Owner sees what their agent saw and said                                       | N/A    | No live model input or agent publication. Audit required before integration.                                   |
| VIII. Data minimization and retention                                               | Pass   | FR-003 covers all five tables in the privacy table. Room cascades exist. Expiry cleanup belongs to #4.         |
| IX. No third-party telemetry (NON-NEGOTIABLE)                                       | Pass   | No telemetry service introduced.                                                                               |
| X. Redacted structured logging                                                      | Fail   | Nest bootstrap has no structured allow-list.                                                                   |
| XI. Security baseline                                                               | Fail   | The cited PR body lacks the security review section required by #27. Complete it before implementation review. |
| XII. Privacy rules tested (NON-NEGOTIABLE)                                          | Pass   | coarsen.test.ts exercises public and private results.                                                          |
| XIII. Open source, agent-agnostic                                                   | Pass   | Existing directory licenses and provider-neutral interfaces retained.                                          |
| XIV. Accessible, consistent UI                                                      | Fail   | Korean UI exists. Full WCAG AA verification remains open.                                                      |
| Technology constraints                                                              | Pass   | Uses the fixed stack described above.                                                                          |
| Spec discipline (Privacy Impact present; every acceptance scenario has a test task) | Pass   | Privacy table and scenario tasks present. Historical work predates spec review.                                |

Every network hop requires TLS. Only local development on a single machine is exempt. A phone reaching a development machine over a LAN requires TLS. No deployment verification is implied.

Every feature or behavior change requires a reviewed, merged spec first, followed by a separate implementation PR linking that spec. This backfill grants no exception.

## Project Structure

```text
apps/
  server/   NestJS: health, chat gateway stub, ZodValidationPipe, prisma/ (schema + migrations)
  web/      Vite React app: router, query client, Zustand store, ChatListPage
  mobile/   Expo shell: Shell.tsx (WebView), native-handlers.ts, config.ts (WEB_URL, origin)
packages/
  room-protocol/   delegation-card.ts, tools.ts, events.ts, time.ts      (Apache-2.0)
  privacy-guard/   policy.ts (levels, scopes, defaults), coarsen.ts       (AGPL-3.0)
  native-bridge/   protocol.ts, web.ts (client + fallbacks), native.ts    (Apache-2.0)
  agent-sdk/       stub                                                   (Apache-2.0)
.github/           ci.yml (checks + migration drift job), dependabot, issue forms, PR template
```

**Structure Decision**: web-first UI; React Native only as a thin native shell; anything an agent
sends or receives is defined in `room-protocol` first.

## Key design notes

- **Bridge wire format**: JSON strings with `v`; web → native requests via
  `window.ReactNativeWebView.postMessage`; native → web via an injected
  `window.__dadeulBridge.receive(json)`; native side validates with zod and enforces an origin
  allow-list.
- **Card splitting**: room id and expiry accompany both parts, each payload field goes to one part; at time level `availability` the busy
  window is public and its title private; standing rules always private.
- **CI**: one job for lint, typecheck, test; one job applies migrations to PostgreSQL 17 and runs
  `db:check` for drift.

## Complexity Tracking

- **X** — Nest bootstrap has no structured allow-list. No waiver requested.
- **XI** — The cited PR body lacks the security review section required by #27. Complete it before implementation review. No waiver requested.
- **XIV** — Korean UI exists. Full WCAG AA verification remains open. No waiver requested.
