# 작업 — 공개 카드 기반 후보 시간 계산

**Input**: [명세](./spec.md)와 [헌법 점검을 통과한 계획](./plan.md)

명세 병합 뒤 진행한다. 테스트를 먼저 작성해 실패를 확인하고 구현 뒤 통과 근거를 남긴다. 실행하지 않았거나 건너뛴 테스트는 완료로 표시하지 않는다. 모든 픽스처는 가상 값이다.

## Phase 1 — 준비

- [ ] T001 CONTRIBUTING.md의 사전 검사로 `specs/016-candidate-times/`를 확인하고 `packages/privacy-guard/src/coarsen.ts`의 `PublicCard`, `packages/room-protocol/src/time.ts`를 계획과 대조한다.

## Phase 2 — 공통 선행 작업

- [ ] T002 [P] `apps/server/src/scheduling/time-zone.spec.ts` — `Asia/Seoul`, `America/New_York`의 일광 절약 전후 날짜, `Asia/Kathmandu`(+05:45)에서 현지 날짜·시각 ↔ 실제 시각 변환, 존재하지 않는 현지 시각, 알 수 없는 시간대 오류를 검증한다.
- [ ] T003 `apps/server/src/scheduling/time-zone.ts` — `Intl.DateTimeFormat`만으로 T002를 통과시킨다.
- [ ] T004 `apps/server/src/scheduling/candidates.ts` — 계획의 타입, 오류 코드, 빈 결과를 반환하는 함수 골격을 만든다.

## Phase 3 — User Story 1 함께 가능한 시간 상위 3개 받기 (Priority: P1)

**목표와 독립 검증** — 고정한 `now`와 가상 카드로 FR-001–004를 확인한다.

### 자동 테스트

- [ ] T005 [P] [US1] US1.1 — `apps/server/src/scheduling/candidates.spec.ts` — 세 명 모두 `free`인 저녁에서 가장 이른 시작부터 서로 겹치지 않는 3개와 사람별 상태를 기대값과 비교한다.
- [ ] T006 [P] [US1] US1.2 — `apps/server/src/scheduling/candidates.spec.ts` — A 월요일 18:00–20:00만, B 화요일 18:00–20:00만 `free`인 입력(창 18:00–23:00, 2시간)에서 두 후보가 월·화 순이고 각 후보의 `free`는 한 명, 나머지는 `unavailable`이다. 결과가 비어 있으면 실패다.
- [ ] T007 [P] [US1] US1.3 — `apps/server/src/scheduling/candidates.spec.ts` — 부분 겹침에서 가능한 사람이 많은 자리가 먼저 오고 `unavailable` 구성원이 정확하다.
- [ ] T008 [P] [US1] US1.4 — `apps/server/src/scheduling/candidates.spec.ts` — `free` 2명 자리가 `free` 1명·`tentative` 2명 자리보다 앞서고 `free`가 같으면 `tentative`, 그다음 시작 시각으로 정렬한다. `free`·`tentative`가 맞닿은 구간에 걸친 자리는 `tentative`다.
- [ ] T009 [P] [US1] US1.5 — `apps/server/src/scheduling/candidates.spec.ts` — 같은 창·길이에서 A와 B 모두 09:00–11:00만 `free`인 입력, 전원 `unknown`인 입력, 구성원 0명 입력이 각각 빈 배열이고 예외가 없다. US1.2 입력과 결과가 달라야 한다(모든 자리에서 `free`·`tentative` 0명일 때만 빈 배열).

### 구현

- [ ] T010 [US1] `apps/server/src/scheduling/candidates.ts` — 구간 병합, 30분 격자, 상태 판정, 정렬과 겹침 제외 선택, `limit` 옵션을 구현한다. T004 이후. T005–T009를 실행한다.

## Phase 4 — User Story 2 시간대와 자정을 넘는 요청 (Priority: P1)

**목표와 독립 검증** — 서로 다른 오프셋과 자정을 넘는 창으로 FR-002를 확인한다.

### 자동 테스트

- [ ] T011 [P] [US2] US2.1 — `apps/server/src/scheduling/candidates.spec.ts` — `+09:00`와 `-05:00`으로 적은 같은 실제 시각이 함께 가능으로 계산되고 결과가 `+09:00` 표기다.
- [ ] T012 [P] [US2] US2.2 — `apps/server/src/scheduling/candidates.spec.ts` — 22:00–02:00 창, 3시간 요청에서 시작 자리가 22:00·22:30·23:00뿐이고 23:00–02:00 후보가 다음 날짜에 걸쳐 나온다. 23:30 이후 시작 자리와 범위 마지막 날 다음 날짜에 시작하는 자리는 없다.
- [ ] T013 [P] [US2] US2.3 — `apps/server/src/scheduling/candidates.spec.ts` — 18:10 시작 가능 구간에서 첫 후보가 18:30에 시작하고, `Asia/Kathmandu` 요청에서도 현지 정각·30분에 시작한다.

