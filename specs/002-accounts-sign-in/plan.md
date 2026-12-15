# Implementation Plan: Accounts and sign-in

**Feature**: `002-accounts-sign-in` | **Date**: 2026-12-15 | **Spec**: [spec.md](./spec.md)
**Status**: Retrospective draft for [PR #23](https://github.com/JetProc/dadeul/pull/23) at `b26790b`

## Summary

`apps/server/src/auth` adds email one-time-code sign-in, hashed opaque sessions, a global guard for
HTTP and the socket handshake, and a PKCE handoff for future system-browser providers.
`apps/web/src/api` and two pages add the client side.

## Technical Context

**Language/Version**: TypeScript ~6.0, Node.js 22
**Primary Dependencies**: NestJS 12, Prisma 7, socket.io; new: `nodemailer` (+ types), approved
**Storage**: PostgreSQL; migration `20261216000000_accounts`
**Testing**: Vitest unit specs; e2e against PostgreSQL when `DATABASE_URL` is set (CI database job
runs them)
**Constraints**: logs must exclude codes, tokens and addresses; `DEV_AUTH` ignored in production

**Scope**: HTTP, socket.io, browser and native handoff. No latency target. Delivery limits are per address.

**Retention**: FR-001–005/009 include row ids and timestamps in the privacy table, plus nullable display name. Expiry invalidates credentials. No scheduled purge of expired rows is shown. See the [field inventory](./spec.md#privacy-impact).

## Constitution Check

This is a retrospective review of [PR #23](https://github.com/JetProc/dadeul/pull/23) at `b26790b` relative to `c00bd1c`. Fail marks a gap, not an approved exception. The task inventory records evidence and open work. It does not authorize implementation.

| Principle                                                                           | Result | Evidence                                                                                                       |
| ----------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------- |
| I. Server enforces privacy (NON-NEGOTIABLE)                                         | Pass   | Identity remains in auth. Only the owner receives their email.                                                 |
| II. Disclosure defaults, hidden values, expiry (NON-NEGOTIABLE parts)               | N/A    | No cards.                                                                                                      |
| III. External-action approval (NON-NEGOTIABLE)                                      | Pass   | The user requests each email. SMTP takes precedence over the development outbox.                               |
| IV. Card scope and visible answer labels                                            | N/A    | No agent-authored message displayed or sent.                                                                   |
| V. Room messages are data; per-room tool scope                                      | N/A    | No tool invocation or model prompt.                                                                            |
| VI. Conversation order                                                              | N/A    | No automated conversation loop.                                                                                |
| VII. Owner sees what their agent saw and said                                       | N/A    | No live model input or agent publication. Audit required before integration.                                   |
| VIII. Data minimization and retention                                               | Fail   | Expiry checks exist. Physical purge timing for expired rows is unspecified.                                    |
| IX. No third-party telemetry (NON-NEGOTIABLE)                                       | Pass   | No telemetry service introduced.                                                                               |
| X. Redacted structured logging                                                      | Fail   | Mailer warning is free text. Error redaction is unverified.                                                    |
| XI. Security baseline                                                               | Fail   | The cited PR body lacks the security review section required by #27. Complete it before implementation review. |
| XII. Privacy rules tested (NON-NEGOTIABLE)                                          | Pass   | auth.guard.spec.ts and database e2e cover access and refusal.                                                  |
| XIII. Open source, agent-agnostic                                                   | Pass   | Existing directory licenses and provider-neutral interfaces retained.                                          |
| XIV. Accessible, consistent UI                                                      | Fail   | Korean UI exists. Full WCAG AA verification remains open.                                                      |
| Technology constraints                                                              | Pass   | Uses the fixed stack described above.                                                                          |
| Spec discipline (Privacy Impact present; every acceptance scenario has a test task) | Pass   | Privacy table and scenario tasks present. Historical work predates spec review.                                |

Every network hop requires TLS. Only local development on a single machine is exempt. A phone reaching a development machine over a LAN requires TLS. No deployment verification is implied.

Every feature or behavior change requires a reviewed, merged spec first, followed by a separate implementation PR linking that spec. This backfill grants no exception.

## Project Structure

```text
apps/server/src/auth/
  auth.controller.ts          /auth/email/{start,verify}, /auth/me, /auth/sign-out,
                              /auth/native/{handoff,exchange}
  auth.guard.ts               global guard, @Public opt-out, cookie-write Origin check
  auth.decorators.ts          @Public(), @CurrentUser()
  socket-auth.ts              handshake check (auth.token or cookie)
  email-sign-in.service.ts    codes: TTL 10 min, 5 attempts, 5 per hour
  session.service.ts          32-byte tokens, hash stored, 30-day TTL
  identity.service.ts         findOrCreateUser(provider, subject)
  native-handoff.service.ts   PKCE S256 handoff and exchange
  mailer.ts                   Mailer interface: SMTP or dev outbox
  cookies.ts, credentials.ts, crypto.ts, auth.schemas.ts
apps/server/prisma/           users.display_name nullable; auth_identities, sessions,
                              email_challenges, native_handoffs
apps/web/src/api/             http.ts (apiFetch, ApiError), auth.ts (hooks), native-handoff.ts
apps/web/src/pages/           SignInPage.tsx, SignOutPage.tsx; components/RequireAuth.tsx
```

Shared files touched: `biome.json` (parameter decorators), `turbo.json` (`test` env
`DATABASE_URL`), `ci.yml` (database job runs server tests).

## Key design notes

- Sign-up equals sign-in; the user row is created on first successful verify.
- `POST /auth/email/start` returns 204 on successful delivery request regardless of account existence.
- Cookie-authenticated writes must come from `WEB_ORIGINS`; bearer tokens skip this because
  browsers never attach them automatically. The policy for requests without origin information remains open in T002.
- Sign-out deletes the session row and disconnects that session's sockets.

## Complexity Tracking

- **VIII** — Expiry checks exist. Physical purge timing for expired rows is unspecified. No waiver requested.
- **X** — Mailer warning is free text. Error redaction is unverified. No waiver requested.
- **XI** — The cited PR body lacks the security review section required by #27. Complete it before implementation review. No waiver requested.
- **XIV** — Korean UI exists. Full WCAG AA verification remains open. No waiver requested.
