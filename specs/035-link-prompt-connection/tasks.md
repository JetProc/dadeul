# 작업 — 035 문장 하나로 내 AI 데려오기 (2026-12-18 3차 개정)

**Input**: `specs/035-link-prompt-connection/`의 spec.md, plan.md, contracts/join-api.md. 039(입력·출력 검사)가 선행 병합된 상태를 전제로 하며, 아직 병합 전이면 039 연결 작업을 막힘으로 표시한다.

## Phase 1 — 준비

- [ ] T001 [P] `packages/room-protocol/src/join.ts`와 `connect.ts`에 단일 복사 문장(`/join?token=`), 화면 머리말, 여섯 서비스 이름·팁, 숫자 맞춤·잠금·이상 징후·피싱·읽기만·답장·고급 연결 문구, `data_untrusted` 봉투, 응답 스키마를 정의하고 `join.test.ts` 스냅숏을 만든다(US1.1–US1.6, US2.2–US2.3, US5.1).
- [ ] T002 [P] `packages/room-protocol/src/connect.ts`의 기존 `linkSentence`·`LINK_MESSAGES`·`LINK_CAPABILITIES`를 새 문구 표와 맞추고 기존 023·035 문구 회귀 스냅숏을 갱신한다.
- [ ] T003 [P] 문구 사전 검사 테스트 `apps/web/src/features/connect/copy-dictionary.test.ts`와 `packages/room-protocol/src/join.test.ts`에 개발 용어·“대리인”·이모지 금지 목록, 서비스 이름 6개, 정확한 복사 문장을 추가하고 모든 사용자 문구가 0건인지 검사한다(SC-008).
- [ ] T004 [P] `specs/035-link-prompt-connection/contracts/join-api.md`의 경로·필드·오류 코드를 서버 zod 스키마 초안과 대조하는 표를 준비한다(US2.4, US4.2).

## Phase 2 — 공통 기반

- [ ] T005 `apps/server/src/pairing/join-page.ts`에 `GET /llms.txt`, `GET/HEAD /join?token=...` Markdown을 만든다. 고정 템플릿+토큰+4자리 숫자만, 능력 갈래 먼저·서비스 팁 다음, 공식 호스트 확인·피싱 방어, 개인 정보·방 내용 0건, 외부 리소스·리다이렉트·쿠키·스크립트 0건, no-store·no-referrer·CSP·nosniff·noindex·frame-ancestors 헤더(US2.1–US2.3, US4.1).
- [ ] T006 `apps/server/src/pairing/link.controller.ts`와 로깅 미들웨어를 확장해 `/join` 쿼리 문자열·토큰·Referer를 로그·오류·분석에서 지우고 `/pair/links/*`, `/r/*` 경로·쿼리·본문·Authorization을 가린다. 발신지 GET 카운터는 미리보기용 메모리만 쓴다(US3.4, US3.10).
- [ ] T007 `apps/server/src/pairing/link.service.ts`를 확장해 링크 행에 `room_id`(주인·방 바인딩), `tier`, 4자리 숫자 해시·시도 횟수, 읽기만 방·만료·열쇠 해시, 첫 POST 발신지 신호를 저장하고 기존 발급·교환·승인·수령·교체 잠금/트랜잭션을 유지한다. 링크 수명을 10분으로 바꾼다(US1.4, US2.4, US3.1, US3.6).
- [ ] T008 `apps/server/src/auth/crypto.ts`와 새 `apps/server/src/pairing/reply-token.ts`에 HMAC-SHA256 서명·검증(`kid` 포함, 키는 환경 변수), 타이밍 안전 비교, 해시·무작위 값, 4자리 숫자 생성·해시·비교(앞자리 0 포함)를 구현하고 단위 테스트를 추가한다(US2.4, US3.2, US4.4–US4.5).
- [ ] T009 새 `apps/server/src/pairing/anomaly.ts`에 발신지 IP 대역·거친 국가/ASN·요청 속도 신호, 첫 POST/승인 뒤 10분 급변 감지, 자동 철회·주인 알림·감사 이유 코드를 구현한다. GET 미리보기는 제외하고 정밀 위치·제3자 지오 서비스를 쓰지 않는다(US3.9).
- [ ] T010 `apps/server/src/pairing/agent-rest.controller.ts`와 서비스 어댑터를 만들어 기존 `AgentRoomReader`·`MessagesService.post`·`AgentAuditService`를 호출하게 한다. 자격·요청 방을 토큰의 묶인 방 하나로 제한하고 새 필터를 만들지 않는다(US2.7, FR-026–FR-028).
- [ ] T011 `apps/server/src/pairing/events.controller.ts`에 롱폴링 `GET /agent/events`를 만든다. 고정 길이 커서, 25초 상한, 발신지·자격 제한, 전달 메시지 ID 감사, 메시지·알림·자동 실행 0건(US2.8).
- [ ] T012 `apps/server/prisma`에 `connection_links` 확장(방·4자리 숫자·읽기만·첫 발신지)과 `reply_consumptions` 표(해시·만료·소비·결과) 마이그레이션, 24시간 정리 작업을 추가하고 `pnpm --filter @dadeul/server db:check`를 통과시킨다(US4.7, US5.6).
- [ ] T013 [P] 서비스별 팁 테스트 `packages/room-protocol/src/join.test.ts`에 피클·키링·닷츠·뮤즈·듀엣·Spark·기타 팁과 자기 신고 이름·User-Agent·`as` 값이 권한·수명·승인·자격 범위를 바꾸지 않는다는 스냅숏을 추가한다(US2.3, US5.5).

