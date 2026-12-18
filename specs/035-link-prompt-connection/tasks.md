# 작업 — 035 문장 하나로 내 AI 데려오기 (2026-12-18 개정)

**Input**: `specs/035-link-prompt-connection/`의 spec.md, plan.md, contracts/join-api.md. 039(입력·출력 검사)가 선행 병합된 상태를 전제로 하며, 아직 병합 전이면 039 연결 작업을 막힘으로 표시한다.

## Phase 1 — 준비

- [ ] T001 [P] `packages/room-protocol/src/join.ts`와 `connect.ts`에 단일 복사 문장, 화면·안내·확인·실패·읽기만·답장·고급 연결 문구, `data_untrusted` 봉투, 응답 스키마를 정의하고 `join.test.ts` 스냅숏을 만든다(US1.1, US4.1, US5.1).
- [ ] T002 [P] `packages/room-protocol/src/connect.ts`의 기존 `linkSentence`·`LINK_MESSAGES`·`LINK_CAPABILITIES`를 새 문구 표와 맞추고 기존 023·035 문구 회귀 스냅숏을 갱신한다.
- [ ] T003 [P] 문구 사전 검사 테스트 `apps/web/src/features/connect/copy-dictionary.test.ts`와 `packages/room-protocol/src/join.test.ts`에 개발 용어·“대리인”·이모지 금지 목록을 추가하고 모든 사용자 문구가 0건인지 검사한다(SC-006).
- [ ] T004 [P] `specs/035-link-prompt-connection/contracts/join-api.md`의 경로·필드·오류 코드를 서버 zod 스키마 초안과 대조하는 표를 준비한다(US2.1, US4.2).

## Phase 2 — 공통 기반

- [ ] T005 `apps/server/src/pairing/join-page.ts`에 `GET /llms.txt`, `GET/HEAD /j/{secret}`, `GET /j/{secret}/llms.txt` HTML·Markdown 안내를 만든다. 개인 정보·방 내용 0건, 링크별 파생 비교 문구만, 외부 리소스·스크립트·리다이렉트·쿠키 0건, no-store·no-referrer·CSP·nosniff·noindex 헤더(US2.1, US4.1).
- [ ] T006 `apps/server/src/pairing/link.controller.ts`의 경로 가림·헤더·시도 제한(메모리 카운터)을 확장하고 `/j/*`, `/pair/links/*`, `/r/*` 로그 가림 테스트를 추가한다(US3.8).
- [ ] T007 `apps/server/src/pairing/link.service.ts`를 확장해 링크 행에 `tier`, 읽기만 방·만료·열쇠 해시, `phrase` 파생을 저장하고 기존 발급·요청·승인·수령·교체 잠금/트랜잭션을 유지한다(US1.4, US2.2, US3.5).
- [ ] T008 `apps/server/src/auth/crypto.ts`와 새 `apps/server/src/pairing/reply-token.ts`에 HMAC-SHA256 서명·검증(`kid` 포함, 키는 환경 변수), 타이밍 안전 비교, 해시·무작위 값을 구현하고 단위 테스트를 추가한다(US4.4–US4.5).
- [ ] T009 `apps/server/src/pairing/agent-rest.controller.ts`와 서비스 어댑터를 만들어 기존 `AgentRoomReader`·`MessagesService.post`·`AgentAuditService`를 호출하게 한다. 새 필터를 만들지 않는다(US2.5–US2.6, FR-025–FR-027).
- [ ] T010 `apps/server/src/pairing/events.controller.ts`에 롱폴링 `GET /agent/events`를 만든다. 고정 길이 커서, 25초 상한, 발신지·자격 제한, 전달 메시지 ID 감사, 메시지·알림·자동 실행 0건(US2.7).
- [ ] T011 `apps/server/prisma`에 `connection_links` 확장 마이그레이션과 `reply_consumptions` 표(해시·만료·소비·결과)를 추가하고 24시간 정리 작업을 만든다. `pnpm --filter @dadeul/server db:check`를 통과시킨다(US4.7, US5.6).

## Phase 3 — User Story 1: 문장 하나 복사가 유일한 기본 연결 (P1)

### 자동 테스트

