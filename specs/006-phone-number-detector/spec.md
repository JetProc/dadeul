# Feature Specification: Phone number detection

**Feature**: `006-phone-number-detector`
**Created**: 2026-12-16
**Status**: Retrospective draft for [PR #21](https://github.com/JetProc/dadeul/pull/21) at `011a793`
**Issue**: [#10](https://github.com/JetProc/dadeul/issues/10)
**Input**: #10 is the standalone detector used by #9. Its test tables use synthetic equivalents of the example formats. This change makes no delivery decision.

## User Scenarios & Testing

### User Story 1 - Locate personal numbers (Priority: P1)

**Independent Test**: packages/privacy-guard/src/detectors/phone.test.ts with isolated fixtures.

**Acceptance Scenarios**

1. **US1.1** **Given** Korean mobile, landline, VoIP and safe numbers, **When** text is scanned, **Then** supported domestic and +82 formats yield exact spans.
2. **US1.2** **Given** international numbers in a sentence, **When** text is scanned, **Then** supported plus-prefixed numbers appear in source order with exact offsets.

### User Story 2 - Avoid false alarms (Priority: P1)

**Independent Test**: packages/privacy-guard/src/detectors/phone.test.ts with isolated fixtures.

**Acceptance Scenarios**

1. **US2.1** **Given** dates, times, prices, counts, durations and longer runs, **When** text is scanned, **Then** the negative fixtures return no spans.

### Edge Cases

Spelled-out digits and short business numbers are outside scope. A plus-prefixed match must contain 8–15 digits. This is pattern recognition, not subscriber verification.

## Requirements

### Functional Requirements

- **FR-001**: Return ordered non-overlapping matches with inclusive start, exclusive end and the original substring. Do not mutate or replace the input.
- **FR-002**: Recognize Korean mobile, landline, 070 and 050x forms, optional separators, parenthesized area codes, +82 variants and supported international forms.
- **FR-003**: Avoid embedded numeric fragments and the non-phone examples in #10.

### Key Entities

- **Free text and exact number spans** from Filter caller.

## Privacy Impact

| Data                             | Source        | Disclosure level / visibility scope | Who can see it            | Hidden from                     | Stored? Retention            |
| -------------------------------- | ------------- | ----------------------------------- | ------------------------- | ------------------------------- | ---------------------------- |
| Free text and exact number spans | Filter caller | Server inspection only              | Calling detector pipeline | Room, model, logs and analytics | In memory for one invocation |

- **privacy-guard functions involved**: `findPhoneNumbers` returns sensitive values. [005](../005-output-filter/spec.md) owns replacement.
- **New stored fields**: None.
- **Logged**: No logging added. Never log input, output or personal data.
- **External actions**: None.

## Success Criteria

- **SC-001**: Each supported fixture returns its exact source slice. All 500 generated mobile samples match.
- **SC-002**: The 500 generated non-phone samples and all negative table rows yield zero matches.

## Assumptions

This library is used by [005](../005-output-filter/spec.md). See [open work](./tasks.md).
