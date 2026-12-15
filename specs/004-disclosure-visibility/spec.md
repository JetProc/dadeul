# Feature Specification: Disclosure settings and visibility scope

**Feature**: `004-disclosure-visibility`
**Created**: 2026-12-16
**Status**: Retrospective draft for [PR #25](https://github.com/JetProc/dadeul/pull/25) at `51d70ea`
**Issue**: [#8](https://github.com/JetProc/dadeul/issues/8)
**Input**: #8 covers settings, room.read and member notice. #25 supplies pure policy functions. The notification flag alone delivers no notice. Storage, server enforcement, owner controls and web explanations remain open.

## User Scenarios & Testing

### User Story 1 - Choose visibility (Priority: P1)

**Independent Test**: packages/privacy-guard/src/scope.test.ts with isolated fixtures.

**Acceptance Scenarios**

1. **US1.1** **Given** mixed chat and signals, **When** the reader selects mentions, **Then** only mentions of the owner or their agent survive.
2. **US1.2** **Given** default settings, **When** a reader requests messages, **Then** requests, votes, confirmations, system notices and mentions survive in order, ordinary chat does not.

### User Story 2 - Control full access (Priority: P1)

**Independent Test**: packages/privacy-guard/src/scope.test.ts with isolated fixtures.

**Acceptance Scenarios**

1. **US2.1** **Given** a permitted room, **When** the owner first consents to full_room, **Then** all rows qualify and notifyMembers is true only on activation.
2. **US2.2** **Given** missing consent or a room ban, **When** full access is requested or resolved, **Then** the change fails and a stored full scope resolves to schedule_signals.
3. **US2.3** **Given** existing consent, **When** the owner narrows visibility, **Then** consent is cleared even under a ban.
4. **US2.4** **Given** malformed stored settings, **When** they are parsed, **Then** invalid fields use defaults and invalid consent cannot enable full access.

### User Story 3 - Outstanding acceptance condition (Priority: P1)

**Status**: Open under the constitution or original issue. The cited PR does not satisfy this condition.

**Independent Test**: apps/server/test/chat.e2e-spec.ts — integrate room.read, membership and system delivery.

**Acceptance Scenarios**

1. **US3.1** **Given** a new full-room consent, **When** the server applies the change twice, **Then** all members receive one notice and a subsequent ban immediately hides ordinary chat.

### Edge Cases

Invalid scope falls back to schedule_signals, which can be wider than mentions. Parsing checks Date.parse. The change helper checks presence only, so callers must supply a trusted consent time.

## Requirements

### Functional Requirements

- **FR-001**: Default to availability, station, hidden budget and hidden food, with schedule_signals and no consent. Parse untrusted settings field by field.
- **FR-002**: Select messages by effective visibility without mutating, reordering or stripping additional fields.
- **FR-003**: Require consent for full access and respect a room ban at read and change time. Return a notification flag on activation. Clear consent on narrowing.

### Key Entities

- **Levels, scope, consent time and room ban** from Owner and room owner.
- **Message kind, mentions and original payload** from Caller.

## Privacy Impact

| Data                                        | Source               | Disclosure level / visibility scope | Who can see it                                     | Hidden from                               | Stored? Retention             |
| ------------------------------------------- | -------------------- | ----------------------------------- | -------------------------------------------------- | ----------------------------------------- | ----------------------------- |
| Levels, scope, consent time and room ban    | Owner and room owner | Per owner and room                  | Policy evaluator                                   | Other rooms and models                    | No persistence in this change |
| Message kind, mentions and original payload | Caller               | Effective scope                     | Only selected rows may reach the authorized reader | Ordinary unmentioned chat below full_room | Borrowed input only           |

- **privacy-guard functions involved**: `parseRoomPrivacySettings`, `changeScope`, `resolveScope`, `filterForScope`. No client can serve as the enforcement point.
- **New stored fields**: None. Future room settings must expire with membership or room deletion. Clear consent on narrowing.
- **Logged**: No logging added. Never log input, output or personal data.
- **External actions**: None.

## Success Criteria

- **SC-001**: No unmentioned ordinary chat appears under the two narrower scopes. Selected rows retain their original order.
- **SC-002**: A ban overrides consent in every read. Only the first permitted activation requests a notice.

## Assumptions

The caller supplies messages from one authorized room. See [open work](./tasks.md).
