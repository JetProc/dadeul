# 작업 — 개인 AI 연결 온보딩 게이트와 해제 정책

**Input**: `/specs/046-personal-ai-gate/`의 [spec.md](./spec.md)와 헌법 점검을 통과한 [plan.md](./plan.md)

명세 병합 뒤 PR 3A(서버·Prisma 마이그레이션·테스트 fixture·044 회귀)와 PR 3B(웹 UI·컴포넌트/라우터 테스트)로 나눠 구현한다. 테스트용 운영 우회 플래그를 만들지 않고 `CLOCK`·가짜 공급자·격리 DB fixture를 사용한다.

## Phase 1 — 준비 (PR 3A)

- [x] T001 `apps/server/prisma/schema.prisma`와 새 마이그레이션 `apps/server/prisma/migrations/<timestamp>_personal_ai_gate/migration.sql`에 `ConnectionLink.roomId` nullable, `AgentRoomBinding`, `InviteIntent`(해시 토큰·초대 코드 해시, 생성 시 방 FK 없음) 및 인덱스를 추가하고, 마이그레이션 백필은 방별 명시 동의 근거가 증명된 레거시 `AgentGrant.roomId != null`의 바로 그 방 바인딩 1개만 생성한 뒤 같은 마이그레이션 트랜잭션에서 해당 `AgentGrant.roomId`를 null로 정리한다. `roomId = null` grant(`mcp_oauth`·`pairing_code` 포함)는 참여 중인 모든 방을 일괄 백필하지 않고 0개 바인딩으로 시작하게 하며, 마이그레이션 후 AI 방 접근은 `AgentRoomBinding` 테이블만을 단일 근거로 쓰고 `grant.roomId` 폴백을 허용하지 않는다. `prisma migrate deploy`와 `db:check`로 스키마·마이그레이션 일치를 확인한다.
- [x] T002 `apps/server/test/helpers.ts`와 관련 테스트 fixture를 정본 판정에 맞게 정비한다. 활성/자연 만료/명시적 철회 토큰, 방 바인딩, 미교환 링크·코드, 심사 세션을 명시적으로 만들고 운영 우회 플래그 없이 테스트가 성립하게 한다.

## Phase 2 — User Story 1: 활성 개인 AI 연결 정본·API·소켓 (PR 3A)

**목표와 독립 검증** — `PersonalAiGateService` 정본, `/api/auth/me`·`/api/agent-connections`, 사용자 범위 `ai.connection.changed`를 단위·e2e로 확인한다.

### 자동 테스트

- [x] T003 [P] [US1] US1.1 — `apps/server/src/personal-ai-gate/personal-ai-gate.service.spec.ts`·`apps/server/test/personal-ai-gate.e2e-spec.ts` — `mcp_oauth`·`pairing_code`·`connection_link`의 유효 access 토큰 보유 grant가 `connected: true`, `activeGrantCount: 1`, `/api/auth/me` 정확 스키마, `/api/agent-connections` `active: true`/`status: "active"`임을 검증한다.
- [x] T004 [P] [US1] US1.2 — 같은 테스트 파일 — `OAuthClient`만 있음, 미교환 `OAuthCode`/`PendingOAuthCode`, 미교환 `ConnectionLink`, `read_only_approved`/패스 링크, 만료·철회 grant·토큰, `AgentConnectionEvent` 이력만 있음이 `connected: false`, `activeGrantCount: 0`이고 연결 목록에서 활성으로 표시되지 않음을 검증한다.
- [x] T005 [P] [US1] US1.3 — 같은 테스트 파일 — access 토큰 만료·`expiresAt == now` 경계에서도 유효 refresh 토큰(철회 없음, 만료 전, `pairingState != superseded`, `pairing_code`·`connection_link`는 `pairingRefreshExpiresAt IS NOT NULL && > now` 필수)이 있으면 활성이고 refresh 만료·철회·superseded·`pairingRefreshExpiresAt = null`은 비활성임을 검증한다.
- [x] T006 [P] [US1] US1.4 — 같은 테스트 파일 — 철회·교체 토큰, `pairingState = superseded`, `revoked`/`locked` 링크, 이상 징후 차단 연결이 비활성이며 연결 목록 `status`가 `revoked`/`expired`로 실제와 일치함을 검증한다.
- [x] T007 [P] [US1] US1.5 — `apps/server/test/personal-ai-gate.e2e-spec.ts`·`apps/server/test/mcp.e2e-spec.ts` — 레거시 방 한정 `AgentGrant(roomId = R)`가 그 방 바인딩 1개로 이관되고 `grant.roomId`가 null로 정리된 뒤 유효 토큰이 계정 게이트는 충족하지만 R2의 AI 도구·MCP 접근은 0건이고, R 바인딩이 있는 R만 허용되며 `grant.roomId` 폴백으로 권한이 생기지 않음을 검증한다.
- [x] T008 [P] [US1] US1.6 — `apps/server/test/personal-ai-gate.e2e-spec.ts` — grant 생성·claim·철회·삭제·무효화 시 해당 사용자 소켓에만 `ai.connection.changed`가 `{ aiGate: { connected, activeGrantCount }, changedAt }`으로 발행되고 다른 사용자 소켓에는 0건임을 검증한다.
- [x] T009 [P] [US1] US1.7 (서버 계약 부분) — `apps/server/test/auth.e2e-spec.ts`·`apps/server/test/personal-ai-gate.e2e-spec.ts` — `/api/auth/me`가 인증된 요청에 `aiGate`를 항상 포함하고, 허용 목록의 인증 API(`/api/auth/*`, `/api/agent-connections/*`, `/oauth/*`, `/.well-known/*`, `/api/pair/*`, `/api/r/*`, `/invite/*`)가 게이트 차단 없이 동작함을 검증한다.