## Phase 3 — User Story 1: 문장 하나 복사와 4자리 숫자 (P1)

### 자동 테스트

- [ ] T014 [P] [US1] US1.1 — `apps/web/src/features/connect/ConnectLink.test.tsx` — 여섯 서비스 아이콘/중립 이름 칩이 한 줄에 함께 보이고 탭·선택 버튼·회사별 설정 0개, 지침상 로고 불가 시 중립 칩 결정 기록 검증.
- [ ] T015 [P] [US1] US1.2 — `apps/web/src/features/connect/ConnectLink.test.tsx` — 머리말 “쓰고 있는 AI 비서 채팅창에 아래 내용을 붙여넣으면 자동으로 연결돼요”, 복사 상자·버튼·타이머·취소·다시 만들기, 정확한 복사 문장과 `/join?token=` 링크 1개, 별도 코드·토큰 블록 0개, 호스트 확인 문구 검증.
- [ ] T016 [P] [US1] US1.3 — `apps/web/src/features/connect/ConnectLink.test.tsx` — 복사 시 클립보드에 문장 전체, 거부 시 지정 문구 검증.
- [ ] T017 [P] [US1] US1.4 — `apps/server/test/connection-links.e2e-spec.ts` — 다시 만들기·취소 시 이전 링크·대기·읽기만 승인 즉시 무효, 새 토큰·10분 남은 시간 검증.
- [ ] T018 [P] [US1] US1.5 — `apps/web/src/features/connect/ConnectLink.test.tsx` — 요청 도착 시 같은 화면 아래 4자리 숫자(앞자리 0 포함), 숫자 맞춤 문구, “내 AI 맞아요”/“거절”, 비서 응답 숫자와 일치 검증.
- [ ] T019 [P] [US1] US1.6 — `apps/web/src/features/connect/ConnectLink.test.tsx` — 고급 연결 접힘·열림, 비서 선택지 0개, 링크가 열리지 않나요·미지원·링크 못 여는 비서 안내 검증.

### 구현

