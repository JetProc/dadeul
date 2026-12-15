# dadeul Constitution

dadeul (다들) is an open-source group chat where each friend brings their own personal AI agent to
make plans together. This constitution holds the rules every spec, plan and pull request must
follow. It is derived from [docs/product-spec.md](../../docs/product-spec.md). Where the two
disagree, this file wins until it is amended.

Each principle ends with a **Check**: the question a reviewer asks of a plan (`plan.md`,
"Constitution Check") or a pull request. A "no" blocks the change unless the plan's Complexity
Tracking section justifies it and the maintainer accepts it. Principles marked NON-NEGOTIABLE
cannot be waived that way; they change only by amending this file.

## Core Principles

### I. The server enforces privacy, not prompts (NON-NEGOTIABLE)

> 개인정보 보호는 서버의 privacy-guard 코드가 강제하며, AI에게 프롬프트로 부탁하는 방식에 기대지 않는다.

Every piece of owner data that can reach a room, an agent or a model passes through
`packages/privacy-guard` (or server code that calls it) before it leaves the server. Disclosure
levels, visibility scope and the output filter are deterministic code. Instructions in a prompt
("do not reveal the budget") may be added as defense in depth but never count as the control:
data a participant must not see is removed or blocked before any model or client receives it.

**Check**: For every new path that sends owner data to a room, agent or LLM, does the plan name the
privacy-guard function that filters it? Would the guarantee still hold if the model ignored its
prompt?

### II. Disclosure defaults are the most private useful level (NON-NEGOTIABLE)

> 공개 단계 기본값: 시간은 가능 여부만, 위치는 역 이름까지, 예산과 음식은 공유하지 않는다.

Disclosure is set per field and per room. Until the owner changes it, the defaults are:

| Field    | Default            | Meaning                                                 |
| -------- | ------------------ | ------------------------------------------------------- |
| time     | availability only  | free/busy windows; event titles and reasons stay hidden |
| location | station            | station name only; no address or coordinates            |
| budget   | none               | not shared; usable only for server-side in/out checks   |
| food     | none               | not shared                                              |

Hidden values may feed server-side computation (for example "within budget: yes/no") but are never
output. A delegation card past its `valid_until` is discarded, not answered from.

**Check**: Does the change keep these defaults for new rooms, new members and new fields? Does any
new field get a default of "none" until a spec decides otherwise?

### III. External actions need the owner's explicit approval (NON-NEGOTIABLE)

> 캘린더 등록, 예약, 결제 같은 외부 행동은 반드시 주인이 직접 승인해야 한다.

Calendar writes, bookings, payments and any other action with effects outside dadeul run only after
the owning user approves that specific action through an explicit control (button or equivalent).
Standing rules, room votes, agent judgment or another member's approval never substitute for it.

**Check**: Does every external side effect in the plan have an approval step tied to the owner and to
that one action, and a test that it does not run without approval?

### IV. Agents speak within the delegation card; the proxy answers instantly and is labeled

> 에이전트는 위임 카드 범위 안에서만 말하고, 대리인은 즉시 답하며, 누가 답했는지 항상 표시한다.

Inside a room, a member's proxy answers right away using only the room-public part of that member's
delegation card; the member's real agent works in the background. Agents and proxies never state
facts outside the card's disclosed scope. Every agent or proxy message carries a label saying who
answered (proxy, the member's agent, or the member), and the UI shows it.

**Check**: Is every agent-authored message attributed with an answerer label? Can the proxy produce
an answer that uses data not in the card's room-public scope?

### V. Open source and agent-agnostic

> 서버와 앱은 AGPL-3.0, 규격과 SDK와 브리지는 Apache-2.0으로 공개하며 특정 에이전트에 묶이지 않는다.

`apps/*` and the server are AGPL-3.0; `packages/room-protocol`, `packages/agent-sdk` and
`packages/native-bridge` are Apache-2.0. Agents join through the open room protocol (MCP tools,
events and the delegation card schema), so any compliant agent can take part; vendor-specific code
stays in adapters and never in the protocol or the privacy rules. No dependency may be added whose
license is incompatible with the directory it is added to.

**Check**: Does the change keep protocol and privacy logic free of vendor-specific assumptions, and
are new dependencies license-compatible?

### VI. UI language: system fonts, no emoji, chips mean one thing

> UI는 시스템 폰트만 쓰고 이모지를 쓰지 않으며, 파란 칩은 주인의 실제 사정, 초록 칩은 서버 보호를 뜻한다.

The web app follows the approved mockup ([docs/ui/flow-v4.html](../../docs/ui/flow-v4.html)):
system font stack only, no emoji anywhere in product UI, a blue chip means "this AI checked its
owner's real context", a green chip means "the server hid or protected information". Neither color
is reused for any other meaning.

**Check**: Does the UI change introduce a web font, an emoji, or a blue/green chip with a different
meaning?

### VII. Privacy rules are code with tests (NON-NEGOTIABLE)

> privacy-guard를 바꾸면 무엇이 공유되고 무엇이 막히는지 보여 주는 테스트가 반드시 함께 있어야 한다.

Any change to `packages/privacy-guard`, or to server code that decides what an agent or member can
see, ships with Vitest tests that show both what is shared and what is withheld, including the
default levels in Principle II. A privacy change without such tests is not merged.

**Check**: Does `tasks.md` contain test tasks for every privacy-relevant behavior, written to cover
both the allowed and the blocked case?

## Technology Constraints

> 기술 스택은 고정이며, 바꾸려면 이 헌법을 먼저 개정한다.

The stack is fixed. Adding a framework, database, state library or build tool outside this list
needs a constitution amendment first.

- **Server**: NestJS 12, Prisma 7, PostgreSQL, socket.io for real-time chat.
- **Web app**: React, TypeScript, Vite, TanStack Query, Zustand, Tailwind CSS v4. All product UI
  lives in `apps/web`.
- **Mobile**: Expo shell that hosts the web app in a WebView; native capabilities only through the
  typed bridge in `packages/native-bridge`.
- **Repo**: pnpm workspaces and Turborepo; Biome for lint and format; Vitest for tests.

**Check**: Does the plan's Technical Context use only this stack, and put UI in `apps/web` and native
features behind the bridge?

## Development Workflow

> 기능 작업은 스펙 PR을 먼저 머지한 뒤 구현 PR을 연다.

- Feature work follows spec-driven development: a spec pull request (`specs/NNN-short-name/` with
  `spec.md`, `plan.md`, `tasks.md` and resolved clarifications) is reviewed and merged first; a
  separate implementation pull request then references that spec. Small fixes may skip the spec;
  [CONTRIBUTING.md](../../CONTRIBUTING.md) defines the threshold.
- Each plan fills in "Constitution Check" with the Check question of every principle above.
- Pull requests are squash-merged, use Conventional Commits, and contain no secrets or real personal
  data.

## Governance

This constitution supersedes other project practices. Amendments are made by pull request that
changes this file, states the reason, updates dependent templates or docs, and is approved by the
maintainer. Versioning follows semantic versioning: MAJOR when a principle is removed or its meaning
changes, MINOR when a principle or section is added, PATCH for wording that keeps meaning. Reviewers
check compliance on every spec and implementation pull request.

**Version**: 1.0.0 | **Ratified**: 2026-12-15 | **Last Amended**: 2026-12-15
