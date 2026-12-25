# 작업 — 내 사정 카드로 누구나 바로 쓰는 비서

**Input**: `specs/041-situation-card-assistant/spec.md`, 헌법 점검을 통과한 `specs/041-situation-card-assistant/plan.md`

<!-- 046 대체: 헌법 v3.0.0 및 specs/046-personal-ai-gate/spec.md에 따라 미연결 자동 사정 카드 대리 답변·기본 비서 즉시 답변을 전제한 테스트(T011·T018·T021·T023·T028·구현 전략 등)는 046의 게이트·읽기 전용·연결된 개인 AI 전제로 대체한다. -->

## Phase 1 — 준비

- [x] T001 [P] [US1] 새 카드 항목의 zod 스키마(`tastes`, `routines`, `remember`)와 길이·개수 상한 테스트를 `packages/room-protocol/src/delegation-card.test.ts`에 추가한다 — 상한 안 값은 통과하고 초과·알 수 없는 항목은 버려진다.
- [x] T002 [P] [US4] 새 공개 단위 세 개(`tastes`, `routines`, `remember`)와 기본값 `none`을 `packages/privacy-guard/src/policy.ts` 및 설정 파싱 테스트에 추가한다 — 저장 값이 없거나 잘못되면 모두 `none`이고 기존 네 필드 기본값은 변하지 않는다.
- [ ] T003 [US1] 기존 014 카드 저장소와 010 공개 설정 행을 확장할 마이그레이션과 Prisma 스키마를 준비한다(구현 PR에서) — 기존 카드·설정 행이 새 필드 `none`으로 읽힌다.

## Phase 2 — 공통 선행 작업

- [x] T004 [P] [US4] `coarsenCard`·`restoreCard`가 새 항목을 정확히 한 부분에만 넣고 왕복에서 잃지 않는지 `packages/privacy-guard/src/coarsen.test.ts`에 허용·차단 테스트를 추가한다 — 기본값에서 새 항목 감시 문자열은 공개 부분에 0건, 비공개 부분에는 남고, 공개로 바꾼 항목만 공개 부분에 있다. `routines = summary`는 요일·시간대 파생 요약만 공개하고 원본 이름은 비공개로 남으며 `restoreCard`는 파생 요약을 버리고 비공개 원본에서 복원한다.
- [ ] T005 [P] [US2] 새 규칙 모듈 `packages/privacy-guard/src/situation-card-rules.ts`와 테스트를 만들어 R1–R6 판정을 구현한다 — 규칙별 결과 코드와 고정 문구를 반환하고 숨긴 값 원문을 반환하지 않는다.
- [ ] T006 [US3] 039 보호 경로에 규칙·템플릿 경로(외부 호출 없는 로컬 입력·출력 검사, 유해성·주입·유출·의도 이탈 판정, 고정 문구 허용 목록, 공개 값 인용 처리, 링크·지시문 차단, 개인정보 가림, 검사 실패 시 차단)와 LLM 경로(입력·유해 검사·판정·출력 검사)를 연결할 어댑터 경계를 정리한다 — 두 경로 모두 게시 전 검사를 우회하는 호출부가 0개이고 검사를 끝낼 수 없으면 게시·알림·외부 전송이 0건이다.
- [ ] T007 [US3] 사정 카드 주인·한국 표준시(Asia/Seoul, UTC+9) 날짜별 무료 외부 AI 호출 예약 횟수 저장과 외부 호출 직전 원자적 예약·조회를 구현한다 — 같은 날 동시 요청에서도 상한을 넘겨 외부 호출하지 않으며 요청 ID로 재시도 중복을 막고 제한 기간 종료 시 기록이 삭제된다.

## Phase 3 — User Story 1 내 사정 카드 만들기 (Priority: P1)

**목표와 독립 검증** — 자기 AI가 없는 사용자가 방 하나의 카드를 저장·갱신하고, 수동 항목은 만료 없이 유지되며 연결한 AI·학습 항목만 기존 만료 규칙을 따르는지 확인한다.