- [ ] T020 [US1] `apps/web/src/features/connect/ConnectLink.tsx`를 여섯 아이콘/칩·머리말·복사 상자·4자리 숫자 패널·접힌 고급 연결 화면으로 교체하고 회사별 선택 컴포넌트를 제거한다(T001, T014–T019).
- [ ] T021 [US1] 접근성·반응형·문구 사전 검사·로고 지침 준수를 통과시키고 스크린샷과 로고/칩 결정을 구현 PR에 첨부한다(T003, T020).

## Phase 4 — User Story 2: Markdown과 길 A 전체 연결 (P1)

### 자동 테스트

- [ ] T022 [P] [US2] US2.1 — `apps/server/test/join-onboarding.e2e-spec.ts` — `GET/HEAD /join?token=` 반복·동시 100회(미리보기 봇·스캐너 흉내)에서 동일 Markdown, 무소비·무잠금·무요청·무자격·방 이벤트 0건, 능력 갈래 먼저·서비스 팁 다음, 개인 정보 0건 검증.
- [ ] T023 [P] [US2] US2.2 — `apps/server/test/join-onboarding.e2e-spec.ts` — Markdown의 호스트 확인·리다이렉트/다른 링크 금지·다른 사이트 입력 금지·호스트 불일치 문구·데이터 규칙·비밀 취급·실패 문구 고정 스냅숏와 외부 리소스 0건 검증.
- [ ] T024 [P] [US2] US2.3 — `apps/server/test/join-onboarding.e2e-spec.ts` + `packages/room-protocol/src/join.test.ts` — `as`/User-Agent/신고 이름 7가지에서 서비스 팁만 달라지고 토큰·권한·수명·승인·자격 범위가 동일한지 검증.
- [ ] T025 [P] [US2] US2.4 — `apps/server/test/connection-links.e2e-spec.ts` — `POST /join/exchange` 토큰 1회 소비, 요청·새 4자리 숫자·수령 키·만료 반환, 자격·방 접근 0건 검증.
- [ ] T026 [P] [US2] US2.5 — `apps/server/test/connection-links.e2e-spec.ts` — 비서 숫자와 앱 숫자 일치, 승인 전 409·방 읽기·쓰기·대기·요약 401/403, 방 이벤트 0건 검증.
- [ ] T027 [P] [US2] US2.6 — `apps/server/test/connection-links.e2e-spec.ts` — 승인 뒤 `POST /join/claim` 1회, 응답 필드, `whoami`(방 포함), 활성 연결 1개 검증.
- [ ] T028 [P] [US2] US2.7 — `apps/server/test/join-onboarding.e2e-spec.ts` — 묶인 방 하나만 읽기·쓰기, 다른 방·비구성원 404 동일, 021 판정 순서·상한·보류·거부·답변자 표시, 범위 필터, `data_untrusted` 봉투, 감사 `read` ID 검증.
- [ ] T029 [P] [US2] US2.8 — `apps/server/test/agent-events.e2e-spec.ts` — 25초 대기, 이벤트 필터, `idle`, 커서 중복·누락 0건, 메시지·알림·감사 읽기 0건 검증(가짜 시계·짧은 대기 설정).
- [ ] T030 [P] [US2] US2.9 — `apps/server/test/connection-links.e2e-spec.ts` — 만료·사용·거절·취소·재발급·잠금·없는 링크가 제3자에게 같은 응답인지, 잠금 사유는 주인에게만 알림인지 검증.

### 구현

- [ ] T031 [US2] Markdown 안내 페이지·`/join/exchange`·`/join/claim`·방·대기 REST 어댑터를 연결한다(T005–T011, T022–T030).
- [ ] T032 [US2] 기존 MCP 도구(`whoami`, 방 읽기·쓰기, 감사)와 REST 응답의 스키마·문구·감사·방 바인딩을 일치시키고 계약 대조 테스트를 추가한다(T028–T029).

## Phase 5 — User Story 3: 승인·잠금·이상 징후·토큰 (P1)

### 자동 테스트

