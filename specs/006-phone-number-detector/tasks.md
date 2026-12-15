# Tasks: Phone number detection

**Input**: [spec.md](./spec.md), [plan.md](./plan.md) and [PR #21](https://github.com/JetProc/dadeul/pull/21) at `011a793`.

## Implementation evidence

- [x] T001 Trace the implementation in `packages/privacy-guard/src/detectors/phone.ts` to the scope in the plan. Checked items describe the cited head only.

## Acceptance tests

### User Story 1

- [x] T002 [US1] US1.1 — packages/privacy-guard/src/detectors/phone.test.ts — table and generated mobile cases.

- [x] T003 [US1] US1.2 — packages/privacy-guard/src/detectors/phone.test.ts — international, multiple and offset cases.

### User Story 2

- [x] T004 [US2] US2.1 — packages/privacy-guard/src/detectors/phone.test.ts — table and generated negatives.

## Remaining work and dependencies

- [ ] T005 Keep the downstream masking checks in packages/privacy-guard/src/output-filter.test.ts with 005. Never publish the raw spans.
- [ ] T006 Complete the security review in .github/PULL_REQUEST_TEMPLATE.md for auth, sessions or privacy-guard as applicable. Verify secrets, TLS and logging before integration.

Run `pnpm lint`, `pnpm typecheck` and `pnpm test` at the cited head. Merge the relevant spec before any new implementation work.