### 구현

- [x] T010 [US1] `apps/server/src/personal-ai-gate/personal-ai-gate.module.ts`·`personal-ai-gate.service.ts`·`personal-ai-gate.errors.ts`에 단일 정본 `evaluate(tx, userId, now)`와 grant 활성 판정을 구현한다. FR-001·FR-002의 제외 조건, `pairingRefreshExpiresAt IS NOT NULL && > now` 필수, 자연 만료 시 grant·바인딩 행 보존, 레거시 `roomId` 계정 게이트 동작을 포함한다.
- [x] T011 [US1] `apps/server/src/auth/auth.controller.ts`·`auth/auth.types.ts`의 `MeResponse`에 `aiGate`를 추가하고, `apps/server/src/oauth/connections.controller.ts`·`oauth/tokens.service.ts`가 grant별 실제 `active`/`status`를 계산해 반환하게 한다. 토큰 원문·해시·다른 사용자 정보는 응답에 넣지 않는다.
- [x] T012 [US1] `apps/server/src/oauth/tokens.service.ts`·`oauth/oauth.controller.ts`·`pairing/pairing.service.ts`·`pairing/link.service.ts`·`chat/realtime.service.ts`에서 grant 생성·claim·철회·삭제·무효화·토큰 재사용·이상 차단·링크 잠금/철회 커밋 뒤 사용자 범위 `ai.connection.changed`를 발행한다.

## Phase 3 — User Story 2: 방 없는 계정 단위 035 링크와 방별 허용 (PR 3A)

**목표와 독립 검증** — 계정 단위 링크 발급·claim, 명시적 바인딩, 나가기 보존, 레거시 처리, OAuth·페어링 동등성을 서버 e2e로 검증한다.

### 자동 테스트

- [x] T013 [P] [US2] US2.1 — `apps/server/test/connection-links.e2e-spec.ts`·`apps/server/test/personal-ai-gate.e2e-spec.ts` — 방 멤버십 없는 로그인 사용자의 `POST /api/pair/links` `{ room_id: null }`이 계정 단위 `ConnectionLink`를 만들고, 4자리 승인과 단발성 claim 뒤 `AgentGrant(transport=connection_link, roomId=null)`·토큰이 발급되며 바인딩 0개와 활성 연결을 검증한다.
- [x] T014 [P] [US2] US2.2 — `apps/server/test/personal-ai-gate.e2e-spec.ts`·`apps/server/test/mcp.e2e-spec.ts` — `GET /api/rooms/:roomId/ai-access`가 연결 없어도 상태 조회 `{ room_id, allowed }`를 반환하고, `PUT /api/rooms/:roomId/ai-access` `{ allowed: true }`가 계정 게이트+멤버십만으로 그 방 바인딩만 만들고 `allowed: false`가 같은 트랜잭션에서 바인딩 삭제와 일치 레거시 `grant.roomId` null 정리를 원자적으로 수행해 즉시 차단하며, 다른 방·다른 구성원·비구성원 요청이 거부되고 허용 전 AI 도구·MCP 접근은 0건임을 검증한다.
- [x] T015 [P] [US2] US2.3 — `apps/server/test/personal-ai-gate.e2e-spec.ts`·`apps/server/test/chat.e2e-spec.ts` — `POST /api/rooms/R/leave` 뒤 R의 대기 `ConnectionLink`만 취소되고 R 바인딩만 삭제되며 같은 트랜잭션에서 일치하는 레거시 `grant.roomId`도 null로 정리되고 계정 단위 grant·유효 토큰·다른 방 바인딩이 남아 `aiGate.connected`가 유지됨을 검증한다. 레거시 바인딩 삭제 뒤 R 재접근은 `grant.roomId` 폴백 없이 0건이고 grant·토큰은 유지된다.
- [x] T016 [P] [US2] US2.4 — `apps/server/test/personal-ai-gate.e2e-spec.ts` — 레거시 `roomId != null` grant는 그 방 바인딩 1개만 이관되고 마이그레이션 같은 트랜잭션에서 `grant.roomId`가 null로 정리되며, `roomId = null` 기존 OAuth·페어링 grant는 참여 중인 모든 방이 일괄 백필되지 않고 0개 바인딩으로 시작하고, 나가기·마이그레이션·권한 조회에서 다른 방 바인딩을 만들지 않고 grant·토큰이 삭제되지 않음을 검증한다.
- [x] T017 [P] [US2] US2.5 — `apps/server/test/connection-links.e2e-spec.ts`·`apps/server/test/personal-ai-gate.e2e-spec.ts` — 기존 연결이 있는 상태의 방 한정 링크 claim이 그 방 바인딩만 추가하고, 계정 단위 링크 claim이 바인딩 0개로 시작하며, 연결 교체 시 이전 grant 바인딩이 cascade 정리되고 새 claim의 명시 승인만 남음을 검증한다.
- [x] T018 [P] [US2] US2.6 — `apps/server/test/oauth.e2e-spec.ts`·`apps/server/test/pairing.e2e-spec.ts`·`apps/server/test/personal-ai-gate.e2e-spec.ts` — OAuth MCP·페어링 코드 grant가 계정 게이트를 동등하게 충족하고 방 접근은 명시적 바인딩 전까지 0개이며, 기존 `roomId = null` grant의 일괄 백필이 0건이고 세 수단의 서버 계약이 유지됨을 검증한다.
- [x] T019 [P] [US2] US2.7 — `apps/server/test/connection-links.e2e-spec.ts` — 계정 단위 링크는 방 멤버십 없이 issue/decision/claim되고 방 한정 링크는 대상 방 멤버십을 요구하며 실패 시 기존 연결을 유지함을 검증한다.
- [x] T071 [P] [US2] US2.9 — `apps/server/test/personal-ai-gate.e2e-spec.ts`·`apps/server/test/connection-links.e2e-spec.ts`·`apps/server/test/pairing.e2e-spec.ts` — 레거시 `AgentGrant.roomId = R`이 R 바인딩 1개로 이관되고 `grant.roomId`가 null로 정리된 뒤 R 멤버십이 유지된 상태에서 `PUT /api/rooms/R/ai-access` `{ allowed: false }`를 호출하면 같은 트랜잭션에서 바인딩 삭제와 일치 레거시 `grant.roomId` null 정리가 완료되고, 호출 직후·토큰 갱신 후·재연결/새 토큰 발급 후 모두 AI 도구·MCP의 R 접근이 거부되며 `grant.roomId` 폴백이나 토큰 갱신으로 권한이 회복되지 않고 grant·토큰·멤버십과 읽기 전용 읽기가 유지됨을 검증한다.

