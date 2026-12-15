# Tasks: Accounts and sign-in

**Input**: [spec.md](./spec.md), [plan.md](./plan.md). Retrospective evidence and remaining work for [PR #23](https://github.com/JetProc/dadeul/pull/23) at `b26790b`.

## Follow-up work

- [ ] T001 Add per-IP rate limiting to `POST /auth/email/start` and `POST /auth/email/verify` in
      `apps/server/src/auth/` (today only per-address limits exist), with e2e tests in
      `apps/server/test/auth.e2e-spec.ts`
- [ ] T002 Decide whether a cookie-authenticated write without an `Origin` header should be
      rejected in `apps/server/src/auth/auth.guard.ts`; if yes, implement and test it
- [ ] T003 [P] Wire `signInWithSystemBrowser` in the native shell once bridge `auth.openBrowser`
      (#14) and an OAuth provider (#20) exist; store the bearer token with bridge `secureStorage`
- [ ] T004 [P] Track styling of `SignInPage` and `SignOutPage` separately from the mock screens in #12

## Dependencies

- T003 depends on #14 and #20.
- T004 is separate from the mock screens in [008-web-chat-ui](../008-web-chat-ui/tasks.md).

## Implementation evidence

- [x] T005 Trace the implementation in `apps/server/src/auth/auth.guard.ts` to the scope in the plan. Checked items describe the cited head only.

## Acceptance tests

### User Story 1

- [x] T006 [US1] US1.1 — apps/server/test/auth.e2e-spec.ts and apps/server/src/auth/crypto.spec.ts — request and six digits.

- [ ] T007 [US1] US1.2 — apps/server/test/auth.e2e-spec.ts and apps/server/src/auth/crypto.spec.ts — first use and cookie. Add production Secure and clock-boundary tests.

- [x] T008 [US1] US1.3 — apps/web/src/pages/SignInPage.test.tsx — prompt after first verification.

- [x] T009 [US1] US1.4 — apps/server/test/auth.e2e-spec.ts — revoke session and disconnect socket.

### User Story 2

- [x] T010 [US2] US2.1 — apps/server/src/auth/auth.guard.spec.ts — public bypass, missing, invalid and valid credentials.

- [x] T011 [US2] US2.2 — apps/server/test/app.e2e-spec.ts and apps/server/test/auth.e2e-spec.ts — refused handshake and cookie/token success.

- [x] T012 [US2] US2.3 — apps/server/src/auth/auth.guard.spec.ts — foreign origin denied.

### User Story 3

- [ ] T013 [US3] US3.1 — apps/server/test/auth.e2e-spec.ts — bearer delivery covered. Add persistence and deletion tests against the real native bridge.

- [x] T014 [US3] US3.2 — apps/server/test/auth.e2e-spec.ts and apps/web/src/api/native-handoff.test.ts — PKCE exchange and redirect.

## Remaining work and dependencies

- [ ] T015 Test a structured allow-list across SMTP errors, dev outbox URLs and auth failures in apps/server/test/auth.e2e-spec.ts. Verify TLS on SMTP, database and client connections.
- [ ] T016 Define and test physical cleanup of expired credentials and development outbox entries in apps/server/src/auth/ while preserving hourly limits. Test production outbox exclusion, expiry and replay.
- [ ] T017 Complete the security review in .github/PULL_REQUEST_TEMPLATE.md for auth, sessions or privacy-guard as applicable. Verify secrets, TLS and logging before integration.
- [ ] T018 Automate accessibility checks for apps/web/src/pages/ and verify keyboard order, target sizes and contrast against WCAG 2.2 AA.

### User Story 4 - Outstanding acceptance condition

- [ ] T019 [US4] US4.1 — apps/server/test/auth.e2e-spec.ts — capture normal and failure logs.

Run `pnpm lint`, `pnpm typecheck` and `pnpm test` at the cited head. Run server tests again with DATABASE_URL set to an isolated migrated PostgreSQL database. Otherwise database suites skip. Merge the relevant spec before any new implementation work.
