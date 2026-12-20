# 구현 계획 — 개인 AI 연결 온보딩 게이트와 해제 정책

**Branch**: `docs/046-personal-ai-gate-spec` | **Date**: 2026-12-21 | **Spec**: [명세](./spec.md)

**Input**: `/specs/046-personal-ai-gate/spec.md`

## 요약

헌법 v3.0.0의 개인 AI 연결 전용 서비스 원칙을 서버·Prisma·웹에 나눠 구현한다. 서버에는 활성 개인 AI 연결의 단일 정본 판정(`PersonalAiGateService`), `GET /api/auth/me`의 `aiGate` 계약, `GET /api/agent-connections`의 실제 상태, 사용자 범위 `ai.connection.changed` 이벤트, 방 없는 계정 단위 `035` 링크와 방별 명시적 `AgentRoomBinding`, 초대 의도 보존, 공통 트랜잭션 쓰기 가드, 연결 없는 자동 사정 카드 대리 답변 중지, `044` 심사 예외를 넣는다. 웹에는 온보딩·읽기 전용 라우팅과 UI, 소켓·포커스·재연결 재조회, 계정 단위 링크 연결 화면, 초대 미연결자 복귀 흐름, 재연결 후 자동 재전송 금지를 넣는다. 구현은 PR 3A(서버·Prisma 마이그레이션·테스트 fixture·044 회귀)와 PR 3B(웹 UI·컴포넌트/라우터 테스트)로 나눈다.

## 기술 환경 (Technical Context)

**Language/Version**: TypeScript ~6.0.3, Node.js 22 이상(`.nvmrc`)
**Primary Dependencies**: NestJS 12, Prisma 7, PostgreSQL, socket.io, React, Vite, TanStack Query, Zustand, Tailwind CSS v4, Vitest, Biome. 새 의존성은 추가하지 않는다.
**Storage**: PostgreSQL. 기존 `AgentGrant`·`OAuthToken`·`ConnectionLink`·`AgentConnectionEvent`를 확장하고 `AgentRoomBinding`·`InviteIntent` 테이블과 `ConnectionLink.roomId` nullable 마이그레이션을 추가한다.
**Testing**: Vitest 단위·컴포넌트 테스트, `apps/server/test` NestJS e2e(격리 PostgreSQL), `apps/web/src` Vitest/jsdom, 기존 `review-login`·`review-video`·`oauth`·`mcp` 회귀 e2e. 시간은 기존 `CLOCK` 주입과 고정 시계로 제어한다.
**Target Platform**: `apps/server`(Node 22), `apps/web`(브라우저·Expo WebView), 기존 mobile shell은 웹 변경을 그대로 사용한다.
**Project Type**: 웹 앱 + API 서버 + 공유 패키지 모노레포
**Performance Goals**: 쓰기 요청마다 정본 판정 1회 추가(인덱스 조회), 읽기 전용 전환 후 쓰기 403까지 추가 지연 최소화, 소켓 상태 이벤트는 사용자 소켓에만 1회 발행. 차단 요청은 DB 쓰기·모델 호출 전에 거절한다.
**Constraints**: 헌법 v3.0.0, 기존 보안·privacy-guard·039·037·SDD 원칙 유지. 테스트용 운영 우회 플래그 금지. 제품 UI는 `apps/web`에만 두고 WCAG 2.2 AA·펠트 디자인 시스템(038)을 따른다.
**Scale/Scope**: 계정당 연결 1개, 방별 바인딩 N개, 초대 의도 TTL 30분, 새 서버 모듈 2개(게이트·초대), 라우트 가드 1개, 웹 화면·컴포넌트 수정 및 `/invite/:code` 추가. 2개 구현 PR(3A·3B)로 분할한다.

## 헌법 점검 (Constitution Check)

0단계 조사 전 통과하고 1단계 설계 후 재점검한다. 각 행에 Pass, N/A(이유 필수), Fail과 근거를 적는다.