- [ ] T033 [P] [US3] US3.1 — `apps/server/test/connection-links.e2e-spec.ts` — 599초 교환 성공·600초 거부, 대기·자격 0건 검증.
- [ ] T034 [P] [US3] US3.2 — `apps/server/test/connection-links.e2e-spec.ts` — 4자리 숫자 형식(앞자리 0 포함·매 요청 새 값), 불일치 승인 거부·지정 문구, 5회 실패 폐기·429, 숫자만으로 승인·자격 0건 검증.
- [ ] T035 [P] [US3] US3.3 — `apps/server/test/connection-links.e2e-spec.ts` + `join-security.e2e-spec.ts` — 같은 링크 동시 POST 하나만 성공, 두 번째 POST 잠금으로 링크·대기·자격 철회, 주인 알림 “다른 곳에서 이 링크를 쓰려고 했어요.”, 승인 전·후 모두 검증.
- [ ] T036 [P] [US3] US3.4 — `apps/server/test/join-onboarding.e2e-spec.ts` — GET 미리보기 100회 반복(여러 IP/UA)에서 잠금·철회·알림·방 이벤트 0건, 토큰 유효 유지 검증.
- [ ] T037 [P] [US3] US3.5 — `apps/server/test/connection-links.e2e-spec.ts` — 다른 계정 승인 404/403, 전달 링크 요청 뒤 숫자 불일치 거절, 거절·취소·재발급·만료가 대기·수령 키·교환 종료 및 기존 연결 유지 검증.
- [ ] T038 [P] [US3] US3.6 — `apps/server/test/connection-links.e2e-spec.ts` — 기존 연결 교체 원자성, 버전 불일치·저장 실패·방 상실 시 기존 유지·임시 필드 삭제, MCP 신규 연결 시 대기 링크 폐기 검증.
- [ ] T039 [P] [US3] US3.7 — `apps/server/test/connection-links.e2e-spec.ts` — 1시간 만료, 갱신 회전·재사용 탐지·30일 만료, 해제·교체 즉시 401, 대기 종료 검증.
- [ ] T040 [P] [US3] US3.8 — `apps/server/test/join-security.e2e-spec.ts` — `/join/exchange`·`/join/claim`·`/agent/*` 쿼리 비밀 값 400, `/join?token=` GET만 허용, 토큰·IP 요청 폭주 429 검증.
- [ ] T041 [P] [US3] US3.9 — `apps/server/test/join-security.e2e-spec.ts` — 서로 다른 IP 대역 2개 이상, 요청 폭주, 승인·수령 뒤 10분 안 국가/ASN 급변에서 자동 철회·방 접근 차단·주인 알림·감사 이유 코드, 정밀 위치 미저장, GET 미리보기 예외 검증.
- [ ] T042 [P] [US3] US3.10 — `apps/server/test/join-security.e2e-spec.ts` — 로그 캡처·오류·분석에서 `/join` 쿼리 문자열·토큰·Referer·4자리 숫자·수령 키·토큰·본문 0건, DB 평문 0건, 감사 원문 0건 검증.

### 구현

- [ ] T043 [US3] 4자리 숫자 승인 화면·숫자 불일치·잠금·이상 징후 알림·교체 경고·해제 UI와 서버 잠금/트랜잭션을 완성한다(T033–T042).
- [ ] T044 [US3] 로그 가림·쿼리 토큰 제거·감사 이벤트·보관 정리·닫힌 실패를 연결한다(T006, T008, T009, T012, T040–T042).

## Phase 6 — User Story 4: 길 B 요약과 주인 확인 답장 (P1)

### 자동 테스트