### 구현

- [x] T020 [US2] `apps/server/src/pairing/link.service.ts`·`link.controller.ts`·`pairing-tokens.ts`와 `oauth/tokens.service.ts`·`pairing/pairing.service.ts`에 nullable `roomId` 계정 단위 링크 발급·교환·승인·claim·응답(`room_id: null`)과 명시적 연결 해제/철회 시 `AgentGrant` 삭제(토큰·방별 바인딩 cascade)·대기 링크 취소를 구현한다. 계정 단위 claim은 바인딩 0개, 방 한정 claim은 그 방 바인딩 1개를 만들고 자연 만료 시 grant·바인딩 행을 보존하며 기존 첫 교환 잠금·4자리·만료·이상 징후·감사 계약을 유지한다.
- [x] T021 [US2] `apps/server/src/chat/rooms.service.ts`·`rooms.controller.ts`에 방별 `GET/PUT /api/rooms/:roomId/ai-access` 바인딩 허용·해제(응답 `{ room_id, allowed }`, CSRF·Origin, `allowed:true`는 계정 게이트+멤버십만 요구)와 나가기 시 그 방의 대기 링크만 취소·그 방 바인딩만 해제하는 처리를 구현한다. `allowed:false`와 나가기에서는 그 방 바인딩 삭제와 일치하는 레거시 `AgentGrant.roomId` null 정리를 같은 트랜잭션에서 원자적으로 수행하고, grant·토큰·다른 방 바인딩은 보존하며 `Room` 삭제 시 바인딩·링크 정리 규칙을 유지한다.
- [x] T022 [US2] `apps/server/src/mcp/mcp-tools.ts`·`mcp.controller.ts`·`mcp/agent-rest.controller.ts`에 AI/에이전트 전용 가드를 적용해 활성 연결 + 현재 `RoomMember` + 활성 `AgentRoomBinding`만 확인하고 `grant.roomId` 폴백을 허용하지 않는다. 방 인자 도구·REST·`/agent/events`는 바인딩 밖 방을 404로 거부하고 다른 방 권한을 넓히지 않는다.
- [x] T023 [US2] 기존 서버 fixture·e2e에서 “계정 단위 grant가 모든 멤버십 방을 자동 접근”을 전제하던 테스트를 명시적 바인딩 생성으로 갱신하고, 사람 동작은 방 바인딩 없이 계정 게이트만으로 성공하는 테스트 fixture를 정비한다. 테스트 편의를 위한 운영 우회 경로나 플래그를 만들지 않는다.

## Phase 4 — User Story 3: 초대 링크·코드 미연결자 의도 보존과 복귀 (PR 3A)

**목표와 독립 검증** — 초대 의도의 저장·TTL·비노출·소비·재사용 방지를 서버 e2e로 확인한다.

### 자동 테스트

