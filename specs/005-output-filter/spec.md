# Feature Specification: Output filter for proxy and agent messages

**Feature**: `005-output-filter`
**Created**: 2026-12-16
**Status**: Retrospective draft for [PR #24](https://github.com/JetProc/dadeul/pull/24) at `4d4357d`
**Issue**: [#9](https://github.com/JetProc/dadeul/issues/9)
**Input**: #9 originally names block. The agreed library result uses redact for replaceable spans and needs_approval for held messages. #24 includes #21. Only the additional detectors and decision logic belong here. Neither room.post nor chat delivery enforces it yet.

## User Scenarios & Testing

### User Story 1 - Protect personal details (Priority: P1)

**Independent Test**: packages/privacy-guard/src/output-filter.test.ts with isolated fixtures.

**Acceptance Scenarios**

1. **US1.1** **Given** a harmless time or price, **When** the filter runs without private context, **Then** it returns allow with unchanged text and no findings.
2. **US1.2** **Given** a phone, street address or account number, **When** the filter runs, **Then** redact replaces the spans with Korean placeholders and reports offsets, reasons and labels.

### User Story 2 - Hold private disclosures (Priority: P1)

**Independent Test**: packages/privacy-guard/src/detectors/{card,money}.test.ts and output-filter.test.ts with isolated fixtures.

**Acceptance Scenarios**

1. **US2.1** **Given** private card values, **When** the message repeats a protected value, **Then** needs_approval identifies the field while public exceptions remain eligible.
2. **US2.2** **Given** copied text and a phone number, **When** both match, **Then** the hold wins and the candidate text still masks the phone.
3. **US2.3** **Given** other-room material, **When** a normalized common run reaches the configured threshold, **Then** the filter reports a copy and ignores shorter fragments.

### User Story 3 - Outstanding acceptance condition (Priority: P1)

**Status**: Open under the constitution or original issue. The cited PR does not satisfy this condition.

**Independent Test**: apps/server/test/chat.e2e-spec.ts — exercise chat and room.post, including denial and audit deletion.

**Acceptance Scenarios**

1. **US3.1** **Given** a held proposal through either posting path, **When** the room history and broadcasts are inspected, **Then** neither exposes it and only the owner can review the protected audit entry.

### Edge Cases

Missing context disables its corresponding checks. The detector skips liked foods and normalized terms shorter than two characters. A match can contain original text even after replacement. Terms in verified public context can be exempted from card matching.

## Requirements

### Functional Requirements

- **FR-001**: Classify a proposed post as allow, redact or needs_approval. Return text and ordered findings with source offsets, kind, reason, Korean label and field where applicable.
- **FR-002**: Replace phone, address and account matches with [전화번호 가림], [주소 가림] and [계좌번호 가림]. Keep untouched text intact.
- **FR-003**: Hold exact private budgets, busy titles, avoided foods, origins, standing rules and qualifying other-room copies. A hold takes precedence over replacements. Never treat the candidate text as publishing authorization.

### Key Entities

- **Proposed text and matched values** from Proxy or agent.
- **Private budget, titles, avoided foods, station and rules** from Speaker’s coarsened private card.
- **Other-room sources and public exceptions** from Authorized server context.
- **Replacement text and labels** from Decision.

## Privacy Impact

| Data                                                     | Source                           | Disclosure level / visibility scope | Who can see it                 | Hidden from                                           | Stored? Retention       |
| -------------------------------------------------------- | -------------------------------- | ----------------------------------- | ------------------------------ | ----------------------------------------------------- | ----------------------- |
| Proposed text and matched values                         | Proxy or agent                   | Server inspection                   | Filter caller only             | Room, models and logs must never receive raw findings | Transient               |
| Private budget, titles, avoided foods, station and rules | Speaker’s coarsened private card | Server only                         | Deterministic comparison       | All recipients including proxy                        | No copy retained        |
| Other-room sources and public exceptions                 | Authorized server context        | Comparison only                     | Server                         | Other rooms and model prompts                         | No persistence          |
| Replacement text and labels                              | Decision                         | Only eligible output                | Future recipients after checks | Held text hidden from members                         | No visible storage here |

- **privacy-guard functions involved**: `checkOutput`, `findPhoneNumbers`, `findAddresses`, `findAccountNumbers`, `findCardDisclosures`, `findMoneyAmounts`, `findSharedText`. Findings contain original values.
- **New stored fields**: None. A future owner-only, deletable audit must not expose another room’s source text.
- **Logged**: No logging added. Never log input, output or personal data.
- **External actions**: None. A hold does not grant permission to publish a hidden value.

## Success Criteria

- **SC-001**: Clean text is unchanged and no matched phone, address or account value remains in the tested replacements.
- **SC-002**: A private or copied match always holds the tested message, including mixed cases. A hold never authorizes delivery.

## Assumptions

The phone detector comes from [006](../006-phone-number-detector/spec.md). See [open work](./tasks.md).