| 원칙                                                        | 결과 | 근거                                                                                                                                                                                |
| ----------------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I. 서버에서 개인정보 보호 강제(예외 불가)                   | Pass | 게이트·초대 응답은 방 정보·토큰·방 이름을 노출하지 않고, 기존 카드·기억·방 데이터 경로는 privacy-guard를 그대로 거친다. 초대 의도는 서버 비공개다.                                  |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)              | Pass | 새 공개 필드·기본값을 추가하지 않는다. 사정 카드·기억·카드 경로의 기존 기본값과 `coarsenCard`·`checkOutput`·`filterForScope`를 유지하고 숨긴 값은 게이트·초대 응답에도 넣지 않는다. |
| III. 외부 행동 승인(예외 불가)                              | Pass | 046은 외부 행동을 추가하지 않는다. 기존 037·012의 주인 단일 행동 승인 흐름을 그대로 두고 연결만으로 자동 실행 권한을 만들지 않는다.                                                 |
| IV. 카드 범위와 답변자 표시                                 | Pass | 사정 카드·기억장은 연결된 개인 AI 맥락 저장소로만 쓰고 연결 없는 자동 대리 답변을 중지한다. 기존 답변자 기록·표시와 공개 범위는 유지한다.                                           |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용        | Pass | 방별 `AgentRoomBinding`과 현재 멤버십으로만 AI 도구 접근을 허용하고, 계정 단위 연결·레거시 `roomId`가 다른 방 권한으로 확대되지 않는다.                                             |
| VI. 대화 질서                                               | Pass | 기존 012·036 발화 상한·대표 규칙을 변경하지 않는다. 게이트는 쓰기 상한과 별개로 연결 없음만 차단한다.                                                                               |
| VII. 주인의 에이전트 입출력 열람·삭제                       | Pass | 기존 018 감사 기록을 유지하고 게이트 거부 로그에는 사유 코드·ID만 남긴다. 사용자 데이터 임의 삭제 없음.                                                                             |
| VIII. 데이터 최소화와 보관                                  | Pass | `AgentRoomBinding`·`InviteIntent`는 최소 참조·시각만 저장하고 공백·만료·소비·삭제 시점을 명세 FR-010–FR-013·FR-020–FR-025와 개인정보 영향 표에 적었다.                              |
| IX. 제3자 텔레메트리 금지(예외 불가)                        | Pass | 새 의존성·외부 호출을 추가하지 않는다. 초대·게이트는 자체 서버에서 처리한다.                                                                                                        |
| X. 허용 목록 기반 구조화 로그                               | Pass | 로그는 이벤트·사유 코드·ID·시각만 허용한다. 초대 코드·링크·토큰·해시·방 이름·메시지·이메일을 남기지 않는다.                                                                         |
| XI. 보안 기준                                               | Pass | 비밀 값은 기존 환경 변수·해시 저장을 따르고 초대 의도 토큰도 해시로 저장한다. 세션·CSRF·Origin 검증을 유지하고 044 심사 예외를 정확한 세션·계정·방 교집합으로 제한한다.             |
| XII. 개인정보 규칙 테스트(예외 불가)                        | Pass | 정본 판정·바인딩·읽기 전용·초대 비노출·자동 답변 중지의 허용·차단 양쪽 e2e/단위 테스트를 tasks.md에 둔다. privacy-guard 변경은 없다.                                                |
| XIII. 오픈 소스와 에이전트 독립성                           | Pass | OAuth MCP·페어링·링크를 동등한 수단으로 유지하고 공급자별 분기를 만들지 않는다. 새 의존성 없음.                                                                                     |
| XIV. 접근성과 일관성을 갖춘 UI                              | Pass | 읽기 전용 배너·재연결 버튼·비활성 컨트롤·초대 참여 확인은 펠트 디자인 시스템과 WCAG 2.2 AA(44px, 16px, 4.5:1, 키보드·이름·색 외 상태)를 따른다.                                     |
| XV. 개인 AI 연결 전용 서비스와 사정 카드·기억장             | Pass | 활성 연결 정본·온보딩 게이트·방 없는 계정 단위 선연결·읽기 전용 예외·초대 의도 보존·044 예외 한정·카드/기억장 역할 한정을 명세 FR-001–FR-040으로 직접 구현한다.                     |
| 기술 제약                                                   | Pass | NestJS·Prisma·PostgreSQL·React·Vite·TanStack Query·socket.io·Vitest만 사용한다.                                                                                                     |
| 명세 규칙(개인정보 영향과 수용 시나리오별 자동 테스트 작업) | Pass | `spec.md`에 Privacy Impact와 35개 수용 시나리오, 각 시나리오의 테스트 작업을 tasks.md에 연결했다. 구현은 명세 PR 병합 뒤 3A·3B 별도 PR로 진행한다.                                  |