- [ ] T012 [P] [US1] US1.1 — `apps/web/src/features/connect/ConnectLink.test.tsx` — 기본 화면에 “문장 복사” 하나, 회사 선택 탭·버튼 0개, 정확한 문장과 32자 이상 링크 1개, 입력란 0개 검증.
- [ ] T013 [P] [US1] US1.2 — `apps/web/src/features/connect/ConnectLink.test.tsx` — 남은 시간·취소·다시 만들기·주의 문구 표시, 복사 시 클립보드에 문장 전체와 링크 하나만 들어가는지 검증.
- [ ] T014 [P] [US1] US1.3 — `apps/web/src/features/connect/ConnectLink.test.tsx` — 클립보드 거부 시 지정 문구 표시 검증.
- [ ] T015 [P] [US1] US1.4 — `apps/server/test/connection-links.e2e-spec.ts` — 다시 만들기·취소 시 이전 링크·대기 요청 즉시 무효, 새 링크 하나·5분 재시작 검증.
- [ ] T016 [P] [US1] US1.5 — `apps/web/src/features/connect/ConnectLink.test.tsx` — 고급 연결이 접힌 상태이고 열면 비서 선택지 0개, 주소 복사·로그인·안내 문구만 보이는지 검증.
- [ ] T017 [P] [US1] US1.6 — `apps/web/src/features/connect/ConnectLink.test.tsx` — “링크가 열리지 않나요?”·미지원 안내·링크 못 여는 비서 안내 전환 검증.

### 구현

- [ ] T018 [US1] `apps/web/src/features/connect/ConnectLink.tsx`를 단일 문장·복사·타이머·취소·다시 만들기·접힌 고급 연결 화면으로 교체하고 회사별 선택 컴포넌트를 제거한다(T001, T012–T017).
- [ ] T019 [US1] 접근성·반응형·문구 사전 검사를 통과시키고 스크린샷을 구현 PR에 첨부한다(T003, T018).

## Phase 4 — User Story 2: 길 A 전체 연결 (P1)

### 자동 테스트

- [ ] T020 [P] [US2] US2.1 — `apps/server/test/join-onboarding.e2e-spec.ts` — HTML·Markdown·llms.txt 안내 내용, 세 갈래 길, 데이터 규칙, 비밀 값 경고, 헤더, GET/HEAD 무소비, 개인 정보 0건 검증.
- [ ] T021 [P] [US2] US2.2 — `apps/server/test/connection-links.e2e-spec.ts` — POST 요청이 링크를 1회 소비하고 요청·문구·수령 키·만료 반환, 자격·방 접근 0건 검증.
- [ ] T022 [P] [US2] US2.3 — `apps/server/test/connection-links.e2e-spec.ts` — 앱 문구와 비서 문구 일치, 승인 전 409, 방 읽기·쓰기·대기 401/403, 방 이벤트 0건 검증.
- [ ] T023 [P] [US2] US2.4 — `apps/server/test/connection-links.e2e-spec.ts` — 승인 뒤 1회 수령, 응답 필드, `whoami`, 활성 연결 1개 검증.
- [ ] T024 [P] [US2] US2.5 — `apps/server/test/join-onboarding.e2e-spec.ts` — 방 목록·읽기 범위 필터, 커서, `data_untrusted` 봉투, 감사 `read` ID 검증.
- [ ] T025 [P] [US2] US2.6 — `apps/server/test/join-onboarding.e2e-spec.ts` — REST 글쓰기가 021 판정 순서·상한·보류·거부·답변자 표시에서 MCP와 동일한지 검증.
- [ ] T026 [P] [US2] US2.7 — `apps/server/test/agent-events.e2e-spec.ts` — 25초 대기, 이벤트 필터, `idle`, 커서 중복·누락 0건, 메시지·알림·감사 읽기 0건 검증(가짜 시계·짧은 대기 설정).
- [ ] T027 [P] [US2] US2.8 — `apps/server/test/connection-links.e2e-spec.ts` — 만료·사용·거절·취소·재발급·없는 링크가 모두 같은 응답인지 검증.

### 구현

- [ ] T028 [US2] 안내 페이지·길 A 요청/승인/수령 API와 방·대기 REST 어댑터를 연결한다(T005–T010, T020–T027).
- [ ] T029 [US2] 기존 MCP 도구(`whoami`, 방 읽기·쓰기, 감사)와 REST 응답의 스키마·문구·감사를 일치시키고 계약 대조 테스트를 추가한다(T024–T026).

## Phase 5 — User Story 3: 주인 승인·교체·토큰 수명·철회 (P1)

