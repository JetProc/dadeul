# Tasks: Chip and ChipRow

**Input**: [spec.md](./spec.md), [plan.md](./plan.md) and [PR #19](https://github.com/JetProc/dadeul/pull/19) at `efd5d98`.

## Implementation evidence

- [x] T001 Trace the implementation in `apps/web/src/components/Chip.tsx` to the scope in the plan. Checked items describe the cited head only.

## Acceptance tests

### User Story 1

- [x] T002 [US1] US1.1 — apps/web/src/components/Chip.test.tsx — variant table.

- [x] T003 [US1] US1.2 — apps/web/src/components/Chip.test.tsx — default variant.

### User Story 2

- [x] T004 [US2] US2.1 — apps/web/src/components/Chip.test.tsx — group role, name and layout classes.

## Remaining work and dependencies

- [ ] T005 Add computed size, wrapping and contrast tests for apps/web/src/components/Chip.tsx. Resolve guard and mute contrast in apps/web/src/index.css while retaining meaning. Capture the three variants for #13 review.

### User Story 3 - Outstanding acceptance condition

- [ ] T006 [US3] US3.1 — apps/web/src/components/Chip.test.tsx — add rendered contrast checks for all variants.

Run `pnpm lint`, `pnpm typecheck` and `pnpm test` at the cited head. Merge the relevant spec before any new implementation work.
