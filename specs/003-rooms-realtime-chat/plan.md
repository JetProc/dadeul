# Implementation Plan: Rooms and real-time chat

**Feature**: `003-rooms-realtime-chat` | **Date**: 2026-12-16 | **Spec**: [spec.md](./spec.md)

## Summary

#2 covers membership, durable delivery and speaker identity. #26 builds on #23 and includes a typed web client. The screens in #22 still use mocks. Visible answerer labels and the #9 output check remain open.

## Technical Context

TypeScript 6 and Vitest. NestJS 12, Prisma 7, PostgreSQL, socket.io and socket.io-client, Zod. Two migrations add invite codes and message metadata. Real-time delivery has no numeric latency target.

**Retention**: FR-001 adds unique Room.inviteCode. FR-002 adds Message.kind and mentions. Both follow room deletion. See the [field inventory](./spec.md#privacy-impact).

## Constitution Check

This is a retrospective review of [PR #26](https://github.com/JetProc/dadeul/pull/26) at `cf2b1af` relative to `b26790b`. Fail marks a gap, not an approved exception. The task inventory records evidence and open work. It does not authorize implementation.

| Principle                                                                           | Result | Evidence                                                                                                       |
| ----------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------- |
| I. Server enforces privacy (NON-NEGOTIABLE)                                         | Pass   | Membership checks protect detail, history and posting. No agent path.                                          |
| II. Disclosure defaults, hidden values, expiry (NON-NEGOTIABLE parts)               | N/A    | Human chat only.                                                                                               |
| III. External-action approval (NON-NEGOTIABLE)                                      | N/A    | No external operation.                                                                                         |
| IV. Card scope and visible answer labels                                            | Pass   | Wire author_kind preserves the speaker. No agent UI in this slice.                                             |
| V. Room messages are data; per-room tool scope                                      | N/A    | No tool invocation or model prompt.                                                                            |
| VI. Conversation order                                                              | N/A    | No automated conversation loop.                                                                                |
| VII. Owner sees what their agent saw and said                                       | N/A    | No live model input or agent publication. Audit required before integration.                                   |
| VIII. Data minimization and retention                                               | Pass   | FR-001 adds unique Room.inviteCode. FR-002 adds Message.kind and mentions. Both follow room deletion.          |
| IX. No third-party telemetry (NON-NEGOTIABLE)                                       | Pass   | No telemetry service introduced.                                                                               |
| X. Redacted structured logging                                                      | Fail   | Gateway errors use free-form Logger strings.                                                                   |
| XI. Security baseline                                                               | Fail   | The cited PR body lacks the security review section required by #27. Complete it before implementation review. |
| XII. Privacy rules tested (NON-NEGOTIABLE)                                          | Pass   | chat.e2e-spec.ts covers member and outsider.                                                                   |
| XIII. Open source, agent-agnostic                                                   | Pass   | Existing directory licenses and provider-neutral interfaces retained.                                          |
| XIV. Accessible, consistent UI                                                      | N/A    | No rendered screen.                                                                                            |
| Technology constraints                                                              | Pass   | Uses the fixed stack described above.                                                                          |
| Spec discipline (Privacy Impact present; every acceptance scenario has a test task) | Pass   | Privacy table and scenario tasks present. Historical work predates spec review.                                |

Every network hop requires TLS. Only local development on a single machine is exempt. A phone reaching a development machine over a LAN requires TLS. No deployment verification is implied.

Every feature or behavior change requires a reviewed, merged spec first, followed by a separate implementation PR linking that spec. This backfill grants no exception.

## Project Structure

Source at [PR #26](https://github.com/JetProc/dadeul/pull/26) at `cf2b1af`

- `apps/server/src/chat/{rooms.service,messages.service,chat.gateway,realtime.service}.ts`
- `apps/server/src/auth/socket-auth.ts`
- `packages/room-protocol/src/chat.ts`
- `apps/web/src/api/{room-server,chat-socket}.ts`

### Design

After authenticated connection, join memberships before ready. POST /rooms, /rooms/join and /rooms/:id/leave update user sockets. GET /rooms, /rooms/:id and /rooms/:id/messages check the caller. message.send flows through MessagesService.post to message.new. message.history uses the same paging service. Acks carry data or invalid_input, forbidden, not_found or internal.

## Complexity Tracking

- **X** — Gateway errors use free-form Logger strings. No waiver requested.
- **XI** — The cited PR body lacks the security review section required by #27. Complete it before implementation review. No waiver requested.
