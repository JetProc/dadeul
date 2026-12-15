# Feature Specification: Accounts and sign-in

**Feature**: `002-accounts-sign-in`
**Created**: 2026-12-15
**Status**: Retrospective draft for [PR #23](https://github.com/JetProc/dadeul/pull/23) at `b26790b`
**Issue**: [#1](https://github.com/JetProc/dadeul/issues/1)
**Input**: Backfill. Describes what PR #23 built; it does not add behavior.

## Comparison with the original scope

#1 covers sign-in, identity on HTTP and sockets, log safety and native storage. The PR implements web sign-in and token delivery. A live secure store and system-browser return depend on #14. Agent OAuth belongs to #3.

## Summary

People sign up and sign in with a one-time code sent to their email (sign-up and sign-in are the
same flow). The server keeps opaque, revocable sessions and authenticates both HTTP requests and
socket.io connections. Web uses an HTTP-only cookie; the native client can request a bearer token. Persistent storage in the shell remains pending.

## Clarifications

### Session 2026-12-15 (decided on #1 before implementation)

- Q: Which sign-in method for M1? → A: Email one-time code; Kakao login before public launch (#20).
- Q: Session format? → A: Opaque random tokens stored only as hashes, so sign-out deletes a row.
- Q: Is the email shown to other members? → A: No. A display name is chosen after the first
  sign-in.

## User Scenarios & Testing

### User Story 1 - Sign up and sign in on the web (Priority: P1)

**Independent Test**: in a normal browser, enter an email, read the code in a test inbox, enter it,
choose a display name, land on the chat list.

**Acceptance Scenarios**:

1. **US1.1** **Given** a configured mailer and a valid address below the hourly limit, **When** the user asks for a code, **Then** the server answers 204
   and sends a 6-digit code without disclosing account existence.
2. **US1.2** **Given** the correct code within 10 minutes, **When** the user verifies, **Then** an account is
   created on first use and a session cookie (`HttpOnly`, `SameSite=Lax`, `Secure` in production) is
   set.
3. **US1.3** **Given** a first sign-in, **When** the user has no display name, **Then** the web app asks for
   one before continuing.
4. **US1.4** **Given** a signed-in user, **When** they sign out, **Then** the session is deleted and that
   session's sockets are disconnected.

### User Story 2 - Authenticated API and sockets (Priority: P1)

**Acceptance Scenarios**:

1. **US2.1** **Given** no or an invalid session, **When** calling any route not marked public, **Then** 401.
2. **US2.2** **Given** no valid `auth.token` or cookie, **When** a socket connects, **Then** the connection
   fails with `connect_error: unauthorized`.
3. **US2.3** **Given** an `Origin` outside `WEB_ORIGINS`, **When** a cookie-authenticated write arrives, **Then** 403.

### User Story 3 - Native shell session (Priority: P2)

**Acceptance Scenarios**:

1. **US3.1** **Given** the shell, **When** it verifies with `delivery: "token"`, **Then** it receives a bearer
   token to keep in bridge `secureStorage`.
2. **US3.2** **Given** a provider that must run in the system browser, **When** a signed-in page creates a
   handoff with a PKCE S256 challenge, **Then** the shell exchanges code + verifier for a bearer
   token.

### User Story 4 - Outstanding acceptance condition (Priority: P1)

**Status**: Open under the constitution or original issue. The cited PR does not satisfy this condition.

**Independent Test**: apps/server/test/auth.e2e-spec.ts — capture normal and failure logs.

**Acceptance Scenarios**

1. **US4.1** **Given** a failed SMTP request and a development sign-in, **When** logs are collected, **Then** only approved structured fields appear, with no email, code, token or body.

### Edge Cases

- Five wrong attempts invalidate a code; more than five codes per address per hour get 429.
- An expired session resolves to no user.
- The in-memory test mailer must remain disabled in production.

## Requirements

### Functional Requirements

- **FR-001**: `POST /auth/email/start` MUST send a 6-digit code valid 10 minutes, store only a
  salted SHA-256 of it, allow 5 wrong attempts and 5 codes per address per hour.
- **FR-002**: `POST /auth/email/verify` MUST create the user on first sign-in
  (`IdentityService.findOrCreateUser` via `auth_identities (provider, subject)`) and start a session
  delivered as cookie or bearer token.
- **FR-003**: Sessions MUST be random 32-byte tokens stored only as hashes, valid 30 days.
- **FR-004**: A global `AuthGuard` MUST protect every HTTP route unless marked `@Public()`; the same
  check MUST run in the socket.io handshake.
- **FR-005**: `GET/PATCH /auth/me` and `POST /auth/sign-out` MUST exist; the email MUST never be
  returned to other users.
- **FR-006**: Codes, tokens and email addresses MUST NOT be logged.
- **FR-007**: Mail goes through a `Mailer` interface: SMTP via `nodemailer` when `SMTP_URL` is set,
  an explicitly enabled test mailer when SMTP is absent outside production. Without either, delivery returns 503.
- **FR-008**: The web app MUST provide `/sign-in` (email, code, display name; `?handoff=` for the
  native flow), `/sign-out` and a `RequireAuth` wrapper around `/`.

- **FR-009**: The server MUST give a signed-in browser a single-use handoff bound to a PKCE S256 challenge. Exchange requires the matching verifier within 120 seconds.

### Key Entities

- **User**: id, display name (nullable until chosen).
- **AuthIdentity**: provider + subject → user (email now, Kakao later).
- **Session**: token hash, user, expiry.
- **EmailChallenge**: email, code hash, attempts, expiry.
- **NativeHandoff**: PKCE challenge, code hash, user.

## Privacy Impact

| Data                                                            | Source                      | Disclosure level / visibility scope | Who can see it                                               | Hidden from                                | Stored? Retention                                             |
| --------------------------------------------------------------- | --------------------------- | ----------------------------------- | ------------------------------------------------------------ | ------------------------------------------ | ------------------------------------------------------------- |
| Name, user id and identity provider/subject                     | Sign-in and profile         | Own email, shared display name      | Owner and auth service, SMTP receives destination            | Other users and agents never get the email | FR-002/005, identity cascades on account deletion             |
| Address, code hash, attempts, creation/expiry/consumption times | Email challenge             | One recipient                       | Auth service, recipient and mail transport get delivery data | Rooms and agents                           | FR-001, valid 10 minutes, hourly limit needs request history  |
| Session id, user id, token hash and timestamps                  | Server                      | One session                         | Secret returned only to signing-in client                    | Other sessions and members                 | FR-003, 30-day validity, deleted on sign-out or user deletion |
| Handoff id, user id, hash, PKCE challenge and timestamps        | Signed-in browser and shell | One exchange                        | Matching verifier holder                                     | Other clients                              | FR-009, 120 seconds or one use, user deletion cascades        |

- **privacy-guard functions involved**: None. No card or agent path. The guard resolves the session before private reads.
- **New stored fields**: FR-001–005/009 include row ids and timestamps in the privacy table, plus nullable display name. Expiry invalidates credentials. No scheduled purge of expired rows is shown.
- **Logged**: The development mailer warns with a fixed string. No structured allow-list covers all errors. Development mail delivery metadata must be excluded from access logs.
- **External actions**: The user requests each email. SMTP takes precedence over the development outbox.

## Success Criteria

- **SC-001**: A new user signs up and signs in from a normal browser (issue #1 criterion 1).
- **SC-002**: Unauthenticated requests get 401 and sockets fail to connect (criterion 2).
- **SC-003**: No passwords, tokens or personal data in logs (criterion 3).
- **SC-004**: Guard and session lifecycle covered by tests (`auth.guard.spec.ts`, `crypto.spec.ts`,
  `test/auth.e2e-spec.ts`; criterion 4).

## Assumptions

- Email delivery in production uses an SMTP provider configured by the operator.
- The sign-in screens are intentionally plain. PR #22 does not restyle them.

## Follow-ups

See [tasks.md](./tasks.md): per-IP rate limiting, native system-browser sign-in wiring (needs #14
and an OAuth provider), sign-in screen styling. Kakao login is #20.