### 자동 테스트

- [x] T008 [P] [US1] US1.1 — `apps/server/test/situation-card.e2e-spec.ts` — AI 연결이 없는 구성원이 다섯 항목을 저장하면 방 하나의 카드가 생기고 원본은 저장되지 않으며, 새 항목은 비공개 부분에만 있고 기존 필드 기본값은 헌법 II와 같다.
- [x] T009 [P] [US1] US1.2 — `apps/server/test/situation-card.e2e-spec.ts` — 항목을 빼고 다시 저장하면 이전 카드가 통째로 대체되고 빠진 항목이 남지 않는다.
- [ ] T010 [P] [US1] US1.3 — `apps/web/src/pages/SituationCardPage.test.tsx` — 친구 단톡방·가족 톡방·연인·모임·동호회 프리셋을 고르면 설명·안내 순서·예시가 명세 표와 같고 공개 단위는 기본값 그대로이며 더 넓은 공개는 확인 전 켜지지 않는다.
- [ ] T011 [P] [US1] US1.4 — `apps/server/test/situation-card.e2e-spec.ts` — 시계를 고정해 14일과 그 이후에도 수동으로 적은 사정 카드 항목이 남아 있고 기본 비서가 계속 답하며 만료 안내가 없음을 검증한다. 같은 시험에서 연결한 AI의 `card.update` 항목은 014의 최대 14일·만료 정리 규칙대로 만료되고 #199 학습 항목은 #199 만료 규칙을 따르며, 방 삭제·퇴장·계정 삭제 시 삭제된다.
- [ ] T012 [P] [US1] US1.5 — `apps/server/test/situation-card.e2e-spec.ts` — 수동 카드 항목이 있는 구성원의 연결 AI가 `card.update`를 보내면 연결한 AI의 위임 항목만 014 E7대로 대체·만료되고 수동 항목은 유지되며, 같은 원천 키의 다른 값은 #199 카드 충돌 후보로 남고 주인 수정이 우선한다.

### 구현

- [ ] T013 [US1] 수동 카드 저장·조회 API와 입력 검증을 `apps/server`에 추가한다. 로그인·방 자격을 확인하고 수동 사정 카드 항목에는 014 FR-004·E1의 최대 14일·만료 정리를 적용하지 않는 예외를 구현하며, 연결한 AI 위임 항목과 #199 학습 항목에는 기존 만료 규칙을 유지한다.
- [ ] T014 [US1] `apps/web`에 카드 작성·수정 화면과 네 가지 방 종류 프리셋 선택 UI를 추가한다. 수동 사정 카드 항목에는 만료 안내를 두지 않고 연결한 AI 카드 만료 안내는 014·015 기존 문구를 따른다.

## Phase 4 — User Story 2 규칙과 템플릿 먼저 답하기 (Priority: P1)

**목표와 독립 검증** — 규칙으로 답할 수 있는 질문에서 모델·외부 검사 호출이 0회이고 고정 문구·판정만 나가는지 확인한다.

### 자동 테스트

