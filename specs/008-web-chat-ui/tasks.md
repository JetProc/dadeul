# Tasks: Web chat list and room

**Input**: [spec.md](./spec.md), [plan.md](./plan.md) and [PR #22](https://github.com/JetProc/dadeul/pull/22) at `e0a188f`.

## Implementation evidence

- [x] T001 Trace the implementation in `apps/web/src/App.tsx` to the scope in the plan. Checked items describe the cited head only.

## Acceptance tests

### User Story 1

- [x] T002 [US1] US1.1 — apps/web/src/pages/ChatListPage.test.tsx — list and empty state.

- [x] T003 [US1] US1.2 — apps/web/src/pages/ChatRoomPage.test.tsx — header, watch bar and unknown id.

### User Story 2

- [x] T004 [US2] US2.1 — apps/web/src/pages/ChatRoomPage.test.tsx and apps/web/src/components/Avatar.test.tsx — sender, badge and chip rendering.

- [x] T005 [US2] US2.2 — apps/web/src/pages/ChatRoomPage.test.tsx — suggestion, send, empty input and mock delivery.

### User Story 3

- [x] T006 [US3] US3.1 — apps/web/src/components/CandidateVoteCard.test.tsx and apps/web/src/pages/ChatRoomPage.test.tsx — availability, callback and confirmation.

## Remaining work and dependencies

- [ ] T007 Show visible Korean proxy and agent labels alongside owner and service in apps/web/src/components/MessageRow.tsx. Test rendered text and accessible names even without a follow-up note.
- [ ] T008 Replace the mock in apps/web/src/App.tsx using #23 and #26. Test real subscriptions, cache isolation, sign-out and room exit in apps/web/src/api/.
- [ ] T009 Wire candidate confirmation, add the approval card with explicit owner action, and replace the public rules link with #8 settings in apps/web/src/components/. Add denial and no-action tests.
- [ ] T010 Verify WCAG AA, keyboard, target size and safe areas in apps/web/src/pages/ on mobile and desktop. Add browser and shell automation and capture v4 screenshots.

### User Story 4 - Outstanding acceptance condition

- [ ] T011 [US4] US4.1 — apps/web/src/pages/ChatRoomPage.test.tsx — assert visible labels and accessible names, independently of data attributes.

Run `pnpm lint`, `pnpm typecheck` and `pnpm test` at the cited head. Merge the relevant spec before any new implementation work.
