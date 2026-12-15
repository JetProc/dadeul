# Implementation Plan: Web chat list and room

**Feature**: `008-web-chat-ui` | **Date**: 2026-12-16 | **Spec**: [spec.md](./spec.md)

## Summary

#12 requests live rooms and sockets. #22 builds screens on an in-memory RoomApi and includes #19. #26 supplies a separate server client. The UI still needs an adapter, real subscriptions, settings, approvals and voting.

## Technical Context

TypeScript 6 and Vitest. React, Vite, TanStack Query, React Router, Tailwind CSS v4 and Testing Library. Browser and WebView targets. No persisted backend or latency target.

**Retention**: None. Isolate and clear any future live cache on sign-out and membership removal. See the [field inventory](./spec.md#privacy-impact).

## Constitution Check

This is a retrospective review of [PR #22](https://github.com/JetProc/dadeul/pull/22) at `e0a188f` relative to `efd5d98`. Fail marks a gap, not an approved exception. The task inventory records evidence and open work. It does not authorize implementation.

| Principle                                                                           | Result | Evidence                                                                                                          |
| ----------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------- |
| I. Server enforces privacy (NON-NEGOTIABLE)                                         | N/A    | Synthetic data, no server or model.                                                                               |
| II. Disclosure defaults, hidden values, expiry (NON-NEGOTIABLE parts)               | N/A    | No live cards.                                                                                                    |
| III. External-action approval (NON-NEGOTIABLE)                                      | N/A    | No external operation.                                                                                            |
| IV. Card scope and visible answer labels                                            | Fail   | Owner and service are visible. data-answered-by does not visibly label proxy versus agent.                        |
| V. Room messages are data; per-room tool scope                                      | N/A    | No tool invocation or model prompt.                                                                               |
| VI. Conversation order                                                              | N/A    | No automated conversation loop.                                                                                   |
| VII. Owner sees what their agent saw and said                                       | N/A    | No live model input or agent publication. Audit required before integration.                                      |
| VIII. Data minimization and retention                                               | Pass   | None. Isolate and clear any future live cache on sign-out and membership removal.                                 |
| IX. No third-party telemetry (NON-NEGOTIABLE)                                       | Pass   | No telemetry service introduced.                                                                                  |
| X. Redacted structured logging                                                      | N/A    | No new logging.                                                                                                   |
| XI. Security baseline                                                               | N/A    | No credential or guard changes.                                                                                   |
| XII. Privacy rules tested (NON-NEGOTIABLE)                                          | N/A    | No live access policy.                                                                                            |
| XIII. Open source, agent-agnostic                                                   | Pass   | Existing directory licenses and provider-neutral interfaces retained.                                             |
| XIV. Accessible, consistent UI                                                      | Fail   | At 10.5px, guard (#2f7d57 on #eaf5ef) is 4.486:1 and mute (#6b7280 on #f1f2f4) is 4.316:1. Both fall below 4.5:1. |
| Technology constraints                                                              | Pass   | Uses the fixed stack described above.                                                                             |
| Spec discipline (Privacy Impact present; every acceptance scenario has a test task) | Pass   | Privacy table and scenario tasks present. Historical work predates spec review.                                   |

Every network hop requires TLS. Only local development on a single machine is exempt. A phone reaching a development machine over a LAN requires TLS. No deployment verification is implied.

Every feature or behavior change requires a reviewed, merged spec first, followed by a separate implementation PR linking that spec. This backfill grants no exception.

## Project Structure

Source at [PR #22](https://github.com/JetProc/dadeul/pull/22) at `e0a188f`

- `apps/web/src/App.tsx`
- `apps/web/src/api/{room-api,mock-api,mock-data,hooks,types}.ts`
- `apps/web/src/pages/{ChatListPage,ChatRoomPage}.tsx`
- `apps/web/src/components/{MessageRow,WatchBar,Composer,CandidateVoteCard,ConfirmationCard}.tsx`

### Design

Inject RoomApi via RoomApiProvider. Get current user, rooms, room details and messages through query hooks. subscribeToRoom updates the cache from mock delivery. Map the server’s author_kind explicitly when a live adapter is added. Keep all product UI in apps/web.

## Complexity Tracking

- **IV** — Owner and service are visible. data-answered-by does not visibly label proxy versus agent. No waiver requested.
- **XIV** — At 10.5px, guard (#2f7d57 on #eaf5ef) is 4.486:1 and mute (#6b7280 on #f1f2f4) is 4.316:1. Both fall below 4.5:1. No waiver requested.
