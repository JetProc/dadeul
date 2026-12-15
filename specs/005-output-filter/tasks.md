# Tasks: Output filter for proxy and agent messages

**Input**: [spec.md](./spec.md), [plan.md](./plan.md) and [PR #24](https://github.com/JetProc/dadeul/pull/24) at `4d4357d`.

## Implementation evidence

- [x] T001 Trace the implementation in `packages/privacy-guard/src/output-filter.ts` to the scope in the plan. Checked items describe the cited head only.

## Acceptance tests

### User Story 1

- [x] T002 [US1] US1.1 — packages/privacy-guard/src/output-filter.test.ts — clean text and no-context cases.

- [x] T003 [US1] US1.2 — packages/privacy-guard/src/output-filter.test.ts and detectors/{phone,address,account}.test.ts — positive and negative cases.

### User Story 2

- [x] T004 [US2] US2.1 — packages/privacy-guard/src/detectors/{card,money}.test.ts and output-filter.test.ts — exact amounts, normalized terms and exceptions.

- [ ] T005 [US2] US2.2 — packages/privacy-guard/src/output-filter.test.ts — add a combined other-room and phone case alongside the mixed disclosure test.

- [x] T006 [US2] US2.3 — packages/privacy-guard/src/detectors/shared-text.test.ts and output-filter.test.ts — configurable length and overlapping windows.

## Remaining work and dependencies

- [ ] T007 Integrate checks before storage in apps/server/src/chat/messages.service.ts and room.post with authorized, unexpired context. Test allow, masked-only delivery with green labels, and zero visible rows or events on hold.
- [ ] T008 Specify owner-only audit, deletion and review in apps/server/. Test that approval alone cannot release still-hidden or cross-room values. Recheck any eligible revised output.
- [ ] T009 Test private fields outside current detectors, including food likes, and overlapping redactions in packages/privacy-guard/src/output-filter.test.ts before relying on this as a complete boundary.
- [ ] T010 Complete the security review in .github/PULL_REQUEST_TEMPLATE.md for auth, sessions or privacy-guard as applicable. Verify secrets, TLS and logging before integration.

### User Story 3 - Outstanding acceptance condition

- [ ] T011 [US3] US3.1 — apps/server/test/chat.e2e-spec.ts — exercise chat and room.post, including denial and audit deletion.

Run `pnpm lint`, `pnpm typecheck` and `pnpm test` at the cited head. Merge the relevant spec before any new implementation work.