- [x] T024 [P] [US3] US3.1 — `apps/server/test/invite-intent.e2e-spec.ts` — 유효 코드·무효 코드·존재하지 않는 코드·임의 문자열에 대해 `POST /api/invite/intents`가 방 존재 조회 없이 같은 `202` 응답 형태와 같은 속성의 HttpOnly `Set-Cookie`를 반환하고 해시 의도(TTL 30분)를 만들며 응답·화면 계약에 방 이름·메시지·멤버 수·방 존재 여부·코드 유효성 차이가 0건이고 멤버십이 생기지 않음을 검증한다.
- [x] T025 [P] [US3] US3.2 — 같은 테스트 파일 — 로그인 후 사용자 바인딩, 인증/활성 연결 전 `POST /api/invite/intents/resolve`가 방 존재를 조회하지 않고 일반 `invite_intent_unavailable`로 실패하며, 연결 완료 후에만 `room_name` 최소 미리보기·명시적 참여 확인·`POST /api/rooms/join` 성공과 의도 동시 소비를 검증한다.
- [x] T026 [P] [US3] US3.3 — 같은 테스트 파일 — 이미 인증·활성 연결이 있는 사용자의 `resolve` 최소 미리보기·명시적 참여·이미 멤버일 때 no-op 성공과 의도 1회 소비를 검증한다.
- [x] T027 [P] [US3] US3.4 — 같은 테스트 파일 — 만료·소비·재사용·위변조·다른 사용자/브라우저 의도·없는 코드·미인증·비활성 연결 요청이 모두 `invite_intent_unavailable` 고정 오류로 실패하고 방 존재·정보가 0건이며 상태가 불필요하게 바뀌지 않음을 검증한다.
- [x] T028 [P] [US3] US3.5 — 같은 테스트 파일 — 참여 직전 연결이 끊기면 연결 안내로 돌아가고 해석·참여 시도가 방 존재를 조회하지 않은 일반 오류로 실패하며 자동 참여·자동 재전송 0건이고, TTL 안 재연결 후 이어서 참여할 수 있고 만료 후에는 US3.4처럼 실패함을 검증한다.

### 구현

- [x] T029 [US3] `apps/server/src/invite/invite-intent.module.ts`·`invite-intent.service.ts`·`invite.controller.ts`를 추가해 해시 토큰·초대 코드 해시만 저장하는 HttpOnly 쿠키·TTL 30분·모든 코드에 동일한 저장 응답/쿠키·생성 시 방 존재 미조회·인증+활성 연결 후 `resolve` 방 검증/최소 미리보기·사용자 바인딩·만료 정리를 구현한다. 초대 코드·토큰·방 이름을 로그에 남기지 않는다.
- [x] T030 [US3] `apps/server/src/chat/rooms.controller.ts`·`rooms.service.ts`의 `join`에 계정 게이트 가드와 선택적 초대 의도 소비를 트랜잭션으로 연결한다. 의도가 있으나 만료·위변조·다른 사용자/코드 불일치·없는 코드면 가입 전에 FR-024 고정 오류로 실패하고, 성공 시 같은 트랜잭션에서 의도를 소비한다.
- [x] T031 [US3] `apps/server/src/common/privacy-logging.ts` 등 요청 로그 경로에서 `/invite/*`·`/api/invite/*`의 코드·토큰·쿼리·Referer를 가리고, 인증 흐름에서 초대 의도 쿠키가 로그인 후에도 유지되도록 연결한다. 생성 시 방 조회·유효성 검증을 하지 않도록 코드 경로를 점검한다.

## Phase 5 — User Story 4: 연결 해제 읽기 전용과 서버 쓰기 강제 (PR 3A)

**목표와 독립 검증** — 서버 공통 가드, 허용·차단 엔드포인트 매트릭스, 소켓, 경합, 자동 사정 답변 중지를 e2e로 확인한다.

### 자동 테스트