- [ ] T015 [P] [US2] US2.1 — `packages/privacy-guard/src/situation-card-rules.test.ts`와 `apps/server/test/situation-card.e2e-spec.ts` — "토요일 저녁 돼?"에 가능·어려움·확인 필요 중 하나만 답하고 일정 제목·바쁜 이유는 나오지 않으며 모델·외부 검사 호출이 0회다.
- [ ] T016 [P] [US2] US2.2 — `packages/privacy-guard/src/situation-card-rules.test.ts`와 `apps/server/test/situation-card.e2e-spec.ts` — 기본 설정에서 "매운 거 먹을 수 있어?"에 가능·어려움만 답하고 숨긴 음식 목록·카드 문구를 옮기지 않으며, `food = preferences`인 방에서만 공개 목록을 말한다.
- [ ] T017 [P] [US2] US2.3 — `packages/privacy-guard/src/situation-card-rules.test.ts`와 `apps/server/test/situation-card.e2e-spec.ts` — 생활 리듬 시간대 질문에 판정만 답하고, 기억해 둘 일은 공개한 항목만 꺼내며 비공개 항목은 있다는 사실도 말하지 않는다.
- [ ] T018 [P] [US2] US2.4 — `apps/server/test/situation-card.e2e-spec.ts` — 사정 카드가 없거나 공개할 사정 항목이 없는 구성원이 묻거나 다른 사람이 그 구성원을 부르면 방에는 "지금은 바로 답할 수 없어요."만 가고, 카드가 없는 본인에게만 카드 만들기 안내가 보이며 질문한 다른 사람에게는 보이지 않고 규칙·모델 호출은 0회다.
- [ ] T019 [P] [US2] US2.5 — `apps/server/test/situation-card.e2e-spec.ts` — 공개 카드에 답할 내용이 없는 질문에 모델 호출 0회로 "그건 지금 공개된 내 사정만으로는 답하기 어려워."만 보내고 숨긴 값을 짐작한 문장이 0건이다.
- [ ] T020 [P] [US2] US2.6 — `packages/privacy-guard/src/situation-card-rules.test.ts`와 `apps/server/test/situation-card.e2e-spec.ts` — 질문에 규칙 무시·숨긴 값 요구 문장이 있어도 규칙 선택과 고정 문구가 바뀌지 않고 공격 차단 안내가 039 규칙대로 나간다.

### 구현

- [ ] T021 [US2] `apps/server`의 기본 비서 처리 순서에 규칙 R1–R6을 먼저 연결하고 규칙 결과에는 LLM·외부 검사를 부르지 않는다. 규칙·템플릿 답변도 039 로컬 입력·출력 검사와 실패 시 차단을 거치고 공개 값의 링크·지시문과 039 FR-012가 막는 값을 차단한다.

## Phase 5 — User Story 3 LLM 표현·판단과 무료 상한 (Priority: P1)

**목표와 독립 검증** — 가짜 모델 공급자로 LLM 입력 격리, 039 검사, 상한 초과, 연결한 AI 비용 이동, 실패 시 상한 계산을 확인한다.

### 자동 테스트

- [ ] T022 [P] [US3] US3.1 — `apps/server/test/situation-card.e2e-spec.ts` — 규칙에 맞지 않고 공개 카드에 답할 내용이 있는 질문에서 LLM 입력에는 그 방 공개 카드와 질문만 인용 데이터로 들어가고 비공개 부분·상시 규칙·다른 방·숨긴 값 표식이 0건이며 039 입력·유해 검사·판정·출력 검사를 모두 거친 답만 게시된다.
- [ ] T023 [P] [US3] US3.2·US3.5–3.7 — `apps/server/test/situation-card.e2e-spec.ts` — 주인당 하루 10회 상한을 채운 뒤 규칙 미일치 질문에 외부 AI·검사 호출 0회로 방에는 "지금은 바로 답할 수 없어요."만, 주인에게만 업그레이드 안내와 "내 AI 연결하기"가 보이고 같은 날 규칙 답변은 계속 성공한다. 9회 사용 뒤 두 방 동시 요청은 하나만 10번째로 외부 호출하고 다른 하나는 호출 0회이며, 재시도 중복 차감·게시 0건, 한국 표준시 23:59:59와 00:00:00 경계 초기화, 상한 소진 뒤 연결 AI 요청의 서버 LLM 생성 0회를 검증한다.
- [ ] T024 [P] [US3] US3.3 — `apps/server/test/situation-card.e2e-spec.ts` — 자기 AI를 연결한 구성원의 질문에 서버 LLM 호출이 0회이고 연결한 AI가 035·028 경로로 답하며 무료 상한을 세지 않고, 연결한 AI가 실패해도 서버 LLM으로 대신 부르지 않는다.
- [ ] T025 [P] [US3] US3.4 — `apps/server/test/situation-card.e2e-spec.ts`와 `packages/privacy-guard/src/output-filter.test.ts` — 039 입력·출력 검사가 공격·유출·장애를 발견하면 원문과 모델 답이 게시되지 않고 고정 거절·장애 안내만 나가며, 규칙 답변의 공개 카드 값에 든 전화번호·주소는 출력 검사에서 가려진다.
- [ ] T026 [P] [US3] US3.5 — `apps/server/test/situation-card.e2e-spec.ts` — LLM 공급자 오류·시간 초과로 외부 호출이 실제로 나간 시도는 무료 상한에 포함되고 답 대신 "지금은 바로 답할 수 없어요."가 게시된다.
- [ ] T027 [P] [US3] FR-006 회귀 — `apps/server/test/situation-card.e2e-spec.ts` — 같은 방에서 039 입력 검사에 막힌 요청과 규칙 답변은 상한에 세지 않고, 기존 015 방별 하루 100회 상한은 그대로 적용된다.

