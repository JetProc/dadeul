# Implementation Plan: Disclosure settings and visibility scope

**Feature**: `004-disclosure-visibility` | **Date**: 2026-12-16 | **Spec**: [spec.md](./spec.md)

## Summary

#8 covers settings, room.read and member notice. #25 supplies pure policy functions. The notification flag alone delivers no notice. Storage, server enforcement, owner controls and web explanations remain open.

## Technical Context

TypeScript 6 and Vitest. Zod-free TypeScript policy helpers in privacy-guard. No database or network. One ordered pass over the supplied messages.

**Retention**: None. Future room settings must expire with membership or room deletion. Clear consent on narrowing. See the [field inventory](./spec.md#privacy-impact).

## Constitution Check

This is a retrospective review of [PR #25](https://github.com/JetProc/dadeul/pull/25) at `51d70ea` relative to `c00bd1c`. Fail marks a gap, not an approved exception. The task inventory records evidence and open work. It does not authorize implementation.

| Principle                                                                           | Result | Evidence                                                                                                       |
| ----------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------- |
| I. Server enforces privacy (NON-NEGOTIABLE)                                         | Pass   | Server-side scope selection is deterministic. Integration remains open.                                        |
| II. Disclosure defaults, hidden values, expiry (NON-NEGOTIABLE parts)               | Pass   | Availability, station, none, none. No card answers.                                                            |
| III. External-action approval (NON-NEGOTIABLE)                                      | N/A    | No external operation.                                                                                         |
| IV. Card scope and visible answer labels                                            | N/A    | No agent-authored message displayed or sent.                                                                   |
| V. Room messages are data; per-room tool scope                                      | Pass   | Filter takes a single room. Caller must authorize before filtering.                                            |
| VI. Conversation order                                                              | N/A    | No automated conversation loop.                                                                                |
| VII. Owner sees what their agent saw and said                                       | N/A    | No live model input or agent publication. Audit required before integration.                                   |
| VIII. Data minimization and retention                                               | Pass   | None. Future room settings must expire with membership or room deletion. Clear consent on narrowing.           |
| IX. No third-party telemetry (NON-NEGOTIABLE)                                       | Pass   | No telemetry service introduced.                                                                               |
| X. Redacted structured logging                                                      | N/A    | No new logging.                                                                                                |
| XI. Security baseline                                                               | Fail   | The cited PR body lacks the security review section required by #27. Complete it before implementation review. |
| XII. Privacy rules tested (NON-NEGOTIABLE)                                          | Pass   | scope.test.ts covers all scopes, consent and bans.                                                             |
| XIII. Open source, agent-agnostic                                                   | Pass   | Existing directory licenses and provider-neutral interfaces retained.                                          |
| XIV. Accessible, consistent UI                                                      | N/A    | No rendered screen.                                                                                            |
| Technology constraints                                                              | Pass   | Uses the fixed stack described above.                                                                          |
| Spec discipline (Privacy Impact present; every acceptance scenario has a test task) | Pass   | Privacy table and scenario tasks present. Historical work predates spec review.                                |

Every network hop requires TLS. Only local development on a single machine is exempt. A phone reaching a development machine over a LAN requires TLS. No deployment verification is implied.

Every feature or behavior change requires a reviewed, merged spec first, followed by a separate implementation PR linking that spec. This backfill grants no exception.

## Project Structure

Source at [PR #25](https://github.com/JetProc/dadeul/pull/25) at `51d70ea`

- `packages/privacy-guard/src/scope.ts`
- `packages/privacy-guard/src/policy.ts`
- `packages/privacy-guard/src/index.ts`

### Design

Parse settings before use. Pass resolveScope(settings, policy) to filterForScope with the authenticated owner and agent ids. changeScope returns full_room_forbidden or consent_required on refusal. Full-room policy cannot authorize a different room.

## Complexity Tracking

- **XI** — The cited PR body lacks the security review section required by #27. Complete it before implementation review. No waiver requested.
