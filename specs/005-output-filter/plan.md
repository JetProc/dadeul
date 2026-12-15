# Implementation Plan: Output filter for proxy and agent messages

**Feature**: `005-output-filter` | **Date**: 2026-12-16 | **Spec**: [spec.md](./spec.md)

## Summary

#9 originally names block. The agreed library result uses redact for replaceable spans and needs_approval for held messages. #24 includes #21. Only the additional detectors and decision logic belong here. Neither room.post nor chat delivery enforces it yet.

## Technical Context

TypeScript 6 and Vitest. TypeScript, synchronous privacy-guard package. No network or database. No measured latency commitment.

**Retention**: None. A future owner-only, deletable audit must not expose another room’s source text. See the [field inventory](./spec.md#privacy-impact).

## Constitution Check

This is a retrospective review of [PR #24](https://github.com/JetProc/dadeul/pull/24) at `4d4357d` relative to `011a793`. Fail marks a gap, not an approved exception. The task inventory records evidence and open work. It does not authorize implementation.

| Principle                                                                           | Result | Evidence                                                                                                       |
| ----------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------- |
| I. Server enforces privacy (NON-NEGOTIABLE)                                         | Pass   | Deterministic decision only. Do not enable posting without server checks.                                      |
| II. Disclosure defaults, hidden values, expiry (NON-NEGOTIABLE parts)               | Pass   | Private matches are held. No publication or card ingestion here.                                               |
| III. External-action approval (NON-NEGOTIABLE)                                      | N/A    | No external operation.                                                                                         |
| IV. Card scope and visible answer labels                                            | N/A    | No agent-authored message displayed or sent.                                                                   |
| V. Room messages are data; per-room tool scope                                      | N/A    | No tool invocation or model prompt.                                                                            |
| VI. Conversation order                                                              | N/A    | No automated conversation loop.                                                                                |
| VII. Owner sees what their agent saw and said                                       | N/A    | No live model input or agent publication. Audit required before integration.                                   |
| VIII. Data minimization and retention                                               | Pass   | None. A future owner-only, deletable audit must not expose another room’s source text.                         |
| IX. No third-party telemetry (NON-NEGOTIABLE)                                       | Pass   | No telemetry service introduced.                                                                               |
| X. Redacted structured logging                                                      | N/A    | No new logging.                                                                                                |
| XI. Security baseline                                                               | Fail   | The cited PR body lacks the security review section required by #27. Complete it before implementation review. |
| XII. Privacy rules tested (NON-NEGOTIABLE)                                          | Pass   | Detector suites and output-filter.test.ts exercise positive and negative cases.                                |
| XIII. Open source, agent-agnostic                                                   | Pass   | Existing directory licenses and provider-neutral interfaces retained.                                          |
| XIV. Accessible, consistent UI                                                      | N/A    | No rendered screen.                                                                                            |
| Technology constraints                                                              | Pass   | Uses the fixed stack described above.                                                                          |
| Spec discipline (Privacy Impact present; every acceptance scenario has a test task) | Pass   | Privacy table and scenario tasks present. Historical work predates spec review.                                |

Every network hop requires TLS. Only local development on a single machine is exempt. A phone reaching a development machine over a LAN requires TLS. No deployment verification is implied.

Every feature or behavior change requires a reviewed, merged spec first, followed by a separate implementation PR linking that spec. This backfill grants no exception.

## Project Structure

Source at [PR #24](https://github.com/JetProc/dadeul/pull/24) at `4d4357d`

- `packages/privacy-guard/src/output-filter.ts`
- `packages/privacy-guard/src/detectors/{account,address,card,money,normalize,shared-text}.ts`
- `packages/privacy-guard/src/index.ts`

### Design

Use 15 normalized characters by default for shared text. Recognize road, lot and apartment forms. Account candidates need 10–14 digits in three or four hyphen groups or a nearby bank cue for a plain run. Phones take precedence. Sort spans by start then longest first at a tie. Skip overlapping replacements already started.

## Complexity Tracking

- **XI** — The cited PR body lacks the security review section required by #27. Complete it before implementation review. No waiver requested.