- [x] T032 [P] [US4] US4.1 — `apps/server/test/personal-ai-gate.e2e-spec.ts`·`apps/server/test/chat.e2e-spec.ts` — 참여 중 방에서 자연 토큰 만료·명시적 연결 해제/철회·이상 차단으로 연결이 끊겨도 멤버십·카드·기억·감사 데이터가 유지되고 방 목록·과거 대화 조회가 가능하며 강제 퇴장·삭제가 0건임을 검증한다. 자연 만료는 grant·바인딩 보존, 명시적 해제/철회는 grant·토큰·바인딩 cascade 삭제와 대기 링크 취소, 읽기 전용 전환을 각각 검증한다.
- [x] T033 [P] [US4] US4.2 — `apps/server/test/personal-ai-gate.e2e-spec.ts`·`apps/server/test/privacy-settings.e2e-spec.ts`·`apps/server/test/cards.e2e-spec.ts`·`apps/server/test/memory-book.e2e-spec.ts`·`apps/server/test/audit.e2e-spec.ts`·`apps/server/test/account-deletion.e2e-spec.ts` — 나가기, 축소 방향 privacy/policy, 보류 reject, 후보 거절/삭제·기억/카드/감사 삭제, 승인 reject, 방별 AI 허용 해제, 위임 철회, 명시적 연결 해제/철회(`DELETE /api/agent-connections/:id`, `POST /oauth/revoke`), 로그아웃, 계정 탈퇴, 재연결이 연결 없는 상태에서 성공하고 명시적 해제가 grant·바인딩을 cascade 삭제함을 검증한다.
- [x] T034 [P] [US4] US4.3 — `apps/server/test/personal-ai-gate.e2e-spec.ts`·`scheduling.e2e-spec.ts`·`cards.e2e-spec.ts`·`privacy-settings.e2e-spec.ts`·`vote-delegation.e2e-spec.ts` — 명세 FR-029의 모든 차단 HTTP 쓰기(요청 생성·투표·투표 삭제·확정·취소·승인 재요청·승인 approve·위임 propose/decision/execute·카드 PUT·방 생성·비구성원 join·`ai-access` allowed:true·보류 approve/revise·공개 확대 privacy/policy 포함)가 403 `{ error: 'ai_connection_required', message, reconnect_url }`로 차단되고 DB·감사·소켓 부작용 0건임을 검증한다. 계정 게이트만 있으면 같은 방 쓰기가 방별 AI 바인딩 없이 성공함도 검증한다.
- [x] T035 [P] [US4] US4.4 — `apps/server/test/personal-ai-gate.e2e-spec.ts`·`chat.e2e-spec.ts`·`mention-all.e2e-spec.ts` — 소켓 `message.send`·`mention.retry`가 `{ ok:false, error:{ code:'ai_connection_required', message, reconnect_url } }`로 거부되고 게시·프록시 호출 0건이며 `ping`·`ready`·`message.history`는 동작함을 검증한다.
- [x] T036 [P] [US4] US4.6 — `apps/server/test/personal-ai-gate.e2e-spec.ts` — 쓰기 요청 처리 직전 연결 철회·동시 철회 경합에서 트랜잭션 가드가 최신 grant·토큰을 재검증해 403으로 닫고 쓰기·감사·소켓 부작용 0건임을 검증한다.
- [x] T037 [P] [US4] US4.8 — `apps/server/test/situation-card.e2e-spec.ts`·`mention-all.e2e-spec.ts`·`proxy.e2e-spec.ts` — 활성 개인 AI 연결이 없거나 그 방의 명시적 활성 `AgentRoomBinding`이 없는 구성원의 사정 카드 자동 대리 답변(`direct-situation-reply.ts` 포함)이 규칙·모델·외부 검사·게시·감사 0건으로 중지되고, `grant.roomId` 폴백 없이 둘 다 있으면 기존 039·공개 범위·037 경로가 유지됨을 검증한다.

### 구현

- [x] T038 [US4] `apps/server/src/personal-ai-gate/personal-ai-gate.guard.ts`·`personal-ai-gate.errors.ts`에 사람 쓰기 공통 `assertAccountGate(tx, userId, now)`(계정 게이트+멤버십·권한만, 방 바인딩 미요구)와 AI/에이전트 전용 `assertAgentRoomAccess(tx, userId, roomId, now)`(활성 연결+활성 `AgentRoomBinding`+현재 멤버십만, `grant.roomId` 폴백 금지)를 분리 구현하고 HTTP 필터·소켓 ack 오류 형식을 명세 FR-027과 정확히 맞춘다.
- [x] T039 [US4] 사람 쓰기 서비스 트랜잭션 안에 `assertAccountGate`를 넣는다: `apps/server/src/chat/rooms.service.ts`(create/join), `chat/chat.gateway.ts`(사람 message.send/mention.retry), `scheduling/scheduling.service.ts`/controller(요청·투표·확정·취소·승인 재요청·approve 차단, reject 허용), `delegation/vote-delegation.service.ts`(propose/decide/execute 차단, revoke 허용), `cards/cards.service.ts`(saveManual 차단, deleteManual 허용), `privacy/held-messages.service.ts`(approve/revise 차단, reject 허용), `privacy/privacy-settings.service.ts`(축소·동일만 허용, 확대 차단), `memory`·`audit`(삭제 허용)과 `chat/rooms.service.ts`의 `ai-access` allowed:true 차단·false 허용. 사람 쓰기 경로는 방별 AI 바인딩을 요구하지 않는다.
- [x] T040 [US4] `apps/server/src/chat/messages.service.ts`와 `apps/server/src/situation-card/direct-situation-reply.ts`에서 답변 대상 주인의 활성 연결 AND 그 방의 활성 `AgentRoomBinding`만 답변 트랜잭션 안에서 확인하고 `grant.roomId` 폴백을 허용하지 않으며 하나라도 없으면 null/0건으로 중지한다. 다른 사정 카드 기반 자동 답변 경로도 같은 AI/에이전트 가드를 쓰게 점검한다.
- [x] T041 [US4] `apps/server/src/privacy/privacy-settings.service.ts`에 축소 방향 판별(`isNarrowingOnly`)과 정책 안전 방향(`fullRoomForbidden: false→true`) 판별을 구현하고, `chat.gateway.ts`의 `message.history`/`ping`·방 읽기 경로가 연결 없이도 동작하도록 유지한다.

## Phase 6 — User Story 5: 디렉터리 심사 `044` 예외 한정 (PR 3A)

**목표와 독립 검증** — 심사 세션·계정·지정 방 교집합만 예외로 남기고 일반 세션 우회를 막으며 기존 044 회귀를 통과시킨다.

### 자동 테스트