## 프로젝트 구조

- 문서 — `specs/046-personal-ai-gate/spec.md`, `plan.md`, `tasks.md`. 기존 035·038·040·041·026·043의 충돌 조항에는 헌법 v3.0.0 및 이 명세로 대체된다는 짧은 HTML 주석을 남긴다.
- 서버(PR 3A):
  - 새 모듈 — `apps/server/src/personal-ai-gate/personal-ai-gate.module.ts`, `personal-ai-gate.service.ts`, `personal-ai-gate.guard.ts`, `personal-ai-gate.errors.ts`; `apps/server/src/invite/invite-intent.service.ts`, `invite.controller.ts`, `invite.module.ts`.
  - 스키마·마이그레이션 — `apps/server/prisma/schema.prisma`, `apps/server/prisma/migrations/<timestamp>_personal_ai_gate/migration.sql`.
  - 수정 — `auth/auth.controller.ts`(`aiGate`), `auth/auth.types.ts`·`auth/review-accounts.ts`(심사 예외 판별), `oauth/connections.controller.ts`(상태), `oauth/tokens.service.ts`(정본·이벤트·토큰 상태), `oauth/oauth.controller.ts`(이벤트·계정 단위), `pairing/link.service.ts`·`link.controller.ts`(nullable `roomId`·계정 단위 링크), `pairing/pairing.service.ts`·`pairing-tokens.ts`(계정 단위 응답), `chat/rooms.service.ts`(방 바인딩·나가기), `chat/rooms.controller.ts`(join 의도 소비·`ai-access`), `chat/chat.gateway.ts`(소켓 쓰기 가드·이벤트), `chat/realtime.service.ts`(사용자 이벤트), `situation-card/direct-situation-reply.ts`·`chat/messages.service.ts`(자동 답변 중지), `privacy/privacy-settings.controller.ts`·`room-policy.controller.ts`·`held-messages.controller.ts`·`cards/cards.controller.ts`·`scheduling/scheduling.controller.ts`·`delegation/vote-delegation.module.ts`(쓰기 가드·축소 판별), `memory/memory.controller.ts`·`audit/audit.controller.ts`(삭제 허용).
  - 테스트 — 새 `apps/server/test/personal-ai-gate.e2e-spec.ts`, `apps/server/src/personal-ai-gate/personal-ai-gate.service.spec.ts`, `apps/server/test/invite-intent.e2e-spec.ts`; 기존 `auth`·`oauth`·`pairing`·`connection-links`·`join-onboarding`·`chat`·`scheduling`·`vote-delegation`·`cards`·`privacy-settings`·`situation-card`·`memory-book`·`memory-boundary`·`audit`·`account-deletion`·`review-login`·`review-video`·`mcp` e2e와 `apps/server/test/helpers.ts` fixture 정비.
- 웹(PR 3B):
  - 새/수정 — `apps/web/src/router.tsx`(`/invite/:code`), `auth-routes.tsx`, `components/RequireAuth.tsx`(게이트·온보딩 리다이렉트), `api/auth.ts`(`Me.aiGate`), `api/agents.ts`(상태·계정 단위 링크·이벤트 재조회), `api/chat-socket.ts`/`api/live-room-api.ts`(`ai.connection.changed`), `features/connect/ConnectLink.tsx`(방 없는 링크 옵션), `pages/AgentConnectionsPage.tsx`(활성/만료/철회 표시), `pages/ConnectAgentPage.tsx`(방별 허용 안내 문구), `pages/ChatRoomPage.tsx`·`components/Composer.tsx`·`pages/RoomPrivacySettingsPage.tsx`·관련 요청·투표·승인·보드 컴포넌트(읽기 전용 UI), `pages/InvitePage.tsx`(신규), `lib`의 허용 목록 상수.
  - 테스트 — 새 `apps/web/src/features/gate/AiGateGuard.test.tsx`, `apps/web/src/pages/InvitePage.test.tsx`, 기존 `pages/AgentConnectionsPage.test.tsx`, `features/connect/ConnectLink.test.tsx`, `pages/ChatRoomPage.test.tsx`, `pages/RoomLayout.test.tsx`, `pages/Scheduling.test.tsx`, `pages/RoomEntry.test.tsx`, `pages/RoomPrivacySettingsPage.test.tsx`, `pages/SituationCardPage.test.tsx`, `pages/AccountSettingsPage.test.tsx`, `api/chat-session.test.tsx` 갱신.