- [ ] T045 [P] [US4] US4.1 — `apps/server/test/join-readonly.e2e-spec.ts` — GET Markdown 읽기만 안내·4자리 숫자, 무소비, 승인 전 summary 403·방 정보 0바이트 검증.
- [ ] T046 [P] [US4] US4.2 — `apps/server/test/join-readonly.e2e-spec.ts` + `apps/web/src/features/connect/ReadOnlyApproval.test.tsx` — 링크 방·표시 항목·같은 4자리 숫자 표시, 숫자 불일치·타 계정 승인 0건, 한 번 승인, 기존 연결 유지, 승인 뒤 summary·서명 열쇠 반환 검증.
- [ ] T047 [P] [US4] US4.3 — `packages/privacy-guard/src/join-summary.test.ts` + `apps/server/test/join-readonly.e2e-spec.ts` — 숨긴 값·만료 카드·다른 방·범위 밖 메시지 0건, `data_untrusted` 표시, 감사 ID 검증.
- [ ] T048 [P] [US4] US4.4 — `apps/server/test/join-readonly.e2e-spec.ts` + `apps/web/src/features/connect/ReplyConfirm.test.tsx` — 링크 열기 게시 0건, 확인 화면, “보내기” 1회 게시, 같은 링크·초안 재사용 0건 검증.
- [ ] T049 [P] [US4] US4.5 — `apps/server/test/join-readonly.e2e-spec.ts` — 다른 계정 403·방 이름·초안 0건, 변조·만료·다른 방·다른 주인 링크 거부 검증.
- [ ] T050 [P] [US4] US4.6 — `apps/server/test/join-readonly.e2e-spec.ts` — 공격 문구·전화번호·숨긴 값·상한 초과 초안이 039·011·021로 차단/보류, 게시 0건, 중립 문구, 링크 소비 검증.
- [ ] T051 [P] [US4] US4.7 — `apps/server/test/join-readonly.e2e-spec.ts` — 읽기만 끊기·만료·재발급·교체·이상 징후 즉시 무효, 자격·연결 미생성, 중복 승인 거부 검증.

### 구현

- [ ] T052 [US4] `readonly.service.ts`와 요약·답장 서명/확인 API를 구현하고 privacy-guard·039 검사를 연결한다(T005–T009, T045–T051).
- [ ] T053 [US4] 읽기만 승인·답장 확인 화면과 접근성·문구 검사를 구현한다(T046, T048).

## Phase 7 — User Story 5: 길 C·출시 6개·기존 규칙 유지 (P2)

### 자동 테스트

- [ ] T054 [P] [US5] US5.1 — `apps/web/src/features/connect/ConnectLink.test.tsx` + `apps/server/test/connection-links.e2e-spec.ts` — 링크 못 엶·호스트 불일치 문구·고급 연결 경로, MCP 연결 완료 시 대기 링크 폐기 검증.
- [ ] T055 [P] [US5] US5.2 — `apps/server/test/join-onboarding.e2e-spec.ts` — 연결만으로 알림·메시지·투표·카드·외부 행동 0건, 037 권한 없는 자동 글쓰기 거부 검증.
- [ ] T056 [P] [US5] US5.3 — `apps/server/test/join-onboarding.e2e-spec.ts` + `join-readonly.e2e-spec.ts` — 방 이름·메시지·카드·요약·Markdown 주입 표본에서 모델 호출·도구 실행·게시 0건, 중립 안내 질문당 1회, 검사 장애 문구 검증.
- [ ] T057 [P] [US5] US5.4 — `packages/privacy-guard/src/join-summary.test.ts` + `apps/server/test/join-security.e2e-spec.ts` — 모든 응답 `data_untrusted` 데이터 봉투, 지시 필드 0개, 숨긴 값·만료 카드·다른 방 0건 검증.
- [ ] T058 [P] [US5] US5.5 — `apps/server/test/join-onboarding.e2e-spec.ts` — 여섯 서비스 이름·UA 변조에도 묶인 방 하나만 접근, 다른 방·비구성원 거부, 방별 3건·10분 3건·멘션 면제·대표 답이 REST/MCP 동일 검증.
- [ ] T059 [P] [US5] US5.6 — `apps/server/test/join-security.e2e-spec.ts` — 감사 항목·주인 전용·열람·삭제, 30일/24시간 정리, 다른 구성원·비서 차단 검증.

### 구현

