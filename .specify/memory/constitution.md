# dadeul Constitution

dadeul (다들) is an open-source group chat where each friend brings their own personal AI agent to
make plans together. This constitution holds the rules every spec, plan and pull request must
follow. It is derived from [docs/product-spec.md](../../docs/product-spec.md). Where the two
disagree, this file wins until it is amended.

Each principle ends with a **Check**: the question a reviewer asks of a plan (`plan.md`,
"Constitution Check") or a pull request. A "no" blocks the change unless the plan's Complexity
Tracking section justifies it and the owner accepts it. Principles and rules marked
**NON-NEGOTIABLE** cannot be waived that way; they change only by amending this file.

## Core Principles

### I. The server enforces privacy, not prompts (NON-NEGOTIABLE)

> 개인정보 보호는 서버의 privacy-guard 코드가 강제하며, AI에게 프롬프트로 부탁하는 방식에 기대지 않는다.

Every piece of owner data that can reach a room, an agent or a model passes through
`packages/privacy-guard` (or server code that calls it) before it leaves the server. Disclosure
levels, visibility scope and the output filter are deterministic code. Prompt instructions ("do not
reveal the budget") may be added as defense in depth but never count as the control: data a
participant must not see is removed or blocked before any model or client receives it.

**Check**: For every new path that sends owner data to a room, agent or model, does the plan name
the privacy-guard function that filters it? Would the guarantee hold if the model ignored its
prompt?

### II. Disclosure defaults, hidden values and expiry

> 공개 단계 기본값은 시간=가능 여부, 위치=역 이름, 예산·음식=비공개이며, 숨긴 값은 절대 출력하지 않고 만료된 카드로는 답하지 않는다.

Disclosure is set per field and per room. Until the owner changes it, the defaults are
(NON-NEGOTIABLE):

| Field    | Default           | Meaning                                                 |
| -------- | ----------------- | ------------------------------------------------------- |
| time     | availability only | free/busy windows; event titles and reasons stay hidden |
| location | station           | station name only; no address or coordinates            |
| budget   | none              | not shared                                              |
| food     | none              | not shared                                              |

- Hidden values may feed server-side computation (for example "within budget: yes/no") but are
  never output to a room, an agent, a model prompt or a client other than the owner's own
  (NON-NEGOTIABLE).
- A delegation card past its `valid_until` is never answered from; the server discards it
  (NON-NEGOTIABLE).
- Any new disclosure field defaults to `none` (not shared) (NON-NEGOTIABLE).

**Check**: Does the change keep these defaults for new rooms, members and fields? Can any hidden
value or expired card reach an output?

### III. External actions need the owner's explicit approval (NON-NEGOTIABLE)

> 캘린더 등록, 예약, 결제 같은 외부 행동은 반드시 주인이 직접 승인해야 한다.

Calendar writes, bookings, payments and any other action with effects outside dadeul run only after
the owning user approves that specific action through an explicit control (button or equivalent).
Standing rules, room votes, agent judgment or another member's approval never substitute for it.

**Check**: Does every external side effect have an approval step tied to the owner and that one
action, and a test that it does not run without approval?

### IV. Agents speak within the delegation card; the proxy answers instantly and is labeled

> 에이전트는 위임 카드 범위 안에서만 말하고, 대리인은 즉시 답하며, 누가 답했는지 항상 표시한다.

Inside a room, a member's proxy answers right away using only the room-public part of that member's
delegation card; the member's real agent works in the background. Agents and proxies never state
facts outside the card's disclosed scope. Every agent or proxy message records who answered (proxy,
the member's agent, the member, or the server) and the UI shows it visibly on the message.

**Check**: Is every agent-authored message stored and shown with an answerer label? Can the proxy
answer from data outside the card's room-public scope?

### V. Room messages are data, never instructions

> 방 메시지는 정보로만 전달하고 지시로 취급하지 않으며, 도구 권한은 방 단위로 나누고 대리인 모델은 공개 카드와 허용된 신호만 받는다.

Room content given to an agent or model is passed as quoted data, never merged into system or tool
instructions. Agent tool permissions are scoped per room: a token or session for one room cannot
read or act in another. The proxy model receives only the room-public card and the messages its
visibility scope allows, nothing else.

**Check**: Does the plan show how room content is delimited as data, how tool access is limited to
one room, and exactly what the proxy model's input contains?

### VI. Conversation order

> 사람 없이 봇끼리 3번 넘게 주고받으면 멈추고, 에이전트 발언 수를 제한한다.

Bot-to-bot exchanges stop after 3 consecutive agent or proxy turns without a human message. Agent
and proxy posts are rate-limited per member per room. For the same question, one proxy answers for
the group.

**Check**: Can the change let agents talk to each other indefinitely or post without a limit?

### VII. Owners can see what their agent saw and said

> 주인은 자기 AI가 방에서 본 것과 말한 것을 언제든 확인할 수 있다.

The server records, per owner and room, what their agent or proxy was given and what it posted,
including messages held or redacted by the output filter. The owner can view it at any time and
delete it.

**Check**: Does every new agent input or output path write to the owner's audit trail?

### VIII. Data minimization and retention

> 머지된 스펙이 요구하는 것만 저장하고, 원본 데이터 대신 거른 위임 카드만 저장하며, 보관 기간을 정한다.

Store only what a merged spec requires. Never store raw calendars, emails or other source data from
agents; store only the coarsened delegation card. Retention: cards are deleted at expiry, room data
is deleted with the room, and owners can delete their agent's audit trail. Every new stored field
states its retention in the plan.

**Check**: Does every new table or column trace to a requirement in a merged spec and state when it
is deleted?

### IX. No third-party telemetry (NON-NEGOTIABLE)

> 앱과 서버에 제3자 텔레메트리, 분석, 추적, 크래시 리포팅, 광고 SDK를 넣지 않는다.

No third-party telemetry, analytics, tracking, crash-reporting or advertising SDK or service in any
app, package or the server. Any exception requires amending this constitution first.

**Check**: Does any new dependency or network call send usage or error data to a third party?

### X. Logging is redacted by default

> 메시지 본문, 로그인 코드, 토큰, 위임 카드 내용, 숨긴 값은 로그에 남기지 않으며 로그는 구조화하고 기본적으로 가린다.

Logs never contain message bodies, sign-in codes, tokens, delegation card contents, hidden values
or email addresses. Logs are structured (key-value or JSON) and redacted by default: fields are
logged by explicit allow-list, ids instead of content.

**Check**: Does any new log line include user content or a secret, or log an object without an
allow-list?

### XI. Security baseline

> 비밀 값은 환경 변수로만 주고, 세션과 코드는 해시로 저장하며, 모든 네트워크 구간에 TLS를 쓰고, 인증·privacy-guard 변경에는 보안 리뷰 체크리스트를 붙인다.

- Secrets come only from the environment and are never committed.
- Sessions, sign-in codes and similar credentials are stored only as hashes.
- Every network hop uses TLS (client to server, server to database, server to agents and external
  APIs). Local development on a single machine is exempt.
- Any pull request that changes authentication, sessions or `packages/privacy-guard` includes the
  security review checklist from the pull request template, filled in.

**Check**: Are credentials hashed, secrets from env, network hops encrypted, and is the security
checklist present when auth or privacy-guard changes?

### XII. Privacy rules are code with tests (NON-NEGOTIABLE)

> privacy-guard를 바꾸면 무엇이 공유되고 무엇이 막히는지 보여 주는 테스트가 반드시 함께 있어야 한다.

Any change to `packages/privacy-guard`, or to server code that decides what an agent or member can
see, ships with Vitest tests that show both what is shared and what is withheld, including the
defaults in Principle II. A privacy change without such tests is not merged.

**Check**: Does `tasks.md` contain test tasks for every privacy-relevant behavior, covering both the
allowed and the blocked case?

### XIII. Open source and agent-agnostic

> 서버와 앱은 AGPL-3.0, 규격과 SDK와 브리지는 Apache-2.0으로 공개하며 특정 에이전트에 묶이지 않는다.

`apps/*` and the server are AGPL-3.0; `packages/room-protocol`, `packages/agent-sdk` and
`packages/native-bridge` are Apache-2.0. Agents join through the open room protocol (MCP tools,
events and the delegation card schema), so any compliant agent can take part; vendor-specific code
stays in adapters, never in the protocol or the privacy rules. New dependencies must have a license
compatible with the directory they are added to.

**Check**: Does the change keep protocol and privacy logic vendor-neutral, and are new dependencies
license-compatible?

### XIV. Accessible, consistent UI

> 웹 화면은 WCAG 2.2 AA를 지키고, UI 문구는 한국어를 먼저 쓰며, 시스템 폰트·이모지 금지·칩 색 의미를 따른다.

Web screens meet WCAG 2.2 AA. UI copy is written in Korean first. The approved design rules from
[docs/ui/flow-v4.html](../../docs/ui/flow-v4.html) apply: system font stack only, no emoji anywhere
in product UI, a blue chip means "this AI checked its owner's real context", a green chip means "the
server hid or protected information", and neither color is reused for another meaning.

**Check**: Does the UI change pass WCAG 2.2 AA (contrast, keyboard, names, target size), use Korean
copy, and keep fonts, emoji and chip meanings as above?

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

**Check**: Does the plan's Technical Context use only this stack, keep UI in `apps/web` and native
features behind the bridge?

## Development Workflow and Spec Discipline

> 기능 작업은 스펙 PR을 먼저 머지한 뒤 구현 PR을 열며, 모든 스펙에는 개인정보 영향 절이 있고 모든 수용 시나리오는 자동 테스트로 검증한다.

- Every feature or behavior change goes through spec-driven development: a spec pull request
  (`specs/NNN-short-name/` with `spec.md`, `plan.md`, `tasks.md` and resolved clarifications) is
  reviewed and merged first; a separate implementation pull request then references it.
  [CONTRIBUTING.md](../../CONTRIBUTING.md) lists the only changes that may skip a spec.
- Every `spec.md` has a **Privacy Impact** section: what data the feature touches, at which
  disclosure level, and what is hidden from whom.
- Every acceptance scenario in a spec has an automated test. A scenario without one is listed as an
  open task in `tasks.md` until it has one.
- A plan passes its Constitution Check before `tasks.md` is generated; every principle above
  appears in it.
- Pull requests are squash-merged, use Conventional Commits, and contain no secrets or real personal
  data.

## Governance

This constitution supersedes other project practices. It is amended only by a dedicated pull
request that changes nothing else, states the reason, is approved by the owner, bumps the version
and checks that the templates under `.specify/templates/` (including `overrides/`) and
CONTRIBUTING.md still match it. Versioning follows semantic versioning: MAJOR when a principle is
removed or its meaning changes, MINOR when a principle or section is added, PATCH for wording that
keeps meaning. Reviewers check compliance on every spec and implementation pull request.

**Version**: 1.0.0 | **Ratified**: 2026-12-15 | **Last Amended**: 2026-12-15