## 설계 상세

### 1. 활성 개인 AI 연결 정본

- `PersonalAiGateService.evaluate(tx, userId, now)` 하나를 정본으로 두고 `/api/auth/me`, `/api/agent-connections`, `PersonalAiGateGuard`/트랜잭션 검증, 초대 의도 조회, 자동 사정 답변, 소켓 이벤트가 모두 호출한다.
- 판정 조건은 명세 FR-001·FR-002 그대로다. `AgentGrant` transport 허용 목록, access 토큰(`revokedAt = null`, `expiresAt > now`, `pairingState != superseded`) 또는 정상 갱신 가능 refresh 토큰(`revokedAt = null`, `expiresAt > now`, `pairingState != superseded`, `pairingRefreshExpiresAt` 미경과, `ConnectionLink` revoked/locked 아님, 이상 차단 이력의 유효 grant 아님)을 확인한다. `OAuthClient`·미교환 코드·미교환 링크·읽기 전용 승인·이력만 있는 행은 세지 않는다. `pairingRefreshExpiresAt`은 `pairing_code`·`connection_link`에만 적용하고 `mcp_oauth`는 refresh 토큰 자체 만료를 쓴다.
- `activeGrantCount`는 활성 grant 수다. 현재 `AgentGrant.userId` unique 제약을 유지하므로 0/1이지만 계산은 count로 일반화한다. 레거시 `roomId != null` grant도 토큰이 유효하면 계정 게이트에는 포함하되, 방 AI 접근 권한 계산에는 `AgentRoomBinding`만 사용한다.
- `GET /api/auth/me`의 `MeResponse` 타입과 웹 `Me` 타입에 `aiGate: { connected: boolean; activeGrantCount: number }`를 추가한다. `GET /api/agent-connections`는 각 grant의 토큰 상태를 조회해 `active`와 `status`(`active`/`expired`/`revoked`)를 계산한다. 비활성 grant도 숨기지 않고 반환하며 토큰 해시·원문은 반환하지 않는다.
- grant 생성·claim·교체·회수·삭제·토큰 재사용 삭제·이상 차단·링크 잠금/철회·연결 해제 등 상태 변경 커밋 뒤 `RealtimeService.emitToUser(userId, 'ai.connection.changed', { aiGate, changedAt })`를 호출한다. 이벤트 payload에는 ID·provider·토큰·방 이름을 넣지 않는다.

### 2. Prisma 마이그레이션과 방별 바인딩

