# Tasks: Rooms and real-time chat

**Input**: [spec.md](./spec.md), [plan.md](./plan.md) and [PR #26](https://github.com/JetProc/dadeul/pull/26) at `cf2b1af`.

## Implementation evidence

- [x] T001 Trace the implementation in `apps/server/src/chat/{rooms.service,messages.service,chat.gateway,realtime.service}.ts` to the scope in the plan. Checked items describe the cited head only.

## Acceptance tests

### User Story 1

- [x] T002 [US1] US1.1 — apps/server/test/chat.e2e-spec.ts — create, join and list. Duplicate join keeps the count unchanged.

- [x] T003 [US1] US1.2 — apps/server/test/chat.e2e-spec.ts — leave and non-member HTTP/socket refusals.

### User Story 2

- [x] T004 [US2] US2.1 — apps/server/test/chat.e2e-spec.ts — isolated broadcast and member mentions.

- [x] T005 [US2] US2.2 — packages/room-protocol/src/chat.test.ts and apps/server/test/chat.e2e-spec.ts — bounds and invalid input.

### User Story 3

- [x] T006 [US3] US3.1 — apps/server/test/chat.e2e-spec.ts — restart and cursor pagination.

- [x] T007 [US3] US3.2 — apps/web/src/api/room-server.test.ts — REST, ack errors and subscription isolation.

## Remaining work and dependencies

- [ ] T008 Replace free-form errors in apps/server/src/chat/chat.gateway.ts with allow-listed structured events and test absence of bodies, tokens and invite codes.
- [ ] T009 Before agent posting, test withholding before persistence and broadcast in apps/server/src/chat/messages.service.ts and room.post. Couple #8 reads to effective scope and owner audit.
- [ ] T010 Test simultaneous devices, participant removal and visible human, proxy, agent and system labels with apps/web/src/components/MessageRow.tsx in 008.
- [ ] T011 Complete the security review in .github/PULL_REQUEST_TEMPLATE.md for auth, sessions or privacy-guard as applicable. Verify secrets, TLS and logging before integration.

### User Story 4 - Outstanding acceptance condition

- [ ] T012 [US4] US4.1 — apps/server/test/chat.e2e-spec.ts — assert allow-listed fields on error.

Run `pnpm lint`, `pnpm typecheck` and `pnpm test` at the cited head. Run server tests again with DATABASE_URL set to an isolated migrated PostgreSQL database. Otherwise database suites skip. Merge the relevant spec before any new implementation work.