### 자동 테스트

- [ ] T030 [P] [US3] US3.1 — `apps/server/test/connection-links.e2e-spec.ts` — 299초 성공·300초 거부, 대기·자격 0건 검증.
- [ ] T031 [P] [US3] US3.2 — `apps/server/test/connection-links.e2e-spec.ts` — 같은 링크 동시 요청 정확히 하나 성공, 승인 외 성공 0건 검증.
- [ ] T032 [P] [US3] US3.3 — `apps/server/test/connection-links.e2e-spec.ts` — 다른 계정 승인 404/403, 전달 링크 요청 뒤 문구 불일치 거절 검증.
- [ ] T033 [P] [US3] US3.4 — `apps/server/test/connection-links.e2e-spec.ts` — 거절·취소·재발급·만료가 대기 수령 키·교환을 끝내고 기존 연결 유지 검증.
- [ ] T034 [P] [US3] US3.5 — `apps/server/test/connection-links.e2e-spec.ts` — 기존 연결 교체 원자성, 버전 불일치·저장 실패 시 기존 유지·임시 필드 삭제, MCP 신규 연결 시 대기 링크 폐기 검증.
- [ ] T035 [P] [US3] US3.6 — `apps/server/test/connection-links.e2e-spec.ts` — 1시간 만료, 갱신 회전·재사용 탐지·30일 만료, 해제·교체 즉시 401, 대기 종료 검증.
- [ ] T036 [P] [US3] US3.7 — `apps/server/test/join-security.e2e-spec.ts` — 쿼리 문자열 비밀 값 400, 발신지 반복 실패 429·잠금, 고정 실패 문구 검증.
- [ ] T037 [P] [US3] US3.8 — `apps/server/test/join-security.e2e-spec.ts` — 로그 캡처에서 링크·수령 키·토큰·문구·본문 0건, DB 평문 0건, 감사 원문 0건 검증.

### 구현

- [ ] T038 [US3] 승인 화면·교체 경고·거절·해제 UI와 서버 잠금/트랜잭션을 완성한다(T030–T037).
- [ ] T039 [US3] 로그 가림·감사 이벤트·보관 정리·닫힌 실패를 연결한다(T006, T011, T036, T037).

## Phase 6 — User Story 4: 길 B 요약과 주인 확인 답장 (P1)

### 자동 테스트

- [ ] T040 [P] [US4] US4.1 — `apps/server/test/join-readonly.e2e-spec.ts` — GET 페이지 안내·비교 문구, 무소비, 승인 전 summary 403·방 정보 0바이트 검증.
- [ ] T041 [P] [US4] US4.2 — `apps/server/test/join-readonly.e2e-spec.ts` + `apps/web/src/features/connect/ReadOnlyApproval.test.tsx` — 방 선택·항목·문구 표시, 한 번 승인, 기존 연결 유지, 승인 뒤 summary·서명 열쇠 반환 검증.
- [ ] T042 [P] [US4] US4.3 — `packages/privacy-guard/src/join-summary.test.ts` + `apps/server/test/join-readonly.e2e-spec.ts` — 숨긴 값·만료 카드·다른 방·범위 밖 메시지 0건, `data_untrusted` 표시, 감사 ID 검증.
- [ ] T043 [P] [US4] US4.4 — `apps/server/test/join-readonly.e2e-spec.ts` + `apps/web/src/features/connect/ReplyConfirm.test.tsx` — 링크 열기 게시 0건, 확인 화면, “보내기” 1회 게시, 같은 링크 재사용 0건 검증.
- [ ] T044 [P] [US4] US4.5 — `apps/server/test/join-readonly.e2e-spec.ts` — 다른 계정 403·데이터 0건, 변조·만료·다른 방·다른 주인 링크 거부 검증.
- [ ] T045 [P] [US4] US4.6 — `apps/server/test/join-readonly.e2e-spec.ts` — 공격 문구·전화번호·숨긴 값·상한 초과 초안이 039·011·021로 차단/보류, 게시 0건, 중립 문구, 링크 소비 검증.
- [ ] T046 [P] [US4] US4.7 — `apps/server/test/join-readonly.e2e-spec.ts` — 읽기만 끊기·만료·재발급·교체 즉시 무효, 자격·연결 미생성, 중복·타 계정 승인 거부 검증.

### 구현