- `ConnectionLink.roomId`를 nullable로 바꾼다(기존 방 한정 링크는 값 유지, 계정 단위 링크는 null). `Room` 관계가 필요하면 nullable relation을 추가하되 기존 삭제 규칙(`Room` 삭제 시 링크·바인딩 정리)을 유지한다.
- 새 `AgentRoomBinding`(구현 모델명은 3A에서 확정) 모델을 추가한다. 필드: `id`, `grantId`(FK `AgentGrant` cascade), `userId`(FK `User` cascade), `roomId`(FK `Room` cascade), `createdAt`(허용 시각), `revokedAt?`(선택적 소프트 해제; 단순 삭제와 동일한 유효성 판정). `@@unique([grantId, roomId])`, `@@index([userId, roomId])`, `@@index([roomId])`. 활성 바인딩은 `revokedAt IS NULL`이고, 방 나가기·방 삭제·grant 교체/삭제·계정 삭제 시 정리한다.
- 새 `InviteIntent` 모델: `id`, `tokenHash @unique`, `roomId`(FK `Room` cascade), `userId?`(로그인 뒤 연결, FK `User` cascade), `createdAt`, `expiresAt`(생성+30분), `consumedAt?`. `@@index([userId, expiresAt])`, `@@index([expiresAt])`. 원래 초대 코드·토큰 원문은 저장하지 않는다.
- 마이그레이션 백필: 기존 레거시 `AgentGrant.roomId != null`은 그 방에 대한 바인딩 1개만 생성한다. 기존 활성 `mcp_oauth`·`pairing_code` grant는 기존 OAuth 동의가 “지금 내가 속한 모든 방”을 명시했으므로 마이그레이션 시점 현재 멤버십 방에 바인딩을 백필한다. 계정 단위 `connection_link`는 기존에 없으며 새 claim부터는 바인딩 0개로 시작한다. 백필 뒤에도 `AgentGrant.roomId`는 레거시 참조로 남기되 권한 확대에 쓰지 않는다. 나가기 시 해당 방 바인딩을 지우고 `roomId == R`인 레거시 grant의 `roomId`만 null로 정리하되 grant·토큰은 삭제하지 않는다.
- `ConnectionLink` 발급·승인·claim: `roomId = null`이면 멤버십 검사 없이 진행하고 claim 시 grant `roomId = null`, 바인딩 0개로 만든다. `roomId = R`이면 기존처럼 R 멤버십을 확인하고 claim 시 grant `roomId = null`과 R 바인딩 1개를 만든다(기존 응답의 `room_id`는 R 유지). grant 교체 시 기존 grant의 바인딩은 cascade로 정리되어 새 claim의 명시 승인만 남는다. `PairingTokenBody`·`/pair/claim`의 `room_id`를 nullable로 확장한다.
- `GET`/`PUT /api/rooms/:roomId/ai-access` 계약은 명세 FR-011을 따른다. `GET`은 `{ allowed }`만 반환하고 다른 구성원 정보를 노출하지 않는다. 방 멤버 본인 grant에만 적용한다.

### 3. 서버 쓰기 가드와 읽기 전용

- `PersonalAiGateGuard` 또는 공통 서비스 `assertActivePersonalAi(tx, userId, now)`가 정본 판정과 방 바인딩·멤버십을 트랜잭션 안에서 확인한다. HTTP 필터는 `HttpException(403, { error: 'ai_connection_required', message, reconnect_url: '/settings/agents/connect' })`로 변환하고, 소켓은 `ChatAck` error `{ code: 'ai_connection_required', message, reconnect_url }`로 반환한다.
- 각 쓰기 서비스의 기존 트랜잭션/잠금 안에서 가드를 호출해 경합을 막는다. 컨트롤러 decorator만으로 끝내지 않고 서비스 내부에서 재검증한다. 차단 목록은 명세 FR-029와 아래 매트릭스로 고정하고, 새 쓰기 라우트가 생기면 같은 테스트 매트릭스를 갱신한다.
- 읽기 전용 허용: 방 목록·상세·메시지 history, 메모리·감사·보류 목록·카드 목록 조회. 안전 동작: 나가기, 축소 방향 privacy/policy(`isNarrowingOnly` 헬퍼로 검증; 축소·동일만 허용, 확대는 차단), 보류 reject, 본인 후보 거절/삭제·기억 삭제·감사 삭제·카드 삭제, 승인 reject, 연결·위임 철회/삭제, 로그아웃, 계정 탈퇴, 재연결 경로.
- 차단 HTTP: `POST /api/rooms`, 비구성원 `POST /api/rooms/join`, 요청 생성/투표/투표 삭제/확정/취소/승인 재요청, 승인 approve, 위임 propose/decision/execute, 카드 저장, `ai-access` allowed:true, 보류 approve/revise, 공개 확대 privacy/policy. 소켓 `message.send`·`mention.retry` 차단, `ping`/`ready`/`message.history` 허용.
- 연결 해제 시나리오에서 기존 방을 강제 퇴장시키지 않으므로 `rooms.leave` 외의 멤버십 삭제 경로를 추가하지 않는다. `library`의 기존 `removeMember`는 실제 나가기·방 삭제에만 쓴다.
- `direct-situation-reply.ts`의 컨텍스트 생성과 `MessagesService`의 자동 사정 답변 트리거에서 대상 주인의 활성 연결을 확인한다. 없으면 규칙·모델·게시·감사 0건으로 null을 반환한다. 기존 039·037·공개 범위 검사는 유지한다.
- `GET /agent/events`는 계정 단위 grant에서 방 바인딩을 명시한 `room_id`가 있으면 그 방만, 없으면 기존처럼 방 한정 principal만 허용하는 하위 호환 규칙을 둔다. 어느 경우에도 활성 바인딩 밖 방은 404로 거부한다.