- [x] T042 [P] [US5] US5.1 — `apps/server/test/review-login.e2e-spec.ts`·`review-video.e2e-spec.ts` — 인증된 `review-login` 포털 합성 세션 AND 그 포털·계정에 지정된 심사 방일 때만 온보딩 리다이렉트·읽기 전용 쓰기 차단 없이 기존 심사·OAuth/MCP·영상 흐름이 유지됨을 검증한다.
- [x] T043 [P] [US5] US5.2 — `apps/server/test/personal-ai-gate.e2e-spec.ts` — 같은 심사 계정의 일반 로그인 세션, 다른 포털 세션, 일반 사용자 세션, 미인증 요청, 인증된 심사 세션이라도 지정 심사 방이 아닌 다른 방에는 예외가 적용되지 않고 쿼리·헤더·URL·환경 변수로 예외를 만들 수 없음을 검증한다.
- [x] T044 [P] [US5] US5.3 — `apps/server/test/review-login.e2e-spec.ts`·`review-video.e2e-spec.ts`·`oauth.e2e-spec.ts`·`mcp.e2e-spec.ts` — 배포 전 필수 회귀 게이트로 네 테스트가 모두 통과하고 실패 시 배포를 중단하는 작업 순서를 검증한다.
- [x] T045 [P] [US5] US5.4 — `apps/server/test/review-login.e2e-spec.ts`·`mcp.e2e-spec.ts` — 심사 세션이 지정 심사 방 밖의 임의의 다른 방·다른 포털·실제 방·영상 권한에 접근하면 기존 심사 격리 규칙대로 거부되고 예외가 확대되지 않음을 검증한다.

### 구현

- [x] T046 [US5] `apps/server/src/auth/review-accounts.ts`에 `isDirectoryReviewException(auth, roomId)`를 추가하고 `auth.auth.types.ts`의 `reviewPortal` 정보를 활용해 (a) 인증된 `Session.reviewPortal` 존재 + `reviewAccounts().find((account) => account.portal === auth.reviewPortal)`의 `userId === auth.userId` AND (b) `roomId === account.roomId`일 때만 게이트·쓰기 가드 예외를 적용한다. 두 조건 중 하나라도 없으면 예외를 적용하지 않으며 `isReviewer`의 방 생성·가입·탈퇴·관리 제한을 유지하고 우회 플래그를 추가하지 않는다.

## Phase 7 — User Story 6: 사정 카드·기억장 역할 한정과 기존 보호 (PR 3A)

**목표와 독립 검증** — 카드·기억장이 게이트를 대신하지 않고 기존 개인정보·039·037·보관 규칙이 유지됨을 검증한다.

### 자동 테스트

- [x] T047 [P] [US6] US6.1 — `apps/server/test/situation-card.e2e-spec.ts`·`personal-ai-gate.e2e-spec.ts` — 사정 카드·기억장만 채운 미연결 사용자가 `aiGate.connected === false`이고 온보딩을 통과하지 못하며 자동 대리 답변·방 쓰기가 0건임을 검증한다.
- [x] T048 [P] [US6] US6.2 — `apps/server/test/memory-boundary.e2e-spec.ts`·`situation-card.e2e-spec.ts`·`memory-book.e2e-spec.ts` 및 `packages/privacy-guard` 기존 테스트 — 활성 연결 경로에서도 기본 비공개·`resolveScope`/`filterForScope`/`coarsenCard`/`checkOutput`/`filterMemoryForAi`·039·037이 그대로 적용되고 숨긴 값·범위 밖 데이터·자동 외부 실행이 0건임을 검증한다.
- [x] T049 [P] [US6] US6.3 — `apps/server/test/cards.e2e-spec.ts`·`memory-book.e2e-spec.ts`·`audit.e2e-spec.ts`·`account-deletion.e2e-spec.ts` — 연결 해제·읽기 전용 전환이 카드·기억장·감사 데이터를 임의 삭제하지 않고 주인 조회·삭제와 기존 만료·보관 규칙이 유지됨을 검증한다.

### 구현

- [x] T050 [US6] `InviteIntent`의 만료·소비 삭제와 `AgentRoomBinding` 정리(방 나가기·방/계정 삭제·명시적 연결 해제/철회 cascade, 같은 트랜잭션의 일치 레거시 `grant.roomId` null 정리, 자연 토큰 만료 시 보존)를 기존 purge/cleanup 경로에 연결하고, 로그·감사 필드를 사유 코드·ID·시각 허용 목록으로 제한한다. `packages/privacy-guard`의 기존 기본값·필터·039 경로를 변경하지 않는다.

## Phase 8 — User Story 1·2·3·4 웹 UI와 라우터 테스트 (PR 3B)

**목표와 독립 검증** — 3A 병합 뒤 온보딩·읽기 전용·재조회·계정 단위 링크·초대 복귀 UI를 컴포넌트/라우터 테스트로 확인한다.

### 자동 테스트