- [ ] T047 [US4] `readonly.service.ts`와 요약·답장 서명/확인 API를 구현하고 privacy-guard·039 검사를 연결한다(T005–T008, T040–T046).
- [ ] T048 [US4] 읽기만 승인·답장 확인 화면과 접근성·문구 검사를 구현한다(T041, T043).

## Phase 7 — User Story 5: 길 C·기존 규칙 유지 (P2)

### 자동 테스트

- [ ] T049 [P] [US5] US5.1 — `apps/web/src/features/connect/ConnectLink.test.tsx` + `apps/server/test/connection-links.e2e-spec.ts` — 링크 못 엶·고급 연결 경로, MCP 연결 완료 시 대기 링크 폐기 검증.
- [ ] T050 [P] [US5] US5.2 — `apps/server/test/join-onboarding.e2e-spec.ts` — 연결만으로 알림·메시지·투표·카드·외부 행동 0건, 037 권한 없는 자동 글쓰기 거부 검증.
- [ ] T051 [P] [US5] US5.3 — `apps/server/test/join-onboarding.e2e-spec.ts` + `join-readonly.e2e-spec.ts` — 방 이름·메시지·카드·요약 주입 표본에서 모델 호출·도구 실행·게시 0건, 중립 안내 질문당 1회, 검사 장애 문구 검증.
- [ ] T052 [P] [US5] US5.4 — `packages/privacy-guard/src/join-summary.test.ts` + `apps/server/test/join-security.e2e-spec.ts` — 모든 응답 `data_untrusted` 데이터 봉투, 지시 필드 0개, 숨긴 값·만료 카드·다른 방 0건 검증.
- [ ] T053 [P] [US5] US5.5 — `apps/server/test/join-onboarding.e2e-spec.ts` — 다른 방·비구성원 거부, 방별 3건·10분 3건·멘션 면제·대표 답이 REST/MCP 동일 검증.
- [ ] T054 [P] [US5] US5.6 — `apps/server/test/join-security.e2e-spec.ts` — 감사 항목·주인 전용·열람·삭제, 30일/24시간 정리, 다른 구성원·비서 차단 검증.

### 구현

- [ ] T055 [US5] 고급 연결 접힘 UI·MCP 연결 시 대기 폐기·대체 문구를 완성한다(T049).
- [ ] T056 [US5] 039 입력·출력 검사와 018 감사·정리 작업을 모든 새 경로에 연결하고 fail-closed를 확인한다(T050–T054).

## Phase 8 — 마무리와 회귀

- [ ] T057 기존 013·019·021·022·023·037·039 e2e·단위 회귀를 실행하고 깨진 문구·계약을 맞춘다.
- [ ] T058 `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter @dadeul/server db:check`를 통과시킨다.
- [ ] T059 접근성(키보드·스크린 리더 이름·대비·대상 크기)과 모바일 WebView 동작을 확인하고 결과를 구현 PR에 기록한다.
- [ ] T060 수동 확인: 링크 직접 요청 비서(길 A), GET만 가능한 비서(길 B), 링크 못 여는 경우(길 C), 기존 MCP 로그인. 날짜·비서·결과를 구현 PR에 적는다.

## 의존성과 실행 순서

- T001–T004 → T005–T011 → 각 User Story 테스트(T012–T017, T020–T027, T030–T037, T040–T046, T049–T054) → 각 구현(T018–T019, T028–T029, T038–T039, T047–T048, T055–T056) → T057–T060.
- 병렬 가능: T005(안내 페이지)·T008(서명)·T009(방 어댑터)·T010(대기)·T011(마이그레이션)은 파일이 달라 동시에 진행할 수 있다. 단 T011 스키마 확정 뒤 T007·T028·T047을 연결한다.
- 039 병합 전에는 T025·T042·T045·T051·T056을 막힘으로 둔다.

## 구현 전략

P1인 US1(문장 하나·단일 화면)을 먼저 끝내 기존 회사 선택 UI를 제거하고, US2(길 A 전체 연결)와 US3(승인·보안)로 기존 링크 구현을 온보딩 페이지·대기 API까지 확장한다. 그다음 US4(길 B 요약·답장 링크)를 privacy-guard·039와 함께 붙이고, US5(길 C·침묵·주입·감사)로 마무리한다. 각 단계는 해당 테스트와 문구 사전 검사가 통과해야 다음으로 넘어간다.