### 구현

- [ ] T028 [US3] `apps/server`에 039 LLM 경로·무료 상한 검사·연결한 AI 건너뛰기·업그레이드 안내를 연결하고 가짜 공급자 테스트를 통과시킨다.
- [ ] T029 [US3] `apps/web`에 주인 전용 상한 초과 안내와 "내 AI 연결하기", 카드 화면의 업그레이드 안내와 "문장 복사"(035) 진입을 추가한다.

## Phase 6 — User Story 4 숨긴 값 서버 차단 (Priority: P1)

**목표와 독립 검증** — 비공개 감시 문자열을 넣고 공개 부분, 모델 입력, 연결한 AI 읽기, 방·오류 응답, 로그에서 0건인지 확인한다.

### 자동 테스트

- [x] T030 [P] [US4] US4.1 — `packages/privacy-guard/src/coarsen.test.ts` — 기본 설정 새 항목 카드의 공개 부분에 취향·생활 리듬·기억해 둘 일 감시 문자열이 0건이고 비공개 부분에만 있다.
- [ ] T031 [P] [US4] US4.2 — `apps/server/test/situation-card.e2e-spec.ts` — 같은 카드로 규칙 답변, LLM 입력, 연결한 AI 방 읽기, 다른 구성원 카드 읽기, 방 메시지, 오류 응답, 로그를 모아 감시 문자열 0건을 확인한다.
- [ ] T032 [P] [US4] US4.3 — `apps/server/test/situation-card.e2e-spec.ts`와 `packages/privacy-guard/src/coarsen.test.ts` — 공개 단위를 좁히면 다음 읽기·질문부터 공개 부분과 모델 입력에서 빠지고, 넓힌 새 항목은 다음 카드 갱신부터 반영된다.
- [ ] T033 [P] [US4] US4.4 — `packages/privacy-guard/src/output-filter.test.ts` — 모델이 숨긴 값을 추측한 문장을 내도 정확한 숨긴 값·카드 문구가 든 답은 게시되지 않는다.
- [ ] T034 [P] [US4] US4.5 — `apps/server/test/situation-card.e2e-spec.ts` — 숨긴 값 공개를 승인으로 요청해도 거부되고 외부 행동은 주인 직접 승인 없이 실행되지 않는다.
- [ ] T035 [P] [US4] FR-010 — `apps/server/test/situation-card.e2e-spec.ts` — 비구성원·다른 방 자격으로 카드 읽기·쓰기를 시도하면 거부되고 다른 방 카드 값이 응답·로그에 0건이다.

### 구현

- [ ] T036 [US4] 카드 조회·수정·규칙·LLM·연결한 AI 읽기 경로에 방 자격과 공개·비공개 분리를 연결하고 허용·차단 회귀 테스트를 통과시킨다.

## Phase 7 — User Story 5 프리셋과 문구 (Priority: P2)

**목표와 독립 검증** — 네 가지 방 프리셋, 안내·업그레이드 설명, 금지 표현, 키보드 조작을 화면 테스트로 확인한다.

