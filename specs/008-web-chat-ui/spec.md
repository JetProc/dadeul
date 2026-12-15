# Feature Specification: Web chat list and room

**Feature**: `008-web-chat-ui`
**Created**: 2026-12-16
**Status**: Retrospective draft for [PR #22](https://github.com/JetProc/dadeul/pull/22) at `e0a188f`
**Issue**: [#12](https://github.com/JetProc/dadeul/issues/12)
**Input**: #12 requests live rooms and sockets. #22 builds screens on an in-memory RoomApi and includes #19. #26 supplies a separate server client. The UI still needs an adapter, real subscriptions, settings, approvals and voting.

## User Scenarios & Testing

### User Story 1 - Find a room (Priority: P1)

**Independent Test**: apps/web/src/pages/ChatListPage.test.tsx with isolated fixtures.

**Acceptance Scenarios**

1. **US1.1** **Given** rooms or an empty list, **When** the list opens, **Then** entries show counts, preview and room links, or an empty state.
2. **US1.2** **Given** a room link, **When** the user opens it, **Then** the title, status and watching AIs appear or a missing-room notice appears.

### User Story 2 - Follow chat (Priority: P2)

**Independent Test**: apps/web/src/pages/ChatRoomPage.test.tsx and apps/web/src/components/Avatar.test.tsx with isolated fixtures.

**Acceptance Scenarios**

1. **US2.1** **Given** people and AI messages, **When** the thread renders, **Then** own posts, other people, service badges and chips are distinguishable.
2. **US2.2** **Given** the suggestion and composer, **When** the user starts or dismisses the suggestion and sends text, **Then** start inserts @다들, blank sends are ignored and local and incoming messages appear.

### User Story 3 - Review a plan (Priority: P2)

**Independent Test**: apps/web/src/components/CandidateVoteCard.test.tsx and apps/web/src/pages/ChatRoomPage.test.tsx with isolated fixtures.

**Acceptance Scenarios**

1. **US3.1** **Given** candidate availability or a confirmed plan, **When** the card renders, **Then** the best option and attendance or the confirmed details are shown.

### User Story 4 - Outstanding acceptance condition (Priority: P1)

**Status**: Open under the constitution or original issue. The cited PR does not satisfy this condition.

**Independent Test**: apps/web/src/pages/ChatRoomPage.test.tsx — assert visible labels and accessible names, independently of data attributes.

**Acceptance Scenarios**

1. **US4.1** **Given** the same owner and service answering by proxy and by agent, **When** the messages appear without follow-up notes, **Then** each message visibly and accessibly identifies the actual answerer in Korean.

### Edge Cases

Attachments are disabled. A service name, 즉시 응답 note or data-answered-by attribute cannot reliably distinguish a proxy from the actual agent. The rules link is not a settings screen.

## Requirements

### Functional Requirements

- **FR-001**: List rooms at / with member and AI counts, time and latest message. Open /rooms/:roomId with back navigation and watching AIs.
- **FR-002**: Render human, own, system and AI rows, service badges, explanation chips and optional follow-up notes. Preserve answeredBy metadata.
- **FR-003**: Offer a dismissible suggestion, prefilling @다들, and send nonblank input on Enter. Reflect local sends and subscribed mock deliveries.
- **FR-004**: Show candidate availability, best option and confirmation details. Expose a confirmation callback without implying a completed vote.

### Key Entities

- **Names, service, room status, preview and avatars** from Synthetic fixtures.
- **Posts, composer input, attendance, confirmation and AI labels** from Local user and fixtures.

## Privacy Impact

| Data                                                          | Source                  | Disclosure level / visibility scope | Who can see it           | Hidden from                            | Stored? Retention              |
| ------------------------------------------------------------- | ----------------------- | ----------------------------------- | ------------------------ | -------------------------------------- | ------------------------------ |
| Names, service, room status, preview and avatars              | Synthetic fixtures      | Mock room                           | Browser viewer           | No real identity or source account     | In-memory mock and query cache |
| Posts, composer input, attendance, confirmation and AI labels | Local user and fixtures | Mock thread                         | Viewer of the local demo | No model or room server receives posts | In-memory only, lost on reload |

- **privacy-guard functions involved**: None in the mock. Live data must arrive prefiltered. Labels and the watch bar cannot grant access.
- **New stored fields**: None. Isolate and clear any future live cache on sign-out and membership removal.
- **Logged**: No logging added. Never log input, output or personal data.
- **External actions**: No booking, vote submission or approval. The rules link opens public documentation.

## Success Criteria

- **SC-001**: The fixture list links each room by id. Missing rooms and empty lists show distinct states.
- **SC-002**: Blank input produces zero posts. A valid send and a simulated arrival each appear in the thread.
- **SC-003**: The best option identifies availability, and a confirmed room displays its date and attendance.

## Assumptions

The demo uses [007](../007-chip-component/spec.md) with synthetic data. See [open work](./tasks.md).
