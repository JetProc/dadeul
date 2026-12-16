# 작업 — 에이전트 연결용 MCP 서버와 OAuth

**Input**: [명세](./spec.md), [계획](./plan.md), [조사](./research.md), [계약](./contracts/mcp-endpoints.md), [검증 계획](./quickstart.md)

명세 병합과 D1–D7 결정 뒤 진행한다. D8은 C단계 검증에만 필요하다. 각 테스트는 먼저 실패를 확인하고 구현 뒤 통과 근거를 남긴다. 실행하지 않았거나 건너뛴 테스트는 완료로 표시하지 않는다.

## Phase 0 — 결정 반영

- [x] T000 [research.md](./research.md)의 D1–D7 결정을 `spec.md`의 Clarifications에 옮기고 계획과 계약의 해당 값을 고친다. 결정이 없으면 이후 작업을 시작하지 않는다.

## Phase 1 — 준비

- [x] T001 공식 MCP TypeScript SDK의 판, 라이선스, 원격 전송 기능 유무, 서버 쪽 CIMD·D1 판 지원을 패키지 문서로 확인하고 U7을 갱신한다. 호환되지 않으면 중단하고 명세를 고친다.
- [x] T002 `apps/server/prisma/schema.prisma`에 `OAuthClient`, `AgentGrant`, `OAuthCode`, `OAuthToken`과 마이그레이션을 추가하고 `db:check`를 통과시킨다.
- [x] T003 `apps/server/test/helpers.ts`에 합성 사용자 두 명, 공통 방·단독 방, 로컬 HTTPS CIMD 픽스처, 시각 고정 도구를 추가한다.

## Phase 2 — User Story 1 연결 (P1)

### 자동 테스트

- [x] T004 [P] [US1] US1.1 — `apps/server/test/oauth.e2e-spec.ts` — 토큰 없는 호출의 401 헤더와 두 메타데이터 문서의 필드를 검증한다(검증 계획 A1–A2).
- [x] T005 [P] [US1] US1.2 — `apps/server/src/oauth/cimd-fetcher.spec.ts`와 `oauth.e2e-spec.ts` — CIMD 정상·불일치·사설 주소·크기·시간 초과와 DCR 리디렉션 규칙을 검증한다(A3–A4).
- [x] T006 [US1] US1.3 — `apps/server/test/oauth.e2e-spec.ts` — 미로그인, 동의, 거절에서 코드 발급 여부를 검증한다(A5).
- [x] T007 [US1] US1.4 — `apps/server/test/oauth.e2e-spec.ts` — PKCE·코드 재사용·`resource` 불일치를 검증한다(A6).

### 구현

- [x] T008 [US1] `apps/server/src/oauth/`에 메타데이터, 등록, 인가, 토큰, 폐기와 CIMD 조회기를 구현한다. T004–T007을 실행한다.
- [x] T009 [US1] `apps/web/src/pages/ConnectAgentPage.tsx`에 한국어 동의 화면을 만들고 `apps/web/src/pages/ConnectAgentPage.test.tsx`에서 키보드 조작, 이름, 리디렉션 호스트 표시를 검증한다.

## Phase 3 — User Story 2 도구 호출 (P1)

### 자동 테스트

- [x] T010 [P] [US2] US2.1 — `apps/server/test/mcp.e2e-spec.ts` — SDK 클라이언트의 도구 목록이 `ToolInputSchemas`와 같다(A7).
- [x] T011 [P] [US2] US2.2 — `apps/server/test/mcp.e2e-spec.ts` — `rooms.list`가 범위 안 구성원 방의 ID와 이름만 구조화 결과로 돌려준다. 초대 코드와 이메일이 없다.
- [x] T012 [US2] US2.3 — `apps/server/test/mcp.e2e-spec.ts` — 범위 밖 방 ID로 모든 방 인자 도구를 호출하면 존재하지 않는 방과 같은 결과이고 DB가 바뀌지 않는다(A8, SC-001).
- [x] T013 [US2] US2.4 — `apps/server/test/mcp.e2e-spec.ts` — 미구현 도구와 잘못된 입력의 결과 형식과 상태 불변을 검증한다(A9).

### 구현

- [x] T014 [US2] `packages/room-protocol/src/tools.ts`에 `rooms.list` 출력 스키마를 추가하고 `protocol.test.ts`를 보강한다.
- [x] T015 [US2] `apps/server/src/mcp/`에 엔드포인트, 도구 등록, 주석, 방 범위 검사를 구현한다. T010–T013을 실행한다.

## Phase 4 — User Story 3 해제와 권한 변화 (P1)

- [x] T016 [US3] US3.1–3.4 — `apps/server/test/oauth.e2e-spec.ts` — 연결 해제·폐기, 퇴장 반영, 갱신 토큰 재사용 시 family 폐기, 만료 후 401과 갱신을 검증한다(A10, SC-003). 이어서 `apps/web`에 연결 관리 화면을 추가한다.

## Phase 5 — User Story 4 전송 구간 보호 (P1)

- [x] T017 [US4] US4.1–4.4 — `apps/server/test/mcp.e2e-spec.ts` — 대상 불일치, `Origin`(D6), 쿼리 토큰, 버전, 호출 제한을 검증하고 로그 캡처에 토큰·코드·이메일이 없음을 확인한다(A11).

## Phase 6 — 마무리

- [x] T018 D7 결정에 따라 `rooms.list` 결과를 주인의 감사 기록에 남기고 테스트한다. 감사 기록 명세가 먼저 필요하면 그 명세가 병합될 때까지 이 작업과 구현 PR 병합을 보류한다.
- [x] T019 [검증 계획](./quickstart.md) B단계를 실행하고 Inspector 판, 등록 방식, 결과를 구현 PR에 기록한다(SC-002, SC-004).
- [x] T020 루트에서 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 실행하고 DB가 있는 환경에서 서버 테스트를 다시 실행한다. 구현 PR에 보안 검토 점검표를 작성한다.
- [ ] T022 [US1] US1.5 — 동의 화면 응답에 표시 이름과 서버에서 가린 이메일을 추가하고 "다른 계정으로 연결"(로그아웃 후 같은 인가 요청 복귀)을 구현한다. `oauth.e2e-spec.ts`에서 응답에 전체 이메일이 없음을, `ConnectAgentPage.test.tsx`에서 계정 표시와 전환 동작을 합성 값으로 검증한다.
- [ ] T021 D8 승인 뒤 #17에서 C단계를 실행하고 U1–U5를 `research.md`에 갱신한다. D4 재검토가 필요하면 별도 명세 PR로 올린다.

## 의존성과 실행 순서

T000 → T001 → T002–T003 → US1 → US2 → US3 → US4 → T018–T020. T021은 별도 승인 뒤 진행한다.
[P] 표시는 같은 단계 안에서 서로 다른 파일이라 함께 작성할 수 있다.
