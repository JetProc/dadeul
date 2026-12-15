# Implementation Plan: Phone number detection

**Feature**: `006-phone-number-detector` | **Date**: 2026-12-16 | **Spec**: [spec.md](./spec.md)

## Summary

#10 is the standalone detector used by #9. Its test tables use synthetic equivalents of the example formats. This change makes no delivery decision.

## Technical Context

TypeScript 6 and Vitest. Pure TypeScript regular expressions in privacy-guard. No network or storage. One input string per synchronous call.

**Retention**: None. See the [field inventory](./spec.md#privacy-impact).

## Constitution Check

This is a retrospective review of [PR #21](https://github.com/JetProc/dadeul/pull/21) at `011a793` relative to `c00bd1c`. Fail marks a gap, not an approved exception. The task inventory records evidence and open work. It does not authorize implementation.

| Principle                                                                           | Result | Evidence                                                                                                       |
| ----------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------- |
| I. Server enforces privacy (NON-NEGOTIABLE)                                         | Pass   | Sensitive matches stay with the caller. No output transport.                                                   |
| II. Disclosure defaults, hidden values, expiry (NON-NEGOTIABLE parts)               | N/A    | No cards.                                                                                                      |
| III. External-action approval (NON-NEGOTIABLE)                                      | N/A    | No external operation.                                                                                         |
| IV. Card scope and visible answer labels                                            | N/A    | No agent-authored message displayed or sent.                                                                   |
| V. Room messages are data; per-room tool scope                                      | N/A    | No tool invocation or model prompt.                                                                            |
| VI. Conversation order                                                              | N/A    | No automated conversation loop.                                                                                |
| VII. Owner sees what their agent saw and said                                       | N/A    | No live model input or agent publication. Audit required before integration.                                   |
| VIII. Data minimization and retention                                               | N/A    | No stored fields.                                                                                              |
| IX. No third-party telemetry (NON-NEGOTIABLE)                                       | Pass   | No telemetry service introduced.                                                                               |
| X. Redacted structured logging                                                      | N/A    | No new logging.                                                                                                |
| XI. Security baseline                                                               | Fail   | The cited PR body lacks the security review section required by #27. Complete it before implementation review. |
| XII. Privacy rules tested (NON-NEGOTIABLE)                                          | Pass   | phone.test.ts covers both matches and exclusions.                                                              |
| XIII. Open source, agent-agnostic                                                   | Pass   | Existing directory licenses and provider-neutral interfaces retained.                                          |
| XIV. Accessible, consistent UI                                                      | N/A    | No rendered screen.                                                                                            |
| Technology constraints                                                              | Pass   | Uses the fixed stack described above.                                                                          |
| Spec discipline (Privacy Impact present; every acceptance scenario has a test task) | Pass   | Privacy table and scenario tasks present. Historical work predates spec review.                                |

Every network hop requires TLS. Only local development on a single machine is exempt. A phone reaching a development machine over a LAN requires TLS. No deployment verification is implied.

Every feature or behavior change requires a reviewed, merged spec first, followed by a separate implementation PR linking that spec. This backfill grants no exception.

## Project Structure

Source at [PR #21](https://github.com/JetProc/dadeul/pull/21) at `011a793`

- `packages/privacy-guard/src/detectors/phone.ts`
- `packages/privacy-guard/src/detectors/span.ts`
- `packages/privacy-guard/src/index.ts`

### Design

Combine domestic, +82 and international alternatives. Check boundaries for adjacent digits and separator-linked runs. Return TextSpan offsets in JavaScript string units. Use only fabricated test data, including 500 generated mobile cases and 500 negative cases.

## Complexity Tracking

- **XI** — The cited PR body lacks the security review section required by #27. Complete it before implementation review. No waiver requested.