### 4. 초대 의도 보존

- `InviteIntentService`가 해시된 불투명 토큰과 HttpOnly 쿠키를 사용한다. `POST /api/invite/intents`는 유효·무효와 무관하게 동일한 `202 { status: 'received' }`를 반환하고, 유효한 방이 있을 때만 행을 만들고 쿠키를 설정한다. `GET /api/invite/intents/current`는 연결 전에는 `{ status: 'connection_required' }`만, 연결 후 유효 의도가 있으면 `{ status: 'ready', room_name, expires_at }`만 반환한다. 만료·소비·위변조·타 사용자 의도는 동일한 `404 { error: 'invite_intent_unavailable' }`다.
- 로그인 후 `userId`를 의도에 바인딩한다. `rooms.join`은 `intent_token`(쿠키/본문)이 있으면 현재 사용자·방·만료를 확인하고, 유효하지 않으면 가입 전에 FR-024 오류로 끝낸다. 가입 성공 시 같은 트랜잭션에서 `consumedAt`을 설정하고 의도를 정리한다. 의도가 없는 직접 초대 코드 가입은 기존 계약을 유지하되 활성 연결 가드를 통과해야 한다.
- 웹 `/invite/:code`는 `POST /api/invite/intents` 호출 뒤 로그인·연결 상태에 따라 안내·연결 CTA·최소 미리보기·참여 버튼을 전환한다. 만료 카운트다운은 서버 `expires_at` 기준으로 표시하고 방 정보를 사전에 렌더하지 않는다.

### 5. 온보딩·읽기 전용 웹 UI

- `apps/web/src/features/gate/`에 `useAiGate`, `AiGateGuard`, 경로 허용 목록 상수, 재조회 훅을 둔다. `RequireAuth`는 인증을 유지하고, 보호 라우트 래퍼가 `aiGate.connected === false && rooms.length === 0`일 때 `/settings/agents/connect`로 이동시킨다. 허용 목록은 명세 FR-016의 경로를 단일 상수로 두고 라우터 테스트로 검증한다.
- `useMe`/`useAgentConnections` 쿼리를 소켓 `ai.connection.changed`·`focus`·`visibilitychange`·소켓 `ready`/재연결에서 무효화·재조회한다. 연결 목록 화면은 `active`/`status`를 표시하고 만료·철회 토큰을 연결됨으로 표시하지 않는다.
- `ConnectLink`는 방 선택이 없거나 방이 0개일 때 계정 단위 링크(`room_id: null`) 발급을 허용하고, 방이 있는 경우 기존 방 한정 링크와 방 선택을 유지한다. 연결 완료 후 `ai.connection.changed`/재조회로 온보딩을 종료한다. OAuth(`/connect-agent`)·페어링 코드 진입도 같은 화면에서 안내한다. OAuth 동의 화면의 대상 방 문구는 방별 명시 허용 정책에 맞춘다.
- `ChatRoomPage`와 관련 컴포넌트는 읽기 전용 배너·재연결 버튼을 표시하고 쓰기 컨트롤을 비활성화한다. 재연결 시 로컬 자동 전송·재시도 큐를 비우고 자동 재전송하지 않는다. 읽기·나가기·축소·삭제·거절·재연결 컨트롤의 접근성 이름과 44px/16px/4.5:1 기준을 지킨다.

### 6. 디렉터리 심사 `044` 예외