### 구현

- [ ] T014 [US2] `apps/server/src/scheduling/candidates.ts` — T003을 써서 현지 날짜·창 처리와 결과 오프셋 표기를 완성한다. T011–T013을 실행한다.

## Phase 5 — User Story 3 공개 영역과 유효한 카드만 사용하기 (Priority: P1)

**목표와 독립 검증** — 만료·미공개·비공개 입력으로 FR-003, FR-005, FR-006과 헌법 I·II·XII의 허용·차단을 확인한다.

### 자동 테스트

- [ ] T015 [P] [US3] US3.1 — `apps/server/src/scheduling/candidates.spec.ts` — 카드 없음, `valid_until`이 `now`와 같은 카드, 이전인 카드가 모두 `unknown`이고 순위가 이들이 없을 때와 같다. `now` 직후 만료되는 카드는 사용한다.
- [ ] T016 [P] [US3] US3.2 — `apps/server/src/scheduling/candidates.spec.ts` — `coarsenCard(card, { ...DEFAULT_DISCLOSURE_LEVELS, time: 'none' }).public`에서 시간 필드를 넘기면 `unknown`이고, 기본 공개 단계에서는 같은 카드가 `free`로 반영된다.
- [ ] T017 [P] [US3] US3.3 — `apps/server/src/scheduling/candidates.spec.ts` — `details` 단계 카드의 일정 시간이 `unavailable`로 반영되고, 표식 문자열을 넣은 제목·역·음식·예산·`standing_rules`가 1,000개 무작위 조합 결과 직렬화에 0건이다(SC-002).
- [ ] T018 [P] [US3] US3.4 — `apps/server/test/candidates.type-test.ts` — `PrivateCard`, `DelegationCard`, `PublicCard` 객체를 그대로 넘기는 호출에 `@ts-expect-error`를 달고 `pnpm --filter @dadeul/server typecheck`가 통과한다(오류가 사라지면 실패). `test/`는 타입 검사에 포함되고 Vitest 실행과 빌드에서는 빠진다.
- [ ] T019 [P] [US3] US3.5 — `apps/server/src/scheduling/candidates.spec.ts` — `free` 구간과 겹치는 `busy` 자리에서 그 구성원이 `unavailable`이고 겹치지 않는 자리에서는 `free`다.

### 구현

- [ ] T020 [US3] `apps/server/src/scheduling/candidates.ts` — 만료 판정, 공개 시간 정보 유무, 바쁜 시간 우선, 입력 타입 제한과 결과 객체 새로 만들기를 완성한다. T015–T019를 실행한다.

## Phase 6 — User Story 4 잘못된 요청 거부 (Priority: P2)

### 자동 테스트

- [ ] T021 [P] [US4] US4.1 — `apps/server/src/scheduling/candidates.spec.ts` — 표 기반으로 길이 0·45·1470분, 끝 날짜가 이른 범위, 32일 범위, `Mars/Base`, 길이보다 짧은 창, 중복 구성원 ID가 각 오류 코드로 거부된다.
- [ ] T022 [P] [US4] US4.2 — `apps/server/src/scheduling/candidates.spec.ts` — `now`가 범위 중간이면 그 이전에 시작하는 자리가 결과에 없다.

### 구현

- [ ] T023 [US4] `apps/server/src/scheduling/candidates.ts` — 검증과 `CandidateRequestError`를 완성하고 T021–T022를 실행한다.

## Phase 7 — 마무리

- [ ] T024 `apps/server/src/scheduling/candidates.spec.ts` — 입력을 `structuredClone`으로 비교해 변경이 없고 같은 입력의 결과가 같음을 확인한다. SC-003 규모 입력 계산 시간을 측정해 PR 본문에 기록한다(CI 실패 조건으로 두지 않는다).
- [ ] T025 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 실행하고 구현 PR에 017에서 연결할 함수 이름과 위치를 적는다.

## 의존성과 실행 순서

T001 → T002·T004(병렬) → T003 → Phase 3 → Phase 4 → Phase 5 → Phase 6 → Phase 7. 각 단계의 테스트 작업은 같은 파일이지만 서로 다른 `describe`라 함께 작성할 수 있다.

## 구현 전략

US1만으로 같은 시간대 요청의 후보를 낼 수 있다. US2로 시간대를, US3으로 개인정보 차단을 완성해야 017에서 사용할 수 있다. US4는 017의 입력 검증 전에 끝낸다.