- [ ] T051 [P] [US1] US1.7 — `apps/web/src/features/gate/AiGateGuard.test.tsx`·`pages/SignInPage.test.tsx` — 로그인·`connected:false`·방 0개에서 보호 경로가 `/settings/agents/connect`로 이동하고 명세 FR-016 허용 목록 경로는 리다이렉트 0건이며 `/my-ai`·`/profile` 참조가 없음을 검증한다.
- [ ] T052 [P] [US1] US1.8 — `AiGateGuard.test.tsx`·`pages/RoomLayout.test.tsx` — `connected:true`, 방 0개는 정상 진행하고 사람의 방 생성·참여·일반 쓰기가 방별 AI 바인딩 없이 계정 게이트만으로 허용되며, `connected:false`, 기존 방 참여자는 온보딩 대신 읽기 전용 방으로 남음을 검증한다.
- [ ] T053 [P] [US1] US1.6(웹) — `apps/web/src/api/chat-session.test.tsx`·`AiGateGuard.test.tsx` — `ai.connection.changed`, 창 포커스/가시성, 소켓 재연결 시 `GET /api/auth/me`·`GET /api/agent-connections` 재조회와 재조회 실패 시 쓰기 비허용을 검증한다.
- [ ] T054 [P] [US2] US2.6(웹) — `apps/web/src/features/connect/ConnectLink.test.tsx`·`pages/AgentConnectionsPage.test.tsx`·`pages/ConnectAgentPage.test.tsx` — 방 0개에서 계정 단위 링크(`room_id: null`) 발급·연결, 링크 복사·OAuth·페어링 코드 진입, `active`/`expired`/`revoked` 상태 표시와 만료·철회를 연결됨으로 오인하지 않음, OAuth 동의 대상 방 문구의 방별 명시 허용 반영을 검증한다.
- [ ] T055 [P] [US3] US3.2(웹) — `apps/web/src/pages/InvitePage.test.tsx` — `/invite/:code` 진입 시 유효·무효 구분 없이 같은 `POST /api/invite/intents` 저장과 연결 전 방 정보 0건, 정확한 안내 문구 “방에 참여하려면 먼저 내 AI를 연결해야 해요”와 CTA, 연결 전 `resolve` 미호출/일반 오류, 연결 후 `POST /api/invite/intents/resolve` 방 이름 최소 미리보기와 “참여하기” 명시 클릭 전 참여 0건, 클릭 뒤 `POST /api/rooms/join`과 의도 소비를 검증한다.
- [ ] T056 [P] [US3] US3.4·US3.5(웹) — `InvitePage.test.tsx` — 만료·소비·재사용·잘못된 의도·없는 코드·다른 사용자·미인증/비활성 연결의 고정 오류와 방 정보 0건, 참여 직전 연결 해제 시 연결 안내 복귀·자동 참여/재전송 0건, TTL 내 재연결 후 이어서 참여와 만료 실패를 검증한다.
- [ ] T057 [P] [US4] US4.1·US4.5(웹) — `apps/web/src/pages/ChatRoomPage.test.tsx`·`RoomLayout.test.tsx`·`Scheduling.test.tsx`·`RoomPrivacySettingsPage.test.tsx`·`SituationCardPage.test.tsx` — 읽기 전용 배너 문구와 “다시 연결하기” 링크(`/settings/agents/connect`), 차단 쓰기 컨트롤 비활성/숨김과 접근 가능한 사유, 허용 동작(읽기·나가기·축소·삭제·거절·방별 AI 허용 끄기·재연결) 유지, 44px/16px/4.5:1·키보드/이름 규칙을 검증한다.
- [ ] T058 [P] [US4] US4.7(웹) — `ChatRoomPage.test.tsx`·`api/chat-session.test.tsx` — 재연결 이벤트·포커스 재조회가 읽기 전용을 해제해도 이전 초안·차단 메시지·`mention.retry` 대기 큐가 자동 재전송되지 않고 사용자가 새로 명시 전송해야 함을 검증한다.
- [ ] T059 [P] [US5] US5.1(웹) — `apps/web/src/pages/SignInPage.test.tsx`·`ConnectAgentPage.test.tsx` — `/sign-in?review`와 심사 로그인·`/connect-agent` 경로가 게이트 허용 목록과 충돌하지 않고 기존 심사·OAuth 동의 흐름이 유지되며 일반 로그인은 게이트 대상이 됨을 검증한다.

### 구현