- `isDirectoryReviewException(auth, roomId)`는 `auth.reviewPortal`이 있고 `reviewAccounts().find(portal === auth.reviewPortal)`의 `userId === auth.userId`이며 `roomId === account.roomId`일 때만 참이다. 세션에 `reviewPortal`이 없는 같은 사용자의 일반 세션은 예외가 아니다.
- 온보딩 라우팅을 웹에서 예외 처리할 수 있도록 `/api/auth/me` 응답에 심사 세션·지정 방 판별용 비공개 힌트를 추가하지 않고, 웹은 기존 `SignInPage`의 `?review` 진입과 review-login 후 별도 기존 동작을 유지한다. 서버 게이트·쓰기 가드는 지정 심사 방에서만 예외를 적용하고 기존 `isReviewer`의 방 생성·가입·탈퇴·관리 기능 제한을 유지한다.
- PR 3A에서 `review-login.e2e-spec.ts`, `review-video.e2e-spec.ts`, `oauth.e2e-spec.ts`, `mcp.e2e-spec.ts`를 배포 전 필수 회귀 게이트로 실행한다. 심사 예외 테스트는 지정 방 성공, 일반 세션·다른 포털·다른 방·일반 사용자 거부를 모두 포함한다.

### 7. 구현 PR 분할

- **PR 3A — 서버·Prisma·fixture·044 회귀**
  - Prisma 스키마·마이그레이션(백필 포함), `PersonalAiGateService`·가드·이벤트, `auth/me`·`agent-connections` 계약, `035` 계정 단위 링크·`rooms.join`·방 바인딩·나가기, 초대 의도 서비스·컨트롤러, 모든 쓰기 경로 가드·축소 판별·자동 사정 답변 중지, `044` 예외와 회귀.
  - 테스트 fixture(`apps/server/test/helpers.ts` 포함)를 새 정본에 맞게 정비한다. 테스트가 게이트를 우회하는 운영 플래그를 만들지 않고 fixture에서 명시적 토큰·바인딩·심사 세션을 구성한다.
  - 검증: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter @dadeul/server db:check`, 격리 PostgreSQL e2e(`personal-ai-gate`, `invite-intent`, 기존 auth/oauth/pairing/connection-links/chat/scheduling/vote-delegation/cards/privacy/situation-card/memory/audit/account-deletion/review-login/review-video/mcp).
- **PR 3B — 웹 UI·컴포넌트/라우터 테스트**
  - 3A 병합 뒤 `router`·게이트 가드·온보딩 리다이렉트·허용 목록, 소켓·포커스 재조회, 연결 관리 상태 표시, `ConnectLink` 계정 단위 링크·세 수단 안내, `/invite/:code` 흐름, 읽기 전용 방 UI·자동 재전송 금지, `ConnectAgentPage` 문구 정렬.
  - 검증: `pnpm lint`, `pnpm typecheck`, `pnpm test`와 신규·갱신 웹 테스트(게이트·라우터·ConnectLink·AgentConnections·Invite·ChatRoom 읽기 전용·스케줄링/투표/승인/카드/보류 비활성·포커스 재조회).

### 8. 위험과 롤아웃

- 기존 OAuth·페어링 사용자의 방 접근을 갑자기 끊지 않도록 마이그레이션 백필 규칙을 명시하고, 신규 계정 단위 연결은 바인딩 0개에서 시작한다. 백필 결과와 나가기 후 grant 보존은 e2e로 검증한다.
- 쓰기 엔드포인트 누락은 테스트 매트릭스(메서드·경로·차단/허용)로 잡는다. 구현 PR에서 컨트롤러 라우트 목록과 매트릭스를 대조해 읽기·축소·삭제와 쓰기를 구분한다.
- 이벤트 발행은 트랜잭션 커밋 뒤에 하고, 발행 실패가 이미 커밋된 연결 상태를 되돌리지 않도록 기존 `RealtimeService` 패턴을 따른다. 대신 클라이언트 포커스·재조회가 누락 이벤트를 보완한다.
- `044` 회귀 실패나 기존 privacy-guard·039·037 테스트 실패가 하나라도 있으면 3A 병합·배포를 멈춘다.

## 복잡성 기록 (Complexity Tracking)

위반 없음. 모든 원칙이 Pass이며 예외 불가 항목의 완화나 헌법 개정이 필요하지 않다.
