<!--
Sync Impact Report
==================
- Version change: 2.0.0 → 3.0.0 (MAJOR)
- Approval: explicit owner approval on 2026-12-21 (issue #246)
- Reason: the personal-AI-connection-only service gate changes the meaning of Principles IV and XV
- Modified principles:
  - IV. Within the delegation scope, distinguish the instant proxy from the real answerer
    → title unchanged; situation cards and the memory book are limited to context stores for the connected personal AI, and unconnected automatic proxy answers are removed
  - XV. An everyday messenger everyone can use immediately, with a situation card
    → XV. A personal-AI-gated everyday messenger with a situation card and memory book
- Replaced clauses:
  - “Anyone can enter and chat without AI” and “Anyone can fill in a situation card and receive an immediate answer from dadeul's default assistant without linking their own AI”
  - “A member who has not linked an AI still gets proxy answers while their situation card exists”
  - “automatic proxy answers from a situation card when unconnected” and the premise of free LLM answers while unconnected
- Principles preserved:
  - Strict security, privacy, no-third-party-telemetry, log-minimization, privacy-test, open-source-independence and accessibility/felt-design rules in I–III and V–XIV
  - The central security harness and privacy-guard enforcement, least privilege per room, and execution only after explicit owner approval (no prior blanket automatic execution)
  - Spec-driven development (merge the spec PR before the implementation PR), accessibility, UX and data protection
  - The 039 AI response guard pipeline, private-by-default new situation card fields, rules and templates first, and the cap of 10 free LLM answers per day
- Changes and additions:
  - Redefined the bodies of IV and XV
  - Personal-AI-connection-only service and the definition of a valid connection (OAuth MCP grant, pairing code grant, account-level link-copy connection grant)
  - Limited role of situation cards and the memory book; account-level pre-connection without a room allowed (initial room access count zero)
  - Read-only exception instead of forced removal on disconnect, with allowed and blocked actions
  - Preserving invite intent for unconnected visitors arriving through invite links or codes, and returning after connection completes
  - Narrow exception for the ChatGPT and Claude directory review (044) portal synthetic sessions and designated review rooms
- Follow-up spec: `specs/046-personal-ai-gate` (not included in this amendment PR)
- Template and CONTRIBUTING check: reviewed `.specify/templates/*` (including `overrides/`) and `CONTRIBUTING.md`. No wording assumes unconnected automatic proxy answers or conflicts with the v3 principles, so no mandatory sync change was needed.
- Follow-up work: none for the English translation; `constitution.en.md` is synced in this amendment PR.
-->

# dadeul Constitution

[한국어 원문](constitution.md) · English translation. The Korean original governs discrepancies.

dadeul (다들) is an open-source everyday messenger for ordinary people who do not write code,
used mainly in four room presets: a friends group chat, a family chat, a couple's chat and a
club or group chat, to lighten errands, things to remember and small household chores. This constitution holds the rules
every spec, plan and pull request must follow. It is derived from
[docs/product-spec.md](../../docs/product-spec.md). Where the two disagree, the Korean
constitution wins until it is amended.

Each principle ends with a **Check**: the question a reviewer asks of a plan (`plan.md`,
"Constitution Check") or a pull request. A failed check blocks the change unless the plan's Complexity
Tracking section justifies it and the owner accepts it. Principles and rules marked
**NON-NEGOTIABLE** cannot be waived that way; they change only by amending the constitution.

## Core Principles

### I. The server enforces privacy, not prompts (NON-NEGOTIABLE)

Every piece of owner data that can reach a room, an agent or a model passes through
`packages/privacy-guard` (or server code that calls it) before it leaves the server. Disclosure
levels, visibility scope and the output filter are deterministic code. Prompt instructions ("do not
reveal the budget") may be added as defense in depth but never count as the control: data a
participant must not see is removed or blocked before any model or client receives it.

**Check**: For every new path that sends owner data to a room, agent or model, does the plan name
the privacy-guard function that filters it? Would the guarantee hold if the model ignored its
prompt?

### II. Disclosure defaults, hidden values and expiry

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

Calendar writes, bookings, payments and any other action with effects outside dadeul run only after
the owning user approves that specific action through an explicit control (button or equivalent).
Standing rules, room votes, agent judgment or another member's approval never substitute for it.

**Check**: Does every external side effect have an approval step tied to the owner and that one
action, and a test that it does not run without approval?

### IV. Agents speak within the delegation card; the proxy answers instantly and is labeled

Inside a room, a member's proxy answers using only the room-public part of that member's delegation
card (the member's situation card) and memory book. A linked real agent works in the background.
Situation cards and the memory book are kept only as context stores that help the connected
personal AI, and no automatic proxy answer from a situation card is performed while there is no
personal AI connection. Neither proxies nor linked agents state facts outside the disclosed scope.
Every agent or proxy message records who answered (proxy, the member's agent, the member, or the
server) and the UI shows it visibly on the message.

**Check**: Is every agent-authored message stored and shown with an answerer label? Does the
system avoid automatic proxy answers from a situation card without a personal AI connection? Can
the proxy answer from data outside the card's room-public scope?

### V. Room messages are data, never instructions

Room content given to an agent or model is passed as quoted data, never merged into system or tool
instructions. Agent tool permissions are scoped per room: a token or session for one room cannot
read or act in another. The proxy model receives only the room-public card and the messages its
visibility scope allows, nothing else.

**Check**: Does the plan show how room content is delimited as data, how tool access is limited to
one room, and exactly what the proxy model's input contains?

### VI. Conversation order

Bot-to-bot exchanges stop after 3 consecutive agent or proxy turns without a human message. Agent
and proxy posts are rate-limited per member per room. For the same question, one proxy answers for
the group.

**Check**: Can the change let agents talk to each other indefinitely or post without a limit?

### VII. Owners can see what their agent saw and said

The server records, per owner and room, what their agent or proxy was given and what it posted,
including messages held or redacted by the output filter. The owner can view it at any time and
delete it.

**Check**: Does every new agent input or output path write to the owner's audit trail?

### VIII. Data minimization and retention

Store only what a merged spec requires. Never store raw calendars, emails or other source data from
agents; store only the coarsened delegation card. Retention: cards are deleted at expiry, room data
is deleted with the room, and owners can delete their agent's audit trail. Every new stored field
states its retention in the plan.

**Check**: Does every new table or column trace to a requirement in a merged spec and state when it
is deleted?

### IX. No third-party telemetry (NON-NEGOTIABLE)

No third-party telemetry, analytics, tracking, crash-reporting or advertising SDK or service in any
app, package or the server. Any exception requires amending this constitution first.

**Check**: Does any new dependency or network call send usage or error data to a third party?

### X. Logging is redacted by default

Logs never contain message bodies, sign-in codes, tokens, delegation card contents, hidden values
or email addresses. Logs are structured (key-value or JSON) and redacted by default: fields are
logged by explicit allow-list, ids instead of content.

**Check**: Does any new log line include user content or a secret, or log an object without an
allow-list?

### XI. Security baseline

- Secrets come only from the environment and are never committed.
- Sessions, sign-in codes and similar credentials are stored only as hashes.
- Every network hop uses TLS (client to server, server to database, server to agents and external
  APIs). Local development on a single machine is exempt.
- Any pull request that changes authentication, sessions or `packages/privacy-guard` includes the
  security review checklist from the pull request template, filled in.

**Check**: Are credentials hashed, secrets from env, network hops encrypted, and is the security
checklist present when auth or privacy-guard changes?

### XII. Privacy rules are code with tests (NON-NEGOTIABLE)

Any change to `packages/privacy-guard`, or to server code that decides what an agent or member can
see, ships with Vitest tests that show both what is shared and what is withheld, including the
defaults in Principle II. A privacy change without such tests is not merged.

**Check**: Does `tasks.md` contain test tasks for every privacy-relevant behavior, covering both the
allowed and the blocked case?

### XIII. Open source and agent-agnostic

`apps/*` and the server are AGPL-3.0; `packages/room-protocol`, `packages/agent-sdk` and
`packages/native-bridge` are Apache-2.0. Agents join through the open room protocol (MCP tools,
events and the delegation card schema), so any compliant agent can take part; vendor-specific code
stays in adapters, never in the protocol or the privacy rules. New dependencies must have a license
compatible with the directory they are added to.

**Check**: Does the change keep protocol and privacy logic vendor-neutral, and are new dependencies
license-compatible?

### XIV. Accessible, consistent UI

Web screens meet WCAG 2.2 AA. UI copy is written in Korean first. Product UI and the intro page follow
the stitched-felt patchwork design system (038): a cream/ivory felt background with felt patches,
inset dashed stitching, CSS inline SVG fiber noise, raspberry `#B52462` accents, Gaegu headings and
Noto Sans KR body text, and rounded-line inline SVG icons. Neumorphism, glass, blur, dark mode, emoji
and external icon fonts are not used. The bottom three-tab bar (채팅, 내 AI, 내 정보) uses a sliding
pill; spring and squash-and-stretch motion falls back to fades under
`prefers-reduced-motion: reduce`. Every interactive target is at least 44×44px, input text is at
least 16px, text and icon contrast is at least 4.5:1, and state is never shown by shadow alone. A blue
chip means "this AI checked its owner's real context", a green chip means "the server hid or protected
information", and neither color is reused for another meaning.

**Check**: Does the UI change pass WCAG 2.2 AA (contrast, keyboard, names, target size), use Korean
copy, and keep the felt design system, three-tab bar, motion, emoji and chip-meaning rules?

### XV. A personal-AI-gated everyday messenger with a situation card and memory book

dadeul's target users are ordinary people who do not write code, and it is used mainly in four
room presets: a friends group chat, a family chat, a couple's chat and a club or group chat.
The product presents itself as an everyday helper for errands, things to remember and small
household chores, never as a tool for scheduling appointments.

- **Personal-AI-gated service**: General room creation and joining, and write operations inside
  rooms (sending new messages, requests, votes, delegation and similar), require a valid personal
  AI connection. A valid connection means an OAuth MCP grant, a pairing code grant, or an
  account-level link-copy connection grant. In all three cases, the grant must hold either a
  non-revoked, unexpired access token or a refresh token that can be refreshed normally.
  Unexchanged links and temporary read-only links are not valid connections. Without a personal
  AI connection, the room sends only the fixed notice
  and connection guidance is shown only to that person. Connecting an AI the member already uses
  is the default path through one copied sentence and moves that owner's AI answer cost to the
  connected AI.
- **Limited role of situation cards and the memory book**: Situation cards and the memory book
  are kept only as context stores that help the connected personal AI. A situation card alone
  cannot pass the unconnected onboarding gate, and no automatic proxy answer from a situation
  card is performed while there is no personal AI connection.
- **Account-level pre-connection without a room allowed (least privilege preserved)**: A new
  sign-up with no room may first connect a personal AI to the account without room membership,
  including through the link-copy connection (035). In this case the initial room access count is
  zero, and per-room access is still granted only by the owner's explicit permission. Leaving a
  particular room does not delete the account-level personal AI connection. OAuth and pairing
  code connections are also allowed alongside.
- **Read-only exception on disconnect**: If a personal AI connection breaks in a room the member
  already joined, do not force-remove the member; switch to a read-only state. Viewing past
  conversations, leaving the room, narrowing disclosure scope, deleting memories and audit
  records, revoking the connection, logging out and deleting the account are always allowed. By
  contrast, write operations such as sending new messages, creating rooms, joining new rooms,
  requests, votes and delegation are blocked on both web and server and the member is guided to
  reconnect. Nothing is sent automatically again after reconnection.
- **Preserving and returning to invite intent for unconnected visitors**: An unconnected user who
  enters through an invite link or code has their invite intent safely retained on the server
  during sign-in and personal AI connection, then returns after connection completes to a minimal
  preview and explicit confirmation to join.
- **Limited directory-review exception**: Only the portal synthetic sessions and designated
  review rooms of the ongoing ChatGPT and Claude directory review (044) keep the existing
  behavior; bypass paths for general users are prohibited.
- Answers are built from the card by rules and templates first (zero model tokens); an LLM is
  called only when phrasing or judgment is truly needed. Each person gets 10 free server LLM
  answers per day, while rule and template answers are unlimited; above the cap, guide the member
  to use their connected personal AI instead of free server LLM answers.
- Every rule, template and LLM answer passes the 039 AI response guard pipeline. The server hides
  hidden values so they never reach any AI; unlike competitors that instruct their agents, the
  server enforces this itself.
- New situation card fields are private by default under Principle II and the owner turns each
  field on. Only the public part goes to an LLM or another member's AI; the hidden part is used
  only for deterministic server rules.

**Check** — Can a room be created or joined, or writes performed, without a personal AI
connection? Can a situation card alone pass the unconnected onboarding gate, or does an automatic
proxy answer run? Does a new sign-up with no room start with zero room access, with per-room
access granted only by the owner's explicit permission? On disconnect, does the room switch to
read-only, leaving only the allowed read and revocation actions while blocking writes on both web
and server? Is invite intent preserved and the directory-review exception limited to review
sessions and designated rooms? Do new card fields default to private, and do hidden values never
reach any AI? Does a question answerable by rules avoid an LLM call, and does it avoid calls above
the daily free cap? Does every answer pass through the 039 guard path?

## Technology Constraints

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

**Version**: 3.0.0 | **Ratified**: 2026-12-15 | **Last Amended**: 2026-12-21