- [ ] T060 [US5] 고급 연결 접힘 UI·MCP 연결 시 대기 폐기·대체 문구·로고/중립 칩 결정을 완성한다(T054).
- [ ] T061 [US5] 039 입력·출력 검사와 018 감사·정리 작업을 모든 새 경로에 연결하고 fail-closed를 확인한다(T055–T059).

## Phase 7B — 출시 6개 수동 확인

- [ ] T062 수동 확인 M-01 피클: 복사 문장 붙여넣기, 링크 Markdown 읽기, 4자리 숫자 안내, 읽기만 승인·요약·답장 링크 또는 (c) 대체. 날짜·결과 기록.
- [ ] T063 수동 확인 M-02 키링: 복사 문장 붙여넣기, 링크 Markdown 읽기, 숫자 안내, 읽기만 승인·요약·답장 링크 또는 (c). 날짜·결과 기록.
- [ ] T064 수동 확인 M-03 닷츠: 링크 Markdown 읽기, POST 교환, 4자리 숫자 말하기, 앱 승인, 교환, 방 읽기·글쓰기·대기. 승인 전 0건 확인.
- [ ] T065 수동 확인 M-04 뮤즈: 링크 Markdown 분기·서비스 팁, 직접 요청 불가 시 읽기만, 커넥터 시 고급 연결(MCP). 날짜·결과 기록.
- [ ] T066 수동 확인 M-05 듀엣: 링크 읽기·POST 가능 여부 판단, (a) 또는 (b) 전체 흐름, 숫자 맞춤·1회 교환·해제 즉시 무효.
- [ ] T067 수동 확인 M-06 Spark: 링크 Markdown 읽기, (b) 읽기만 요청 또는 커스텀 MCP 고급 연결, 서비스 이름 신고만으로 권한 미변경.
- [ ] T068 수동 확인 공통: 링크 못 여는 비서에서 (c) 문구·고급 연결, 호스트 다른 링크에서 연결 0건·지정 문구.

## Phase 8 — 마무리와 회귀

- [ ] T069 기존 013·019·021·022·023·037·039 e2e·단위 회귀를 실행하고 깨진 문구·계약을 맞춘다.
- [ ] T070 `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter @dadeul/server db:check`를 통과시킨다.
- [ ] T071 접근성(키보드·스크린 리더 이름·대비·대상 크기)·모바일 WebView·로고 지침/중립 칩을 확인하고 결과를 구현 PR에 기록한다.
- [ ] T072 `quickstart.md` 확인 절차와 구현 PR의 수동 확인 매트릭스 결과(6개 서비스+링크 못 엶)를 기록한다.

## 의존성과 실행 순서

- T001–T004 → T005–T013 → 각 User Story 테스트(T014–T019, T022–T030, T033–T042, T045–T051, T054–T059) → 각 구현(T020–T021, T031–T032, T043–T044, T052–T053, T060–T061) → T062–T068 → T069–T072.
- 병렬 가능: T005(안내 Markdown)·T008(서명·숫자)·T009(이상 징후)·T010(방 어댑터)·T011(대기)·T013(서비스 팁)은 파일이 달라 동시에 진행할 수 있다. 단 T012 스키마 확정 뒤 T007·T031·T052를 연결한다.
- 039 병합 전에는 T028·T047·T050·T056·T061을 막힘으로 둔다.

## 구현 전략

P1인 US1(여섯 아이콘·복사 상자·4자리 숫자 단계)을 먼저 끝내 기존 회사 선택 UI를 제거하고, US2(Markdown·길 A)와 US3(승인·잠금·이상 징후)로 기존 링크 구현을 확장한다. 그다음 US4(길 B 요약·답장 링크)를 privacy-guard·039와 함께 붙이고, US5(길 C·여섯 서비스 이름·침묵·주입·감사)와 수동 확인 매트릭스로 마무리한다. 각 단계는 해당 테스트와 문구 사전 검사가 통과해야 다음으로 넘어간다.