- [ ] T060 [US1] `apps/web/src/router.tsx`·`auth-routes.tsx`·`components/RequireAuth.tsx`와 새 `features/gate/`(`useAiGate`, `AiGateGuard`, 허용 목록 상수, 재조회 훅)에 온보딩 리다이렉트·기존 인증 유지·허용 경로를 구현하고 `/invite/:code` 라우트를 추가한다. 실제 라우터에 없는 경로를 만들거나 참조하지 않는다.
- [ ] T061 [US1] `apps/web/src/api/auth.ts`의 `Me` 타입·쿼리에 `aiGate`를 추가하고, `api/agents.ts`의 연결 타입에 `active`/`status`를 반영하며, `api/chat-socket.ts`·`api/live-room-api.ts`에 `ai.connection.changed` 구독과 포커스·가시성·소켓 재연결 재조회를 구현한다.
- [ ] T062 [US2] `apps/web/src/features/connect/ConnectLink.tsx`에 방 0개/계정 단위 `room_id: null` 링크 발급과 링크 복사·OAuth·페어링 코드 안내를 구현하고, `pages/AgentConnectionsPage.tsx`가 활성·만료·철회·방 바인딩 상태를 정확히 표시하게 하며, `pages/ConnectAgentPage.tsx` 문구를 방별 명시 허용 정책에 맞춘다. `api/agents.ts`에 `GET/PUT /api/rooms/:roomId/ai-access` 래퍼를 추가한다.
- [ ] T063 [US3] `apps/web/src/pages/InvitePage.tsx`와 API 래퍼를 만들어 `/invite/:code` 저장·로그인/연결 안내·인증+활성 연결 후 `POST /api/invite/intents/resolve` 최소 미리보기·명시 참여·오류/TTL 상태를 구현한다. 유효·무효 코드를 화면에서 구분하지 않고 연결 전에는 방 정보를 렌더하지 않으며 참여를 자동 호출하지 않는다.
- [ ] T064 [US4] `apps/web/src/pages/ChatRoomPage.tsx`·`components/Composer.tsx`와 스케줄링·요청/투표/승인/위임·카드·보류·프라이버시 설정 컨트롤에 읽기 전용 상태·재연결 버튼·쓰기 비활성·방별 AI 허용 끄기 허용·접근성 처리를 구현한다. 재연결 시 자동 전송·재시도 큐를 비우고 과거 초안을 자동 전송하지 않는다.
- [ ] T065 [US5] `apps/web/src/pages/SignInPage.tsx`·`ConnectAgentPage.tsx`·게이트 허용 목록에서 `/sign-in?review`·`/connect-agent` 기존 심사·OAuth 흐름을 보존하고 일반 사용자 예외 경로·쿼리 우회를 추가하지 않는다.
- [ ] T066 [P] [US2] US2.8(웹) — `apps/web/src/pages/RoomAiAccess.test.tsx`(또는 `RoomPrivacySettingsPage.test.tsx`) — 방 멤버의 “이 방에서 내 AI 허용” 토글이 `GET/PUT /api/rooms/:roomId/ai-access`와 `{ allowed: true|false }`를 호출하고 그 방 상태만 갱신하며, 연결 없음에서는 끄기만 허용·켜기는 사유와 `/settings/agents/connect` 재연결 안내와 함께 비활성화되고 다른 방·다른 구성원 요청이 0건임을 검증한다.
- [ ] T067 [US2] `apps/web/src/pages/RoomPrivacySettingsPage.tsx`(또는 방 설정·구성원 패널)와 `api/agents.ts`에 방별 AI 허용 상태 조회·토글 UI를 구현하고 44px·키보드·이름·색 외 상태 표시·reduced-motion·오류/재조회 처리를 넣는다.

## Phase 9 — 마무리와 증거 대조

- [x] T068 PR 3A 검증 — `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter @dadeul/server db:check`, 격리 PostgreSQL에서 신규·갱신 e2e(`personal-ai-gate`, `invite-intent`, 기존 auth/oauth/pairing/connection-links/join-* /chat/scheduling/vote-delegation/cards/privacy/situation-card/memory/audit/account-deletion)와 배포 전 필수 `review-login`·`review-video`·`oauth`·`mcp` 회귀를 모두 통과시키고 결과를 PR에 적는다.
- [ ] T069 PR 3B 검증 — `pnpm lint`, `pnpm typecheck`, `pnpm test`와 신규·갱신 웹 테스트(게이트·라우터·ConnectLink·AgentConnections·Invite·RoomAiAccess·ChatRoom 읽기 전용·스케줄링/투표/승인/카드/보류·재조회/자동 재전송 금지)를 통과시키고 접근성·키보드·320/390/1280 폭 확인 결과를 PR에 적는다.
- [ ] T070 명세·테스트 대조 — US1.1–US6.3 각 시나리오 ID와 tasks의 테스트 경로·기대 결과를 [spec.md](./spec.md)와 대조하고 증거가 없는 항목은 완료로 표시하지 않는다. 테스트용 운영 우회 플래그·우회 경로가 0건인지 검색하고, 3A·3B 각 PR이 서로의 파일을 섞지 않았는지 확인한다.

## 의존성과 실행 순서

1. T001–T002(스키마·fixture) → Phase 2 정본·API·이벤트(T003–T012) → Phase 3 계정 단위 링크·바인딩·나가기(T013–T023·T071) → Phase 4 초대 의도(T024–T031) → Phase 5 쓰기 가드·읽기 전용·자동답변(T032–T041) → Phase 6 심사 예외(T042–T046) → Phase 7 카드·기억·보존(T047–T050) → T068 검증 후 PR 3A 병합.
2. PR 3A 병합 → Phase 8 웹 UI(T051–T067) → T069–T070 검증 후 PR 3B 병합.
3. T003–T050·T051–T067·T071의 테스트를 먼저 작성해 실패를 확인하고 구현한다. 같은 파일을 수정하는 작업은 `[P]`로 표시하지 않으며, 테스트 fixture·라우터·공용 컴포넌트 변경은 선행 작업 뒤 순차 실행한다.

## 구현 전략

- P1인 US1·US2·US4 서버 정본·게이트·바인딩·쓰기 가드를 먼저 완성해 연결 없음·읽기 전용·방별 최소 권한의 최소 가치를 확보한다. 이어 US3 초대 의도와 US5 심사 예외·US6 기존 보호 회귀를 붙이고, 3A 머지 뒤 3B에서 온보딩·읽기 전용·초대 UI를 완성한다.
- 각 단계는 테스트가 먼저 실패한 뒤 구현으로 통과하고, privacy-guard·039·037·044 회귀 실패가 하나라도 있으면 다음 단계로 넘어가지 않는다. 320·390·1280 폭과 키보드·reduced-motion·접근성 이름 확인은 PR 3B에서 완료 기준으로 삼는다.
