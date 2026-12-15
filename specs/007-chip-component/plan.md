# Implementation Plan: Chip and ChipRow

**Feature**: `007-chip-component` | **Date**: 2026-12-16 | **Spec**: [spec.md](./spec.md)

## Summary

#13 requires three variants, tests and a screenshot. #19 supplies the components and local preview instructions. The PR body contains no screenshot. #22 consumes these chips.

## Technical Context

TypeScript 6 and Vitest. React, Tailwind CSS v4 and Testing Library in the web app. No storage or network. Three variants, no performance target.

**Retention**: None. See the [field inventory](./spec.md#privacy-impact).

## Constitution Check

This is a retrospective review of [PR #19](https://github.com/JetProc/dadeul/pull/19) at `efd5d98` relative to `c00bd1c`. Fail marks a gap, not an approved exception. The task inventory records evidence and open work. It does not authorize implementation.

| Principle                                                                           | Result | Evidence                                                                                                          |
| ----------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------- |
| I. Server enforces privacy (NON-NEGOTIABLE)                                         | N/A    | Presentation only, no owner-data transport.                                                                       |
| II. Disclosure defaults, hidden values, expiry (NON-NEGOTIABLE parts)               | N/A    | No cards.                                                                                                         |
| III. External-action approval (NON-NEGOTIABLE)                                      | N/A    | No external operation.                                                                                            |
| IV. Card scope and visible answer labels                                            | N/A    | No agent-authored message displayed or sent.                                                                      |
| V. Room messages are data; per-room tool scope                                      | N/A    | No tool invocation or model prompt.                                                                               |
| VI. Conversation order                                                              | N/A    | No automated conversation loop.                                                                                   |
| VII. Owner sees what their agent saw and said                                       | N/A    | No live model input or agent publication. Audit required before integration.                                      |
| VIII. Data minimization and retention                                               | N/A    | No stored fields.                                                                                                 |
| IX. No third-party telemetry (NON-NEGOTIABLE)                                       | Pass   | No telemetry service introduced.                                                                                  |
| X. Redacted structured logging                                                      | N/A    | No new logging.                                                                                                   |
| XI. Security baseline                                                               | N/A    | No credential or guard changes.                                                                                   |
| XII. Privacy rules tested (NON-NEGOTIABLE)                                          | N/A    | No policy decisions.                                                                                              |
| XIII. Open source, agent-agnostic                                                   | Pass   | Existing directory licenses and provider-neutral interfaces retained.                                             |
| XIV. Accessible, consistent UI                                                      | Fail   | At 10.5px, guard (#2f7d57 on #eaf5ef) is 4.486:1 and mute (#6b7280 on #f1f2f4) is 4.316:1. Both fall below 4.5:1. |
| Technology constraints                                                              | Pass   | Uses the fixed stack described above.                                                                             |
| Spec discipline (Privacy Impact present; every acceptance scenario has a test task) | Pass   | Privacy table and scenario tasks present. Historical work predates spec review.                                   |

Every network hop requires TLS. Only local development on a single machine is exempt. A phone reaching a development machine over a LAN requires TLS. No deployment verification is implied.

Every feature or behavior change requires a reviewed, merged spec first, followed by a separate implementation PR linking that spec. This backfill grants no exception.

## Project Structure

Source at [PR #19](https://github.com/JetProc/dadeul/pull/19) at `efd5d98`

- `apps/web/src/components/Chip.tsx`
- `apps/web/src/index.css`

### Design

Map fact to bg-fact-soft/text-fact, guard to bg-guard-soft/text-guard and mute to bg-fill/text-sub. Add --color-fill (#f1f2f4). Apply the optional label via aria-label on role=group.

## Complexity Tracking

- **XIV** — At 10.5px, guard (#2f7d57 on #eaf5ef) is 4.486:1 and mute (#6b7280 on #f1f2f4) is 4.316:1. Both fall below 4.5:1. No waiver requested.
