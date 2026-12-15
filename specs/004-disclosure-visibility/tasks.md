# Tasks: Disclosure settings and visibility scope

**Input**: [spec.md](./spec.md), [plan.md](./plan.md) and [PR #25](https://github.com/JetProc/dadeul/pull/25) at `51d70ea`.

## Implementation evidence

- [x] T001 Trace the implementation in `packages/privacy-guard/src/scope.ts` to the scope in the plan. Checked items describe the cited head only.

## Acceptance tests

### User Story 1

- [x] T002 [US1] US1.1 — packages/privacy-guard/src/scope.test.ts — owner, agent and unrelated messages.

- [x] T003 [US1] US1.2 — packages/privacy-guard/src/scope.test.ts — scope matrix, monotonicity and immutable input.

### User Story 2

- [x] T004 [US2] US2.1 — packages/privacy-guard/src/scope.test.ts — first activation and repeat.

- [x] T005 [US2] US2.2 — packages/privacy-guard/src/scope.test.ts — ban overrides consent, missing consent.

- [x] T006 [US2] US2.3 — packages/privacy-guard/src/scope.test.ts — narrowing.

- [x] T007 [US2] US2.4 — packages/privacy-guard/src/scope.test.ts — broken input and invalid dates.

## Remaining work and dependencies

- [ ] T008 Add room-scoped settings and ban storage in apps/server/prisma/schema.prisma with deletion tests, and owner-only controls and explicit consent in apps/web/src/pages/.
- [ ] T009 In apps/server/src/chat/ test room.read across rooms, immediate bans, agent mentions, owner audit and exactly one delivered member notice per activation. No unrestricted read before filtering.
- [ ] T010 Complete the security review in .github/PULL_REQUEST_TEMPLATE.md for auth, sessions or privacy-guard as applicable. Verify secrets, TLS and logging before integration.

### User Story 3 - Outstanding acceptance condition

- [ ] T011 [US3] US3.1 — apps/server/test/chat.e2e-spec.ts — integrate room.read, membership and system delivery.

Run `pnpm lint`, `pnpm typecheck` and `pnpm test` at the cited head. Merge the relevant spec before any new implementation work.
