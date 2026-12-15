# Tasks: Monorepo scaffold

**Input**: [spec.md](./spec.md), [plan.md](./plan.md) and [PR #18](https://github.com/JetProc/dadeul/pull/18) at `c00bd1c`.

## Implementation evidence

- [x] T001 Trace the implementation in `packages/privacy-guard/src/coarsen.ts` to the scope in the plan. Checked items describe the cited head only.

## Acceptance tests

### User Story 1

- [x] T002 [US1] US1.1 — .github/workflows/ci.yml — install with the frozen lockfile and check the workspace.

- [x] T003 [US1] US1.2 — .github/workflows/ci.yml — apply migrations and compare the schema.

### User Story 2

- [ ] T004 [US2] US2.1 — apps/web/src/pages/ChatListPage.test.tsx — empty state covered. Add computed font and token checks.

- [x] T005 [US2] US2.2 — apps/server/test/app.e2e-spec.ts — health and socket ping.

- [ ] T006 [US2] US2.3 — apps/mobile/src/Shell.tsx — add an automated WebView navigation, origin and full-screen smoke test. packages/native-bridge/src/bridge.test.ts covers origin rejection only.

### User Story 3

- [x] T007 [US3] US3.1 — packages/room-protocol/src/protocol.test.ts — valid and invalid cards, tools and events.

- [x] T008 [US3] US3.2 — packages/privacy-guard/src/coarsen.test.ts — defaults, public and withheld fields, copies and expiry.

- [x] T009 [US3] US3.3 — packages/native-bridge/src/bridge.test.ts — version, round trip, invalid origins and browser fallbacks.

## Remaining work and dependencies

- [ ] T010 Add a repeatable iOS export check for SC-003 and verify system share, lifecycle and deep links in apps/mobile/src/Shell.tsx.
- [ ] T011 Before card ingestion, test expiry deletion and refusal to answer in apps/server, including room deletion.
- [ ] T012 Verify default-deny structured logging in apps/server/src/main.ts and TLS for deployment, including the database and cross-device WebView.
- [ ] T013 Complete the security review in .github/PULL_REQUEST_TEMPLATE.md for auth, sessions or privacy-guard as applicable. Verify secrets, TLS and logging before integration.
- [ ] T014 Automate accessibility checks for apps/web/src/pages/ and verify keyboard order, target sizes and contrast against WCAG 2.2 AA.

Run `pnpm lint`, `pnpm typecheck` and `pnpm test` at the cited head. Merge the relevant spec before any new implementation work.
