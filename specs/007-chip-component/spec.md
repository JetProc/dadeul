# Feature Specification: Chip and ChipRow

**Feature**: `007-chip-component`
**Created**: 2026-12-16
**Status**: Retrospective draft for [PR #19](https://github.com/JetProc/dadeul/pull/19) at `efd5d98`
**Issue**: [#13](https://github.com/JetProc/dadeul/issues/13)
**Input**: #13 requires three variants, tests and a screenshot. #19 supplies the components and local preview instructions. The PR body contains no screenshot. #22 consumes these chips.

## User Scenarios & Testing

### User Story 1 - Read an explanation (Priority: P1)

**Independent Test**: apps/web/src/components/Chip.test.tsx with isolated fixtures.

**Acceptance Scenarios**

1. **US1.1** **Given** a fact, guard or mute label, **When** the chip renders, **Then** text and matching token classes are present.
2. **US1.2** **Given** no variant, **When** the chip renders, **Then** it defaults to fact.

### User Story 2 - Group explanations (Priority: P2)

**Independent Test**: apps/web/src/components/Chip.test.tsx with isolated fixtures.

**Acceptance Scenarios**

1. **US2.1** **Given** multiple chips and a label, **When** the row renders, **Then** a named group uses wrapping layout with a four-pixel gap.

### User Story 3 - Outstanding acceptance condition (Priority: P1)

**Status**: Open under the constitution or original issue. The cited PR does not satisfy this condition.

**Independent Test**: apps/web/src/components/Chip.test.tsx — add rendered contrast checks for all variants.

**Acceptance Scenarios**

1. **US3.1** **Given** all three chips, **When** their computed styles are measured, **Then** each text and background pair reaches 4.5:1 without rounding.

### Edge Cases

An omitted variant asserts a fact. Callers must choose mute explicitly for neutral notes. Long labels cannot break inside the chip.

## Requirements

### Functional Requirements

- **FR-001**: Use blue fact only for verified owner context, green guard only for server protection and grey mute for neutral notes. Do not add icons or emoji.
- **FR-002**: Use medium 10.5px text, 2px vertical and 7px horizontal padding, a 5px radius and no internal wrapping.
- **FR-003**: Wrap chips as a group with 4px gaps and an optional accessible name.

### Key Entities

- **Rendered label and optional group name** from Caller.

## Privacy Impact

| Data                                   | Source | Disclosure level / visibility scope | Who can see it                        | Hidden from                                          | Stored? Retention |
| -------------------------------------- | ------ | ----------------------------------- | ------------------------------------- | ---------------------------------------------------- | ----------------- |
| Rendered label and optional group name | Caller | Already public explanation          | Anyone viewing the containing message | Raw evidence and hidden values must stay server-side | DOM lifetime only |

- **privacy-guard functions involved**: None. The caller supplies safe labels, never raw filter findings. A chip cannot verify a claim.
- **New stored fields**: None.
- **Logged**: No logging added. Never log input, output or personal data.
- **External actions**: None.

## Success Criteria

- **SC-001**: All three labels use the corresponding token pair, with fact as the default.
- **SC-002**: A labeled row exposes one accessible group and preserves each chip as a single unit.

## Assumptions

The host supplies Korean labels with verified meaning. See [open work](./tasks.md).