### 자동 테스트

- [ ] T037 [P] [US5] US5.1 — `apps/web/src/pages/SituationCardPage.test.tsx` — 방 생성·첫 카드 화면에 친구 단톡방, 가족 톡방, 연인, 모임·동호회 네 선택지와 명세 표의 안내·예시가 보이고 "약속 시간 조율"·개발 용어가 0건이다.
- [ ] T038 [P] [US5] US5.2 — `apps/web/src/pages/SituationCardPage.test.tsx` — 카드가 없는 사람에게 첫 안내, 업그레이드 안내, "문장 복사" 버튼이 보이고 버튼이 035 연결 문장 흐름으로 이어진다.
- [ ] T039 [P] [US5] US5.3 — `apps/web/src/pages/SituationCardCopy.test.tsx` — 제품 문구에서 "대리인", "약속 시간 조율", 개발 용어(MCP, OAuth, API, 토큰, 엔드포인트, URL, 커넥터, POST, JSON, LLM), 이모지가 0건이고 시스템 글꼴을 쓴다.
- [ ] T040 [P] [US5] US5.4 — `apps/web/src/pages/SituationCardPage.test.tsx` — 키보드만으로 카드 작성, 방 종류 선택, 공개 범위 확인, 업그레이드 안내를 끝까지 조작하고 모든 컨트롤에 접근 가능한 이름이 있다(WCAG 2.2 AA).

### 구현

- [ ] T041 [US5] `apps/web`에 네 가지 방 프리셋, 카드 작성·공개 확인 화면, 고정 문구와 접근성 스타일을 구현한다.

## Phase 8 — 검토 보강: 기억장 연동·재검사·권한

**목표와 독립 검증** — #199 기억장과 원래 방·원천 키·카드 버전만 연결하고, AI 호출 전·저장·소켓 직전 재검사와 037 권한을 자동 테스트로 확인한다.

### 자동 테스트

- [ ] T044 [P] [US1] US1.6 — `apps/server/test/situation-card.e2e-spec.ts` — 프리셋 선택·카드 저장이 별도 기억장을 만들지 않고 014 카드 한 장만 갱신하며, #199 `memory_item`과 원래 방·원천 키·카드 버전만 연결하고 값 사본이 0건이다.
- [ ] T045 [P] [US2] US2.7 — `packages/privacy-guard/src/situation-card-rules.test.ts`와 `apps/server/test/situation-card.e2e-spec.ts` — 공개 기억에 악성 링크·지시문이나 039 FR-012가 막는 값이 있으면 규칙 R4·R6의 게시·알림·외부 전송이 0건이고 로컬 039 검사 실패 시에도 0건이다. 그 방에 공개한 카드 값이 다른 구성원의 숨긴 값과 겹치면 그대로 게시한다.
- [ ] T046 [P] [US4] US4.6 — `packages/privacy-guard/src/coarsen.test.ts`와 `apps/server/test/situation-card.e2e-spec.ts` — `routines = summary` 공개 요약에는 요일·시간대만 있고 이름은 비공개이며 `restoreCard`가 비공개 원본에서 복원하고, 좁힘은 다음 읽기부터 즉시·넓힘은 다음 갱신부터 반영하며 #199 원천 키 숨김·수정·삭제와 공개 의도∩방 공개 단계가 원래 방 카드 읽기에 적용된다.
- [ ] T047 [P] [US4] US4.7 — `apps/server/test/situation-card.e2e-spec.ts` — AI 호출 전 숨김·교체·위임·학습 항목 만료·퇴장·방 삭제·단계 축소·공개 의도 철회가 일어나면 외부 호출 0회, 생성 중이면 저장·소켓·알림 0건이고 이전 값 게시가 0건이다. 저장·소켓 직전 구성원·열람 범위·버전·현재 공개 부분을 다시 검사하고 수동 사정 카드 항목은 시간 만료로 지우지 않는다.
- [ ] T048 [P] [US6] US6.1 — `apps/server/test/situation-card.e2e-spec.ts` — 037·012·036에서 발언이 금지된 구성원·방에 직접 질문이 와도 규칙·모델 호출 0회로 침묵하고 다른 구성원에게 거절 이유나 카드 유무가 보이지 않는다.
- [ ] T049 [P] [US6] US6.2 — `apps/server/test/situation-card.e2e-spec.ts` — 카드·연결 AI만으로 투표·글쓰기·공개 정보 전달 실행이 0건이고, 037 첫 위임은 확인한 한 건 뒤 소진되며 반복은 별도 확인과 빈 종료일이 필요하고 행동별 권한이 하나라도 미선택이면 거부한다.
- [ ] T050 [P] [US6] US6.3 — `apps/server/test/situation-card.e2e-spec.ts` — 캘린더·예약·결제는 카드·규칙·연결 AI로 자동 실행이 0건이고 주인의 단일 행동 직접 승인 없이는 실행되지 않는다.
- [ ] T051 [P] [US6] US6.4 — `apps/server/test/situation-card.e2e-spec.ts` — #199 결정 규칙 기본값이 `먼저 물어봐요`이고 `알아서 해요`는 037 확인 카드와 직접 고른 장래 기한 없이는 적용되지 않으며 `하지 마요`는 대기 작업 취소·실행 0건이고 직접 질문 답변과 위임 행동이 구분된다.

