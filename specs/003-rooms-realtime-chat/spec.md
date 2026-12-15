# Feature Specification: Rooms and real-time chat

**Feature**: `003-rooms-realtime-chat`
**Created**: 2026-12-16
**Status**: Retrospective draft for [PR #26](https://github.com/JetProc/dadeul/pull/26) at `cf2b1af`
**Issue**: [#2](https://github.com/JetProc/dadeul/issues/2)
**Input**: #2 covers membership, durable delivery and speaker identity. #26 builds on #23 and includes a typed web client. The screens in #22 still use mocks. Visible answerer labels and the #9 output check remain open.

## User Scenarios & Testing

### User Story 1 - Join and leave (Priority: P1)

**Independent Test**: apps/server/test/chat.e2e-spec.ts with isolated fixtures.

**Acceptance Scenarios**

1. **US1.1** **Given** a signed-in creator, **When** another user joins twice by code, **Then** both see one membership per user and the room appears in their lists.
2. **US1.2** **Given** a connected member, **When** they leave, **Then** delivery and posting stop and reads are forbidden.

### User Story 2 - Exchange messages (Priority: P1)

**Independent Test**: apps/server/test/chat.e2e-spec.ts with isolated fixtures.

**Acceptance Scenarios**

1. **US2.1** **Given** two members and an outsider, **When** one member sends a valid message, **Then** only the room receives the stored human message with deduplicated member mentions.
2. **US2.2** **Given** a blank body or excessive mentions, **When** the client sends it, **Then** the request fails validation.

### User Story 3 - Read history (Priority: P1)

**Independent Test**: apps/server/test/chat.e2e-spec.ts with isolated fixtures.

**Acceptance Scenarios**

1. **US3.1** **Given** stored posts and a restarted server, **When** a member requests older pages, **Then** history survives and each page runs oldest to newest.
2. **US3.2** **Given** a web subscriber, **When** it sends, receives and unsubscribes, **Then** refusals surface as ChatError and unrelated or later events are ignored.

### User Story 4 - Outstanding acceptance condition (Priority: P1)

**Status**: Open under the constitution or original issue. The cited PR does not satisfy this condition.

**Independent Test**: apps/server/test/chat.e2e-spec.ts — assert allow-listed fields on error.

**Acceptance Scenarios**

1. **US4.1** **Given** a room and a non-member, **When** the server logs a refused or failed event, **Then** structured fields exclude message bodies, invite codes and credentials.

### Edge Cases

Names are trimmed to 1–50 characters, messages to 1–2,000. Accept up to 20 mentions, retain only unique member ids. Page size defaults to 50 and accepts 1–100. Non-members get HTTP 403 or a forbidden ack.

## Requirements

### Functional Requirements

- **FR-001**: Create a named room with its creator, join idempotently by invite code, list by recent activity, show members and code only to members, and leave across connected devices.
- **FR-002**: Validate sends against membership and the public schema. Record the actual author separately from the attributed user. Persist through one path before broadcasting. Human sends cannot choose a different speaker.
- **FR-003**: Support member-only history over HTTP and sockets, with an exclusive before cursor and a has_more flag. Return the newest page first, oldest item first within a page.
- **FR-004**: Expose a typed client for room operations, live subscription and acknowledgement errors. The client must release listeners on unsubscribe.

### Key Entities

- **Room name, invite code, members and latest message** from Creator and participants.
- **Text, author id/kind, timestamp, kind and mentions** from Authenticated member.
- **Client correlation id** from Sender.

## Privacy Impact

| Data                                               | Source                   | Disclosure level / visibility scope | Who can see it                                          | Hidden from                      | Stored? Retention                                                |
| -------------------------------------------------- | ------------------------ | ----------------------------------- | ------------------------------------------------------- | -------------------------------- | ---------------------------------------------------------------- |
| Room name, invite code, members and latest message | Creator and participants | Membership                          | Members get details, list previews only for their rooms | Non-members, agents and models   | FR-001, room lifetime, membership deleted on leave               |
| Text, author id/kind, timestamp, kind and mentions | Authenticated member     | Room history                        | Current members including new joiners                   | Non-members and departed members | FR-002/003, until room deletion, leaving preserves earlier posts |
| Client correlation id                              | Sender                   | Live delivery                       | Receiving room clients                                  | Other rooms                      | Echo only, never persisted                                       |

- **privacy-guard functions involved**: Membership checks in `RoomsService` and the gateway protect human chat. No agent reads or writes. `filterForScope` and `checkOutput` are pending.
- **New stored fields**: FR-001 adds unique Room.inviteCode. FR-002 adds Message.kind and mentions. Both follow room deletion.
- **Logged**: Gateway errors use free text and an error name. Structured allow-list logging remains open.
- **External actions**: None.

## Success Criteria

- **SC-001**: Joining twice leaves one membership. No departed user can read or post.
- **SC-002**: Two members receive the same stored message id and outsiders receive zero events.
- **SC-003**: A restart preserves page order and contents. A removed listener receives no further messages.

## Assumptions

Authentication comes from [002](../002-accounts-sign-in/spec.md). Only human posts are exposed. See [open work](./tasks.md).