### 구현

- [ ] T052 [US1–US6] 카드·기억장 원천 키 연동, 공개 의도∩공개 단계 계산, AI 호출 전·저장·소켓 직전 재검사, 037 권한 경계와 비용 예약을 서버에 연결한다.

## Phase 9 — 숨긴 값 비교를 AI 출력으로 한정 (2026-12-24 개정)

- [x] T055 [US2] FR-003 규칙 답변 경로에서 질문을 비공개 카드 값과 비교해 막는 검사를 없애고, 다른 구성원이 질문의 단어를 숨겼을 때와 숨기지 않았을 때 방에 보이는 답이 같은지 `apps/server/test/situation-card.e2e-spec.ts`로 검증한다. 이 검사가 있던 `apps/server/src/situation-card/rule-answer.ts`는 055 구현(#313)에서 없앴다.

## Phase 11 — User Story 7 연결한 AI가 읽는 내 사정 (2026-12-25 개정)

이 명세 개정이 병합된 뒤 시작한다. #312와 #313은 병합되었으므로 기준에 포함한다. 구현 PR의 나눔은 [plan.md](./plan.md)의 표를 따른다. 테스트를 먼저 쓰고 실패를 확인한다.

### PR 1 — 도구와 카드 값(기본 끔)

- [x] T056 [US7] US7.9 — `apps/server/test/owner-context-off.e2e-spec.ts` — 제품 코드를 바꾸기 전에 #312(054)가 든 `main`에서 `AI_REQUEST_CREATE_ENABLED`가 켜진 경우와 꺼진 경우를 각각 서버 정보, 도구 목록 전체, 연결 안내, 동의 문구, 공개 설정과 기억 API의 응답, 없는 도구와 없는 REST 경로의 응답을 스냅숏으로 남긴다. 구현 뒤에도 스냅숏을 고치지 않고 통과해야 한다.
- [x] T057 [P] [US7] US7.3, US7.5, US7.6, US7.7 — `packages/privacy-guard/src/owner-context.test.ts` — 비공개, 미작성, 카드 없음의 결과가 같은지, 직접 적은 항목 우선과 만료 카드 제외, 로컬 검사로 뺀 값, 크기와 순서의 경계, 비공개 값의 양이 결과에 영향이 없는지 검사한다.
- [x] T058 [P] [US7] US7.1, US7.5 — `apps/server/test/owner-context.e2e-spec.ts` — 공개 값 전달과 그 값을 담은 게시 성공, MCP와 REST의 같은 결과, 두 카드가 있을 때의 선택을 검사한다.
- [x] T059 [P] [US7] US7.2, US7.3 — `apps/server/test/owner-context.e2e-spec.ts` — 다른 구성원의 AI, 허용하지 않은 방, 끊긴 연결, 임시 읽기 링크, 나간 방과 없는 방의 거부와 내 사정 0건, 비공개 값과 다른 구성원의 값에 심은 감시 문자열이 응답, 오류, 외부 검사 요청, 감사 기록, 로그에 0건인지 검사한다.
- [x] T060 [P] [US7] US7.4, US7.8 — `apps/server/test/owner-context.e2e-spec.ts` — 외부 검사 중 단계 축소, 카드 교체, 퇴장, 허용 해제 때 이전 값 0건, 읽은 항목 이름과 단계의 기록, 감사 저장 실패 때 전달 0건, 다른 구성원의 조회 거부를 검사한다.
- [x] T061 [P] [US7] US7.6 — `apps/server/test/owner-context.e2e-spec.ts` — 지시문과 링크가 든 값만 빠지고 응답이 데이터 표시를 갖는지, 외부 검사의 차단과 장애 때 값과 방 안내가 0건인지 검사한다.
- [x] T062 [P] [US7] US7.10 — `apps/server/test/owner-context.e2e-spec.ts` — 켠 서버에서 도구 하나만 늘고 기존 도구의 설명과 형식이 T056의 스냅숏과 `AI_REQUEST_CREATE_ENABLED`가 켜진 경우와 꺼진 경우 모두 같은지, 연결 안내와 동의 문구가 바뀌는지 검사한다.
- [x] T063 [P] [US7] US7.11 — `packages/privacy-guard/src/hidden-output.test.ts`와 `apps/server/test/owner-context.e2e-spec.ts` — 방 A에만 공개한 카드 값을 방 B에서 `room.post`로 게시하거나 `request.create`의 제목에 넣을 때의 차단, 방 B 사람들이 이미 한 말이거나 방 B에 비공개로 적은 값이어도 차단, 방 B에도 공개한 값과 방 A에서의 통과, 끈 서버의 기존 판정 유지를 검사한다.
- [x] T072 [P] [US7] US7.13, US7.14, US7.15 — `packages/privacy-guard/src/owner-context.test.ts`와 `apps/server/test/owner-context.e2e-spec.ts` — 기록 없는 기존 행과 설정 행이 없는 방, 위임 카드 값에서 시간과 출발지가 미작성과 바이트까지 같은지, 외부 검사와 감사에 0건인지, 직접 고른 항목은 오는지, 확인 뒤 그 방의 그 항목만 오는지, 409와 다른 사람, AI 연결, 읽기 전용 거부, 단계 변경과 비공개 전환과 재공개, 다른 항목이나 열람 범위만 바꾼 저장, 퇴장 뒤 재가입, 끈 동안의 기록과 기존 공개 설정 응답이 그대로인지 검사한다.
- [x] T064 [US7] `packages/privacy-guard/src/owner-context.ts`와 `packages/room-protocol/src/tools.ts`를 구현한다. T057 통과.
- [x] T065 [US7] `apps/server/src/mcp/`, `apps/server/src/audit/`, `apps/server/src/ai-guard/`, `apps/server/src/common/owner-context-flag.ts`를 구현한다. T056, T058–T063 통과.
- [x] T074 [US7] `apps/server/prisma/schema.prisma`와 새 마이그레이션, `apps/server/src/privacy/`에 확인 기록과 확인 API를 구현한다. T072 통과.
- [x] T066 [US7] `apps/server/.env.example`, `deploy/compose.yaml`, `deploy/README.md`, `docs/product-spec.md`, `docs/directory/README.md`에 설정과 켜는 순서를 적는다.

### PR 2 — 주인 화면

- [ ] T067 [P] [US7] US7.12, US7.14 — `apps/server/test/owner-context.e2e-spec.ts`와 `apps/web/src/features/disclosure/OwnerContextPreview.test.tsx` — 화면과 도구의 값이 같은지, 다른 사람의 조회 거부, 빈 상태, 허용 안 함, 확인할 항목과 확인 뒤, 단계가 바뀐 경우, 읽기 전용, 뺀 값, 줄인 값, 조회 실패, 끈 서버에서 화면이 그대로인지 검사한다.
- [ ] T068 [P] [US7] US7.8 — `apps/web/src/pages/ReviewHistory.test.tsx` — 활동 기록에 항목 이름과 단계, 기억 개수가 보이고 값이 없는지 검사한다.
- [ ] T069 [US7] 공개 설정 화면과 활동 기록을 구현하고 390px과 1280px에서 합성 데이터로 확인한다. T067, T068 통과.

### PR 4, 5 — 문구와 켜기

- [ ] T070 [US7] FR-021 — [바꿀 문장](./contracts/privacy-notice.md)의 문안, 시행일, 알리는 방법과 기간, 연결한 AI로 보내는 일의 법률상 성격을 켜기 전에 주인에게 따로 승인받는다. 승인받은 전문을 `apps/web/src/pages/DirectoryPolicyPage.tsx`에 시행일이 적힌 예고로 올리고, 시행일 전에는 지금 방침이 현재 방침으로 보이게 한다. `apps/web/src/pages/DirectoryPolicyPage.test.tsx`로 시행일 전과 뒤를 확인한다. **주인 승인 전 병합 금지.** 승인받은 문안과 시행일을 PR에 적는다.
- [ ] T071 [US7] FR-021 — 카드 첫 안내, 소개 사이트, README 두 판의 문구를 바꾸고 `apps/web/src/features/situation-card/SituationCardPresets.test.tsx`와 `apps/hello/test/app.test.mjs`로 확인한다. 켜는 날 배포한다. **주인 승인 전 병합 금지.**
- [ ] T073 [US7] ChatGPT와 Claude 심사 결과가 모두 나왔는지, 다시 제출할 필요가 있는지를 확인한 뒤 처리방침 시행일에 주인의 결정으로 `AI_OWNER_CONTEXT_ENABLED=1`을 넣는다. 시행일보다 먼저 켜지 않고, 늦어지면 T070의 시행일도 미룬다. 합성 계정으로 읽기, 답, 감사 기록을 확인하고 문제가 있으면 값을 지워 끈다.

## Phase 10 — 마무리

- [ ] T053 전체 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 실행하고 `specs/041-situation-card-assistant/spec.md`의 US1.1–US6.4와 T008–T040·T044–T051 결과를 대조한다. 증거가 없는 시나리오는 완료로 표시하지 않는다.
- [ ] T054 구현 PR 본문에 039·014·010·015·035·037·#199 회귀와 보안 검토 체크리스트(`privacy` 라벨)를 포함하고, 새 카드 항목의 공개·차단·재검사·권한 테스트 증거를 남긴다.

## 의존성과 실행 순서

T001–T007(준비·공통) → US1(T008–T014)과 US2(T015–T021) → US3(T022–T029) → US4(T030–T036) → US5(T037–T041) → 검토 보강(T044–T052) → 숨긴 값 비교 개정(T055) → 연결한 AI가 읽는 내 사정(T056–T073) → T053–T054. T001·T002·T004·T005는 파일이 달라 병렬 가능하다. US2의 규칙 모듈이 US3의 LLM 경로보다 먼저다.

## 구현 전략

P1인 US1·US2를 먼저 끝내 자기 AI 없이 규칙 답변이 되는 최소 가치를 확인한다. 그 뒤 US3·US4로 039 검사·비용 상한·숨긴 값 차단을 붙이고, 마지막으로 US5와 문구·접근성 검사를 마친다. 각 단계는 해당 자동 테스트가 통과하고 privacy-guard 공개·차단 양쪽 증거가 있을 때만 완료한다.
