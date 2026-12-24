# 작업 — 보류 메시지, 승인 요청, AI 접근 기록 화면

**Input**: `/specs/052-ai-review-inbox/`의 spec.md, plan.md

## Phase 1 — 공통

- [ ] T001 apps/web/src/api/review.ts에 기존 API 호출과 조회를 만든다.
- [ ] T002 apps/web/src/features/review/rules.ts에 승인 선별, 거부 뒤 판정, 기록 문구를 만든다.

## Phase 2 — User Story 1·2·5 확인할 것 (P1)

### 자동 테스트

- [ ] T003 [P] US1.1, US1.2, US1.3, US1.4, US1.5, US1.6 — apps/web/src/pages/ReviewHeld.test.tsx — 표시, 방별 실패, 승인·수정·거절, 거부 이유, 가림 표시, 만료와 이미 처리됨, 알 수 없는 결과를 검사한다.
- [ ] T004 [P] US2.1, US2.2, US2.3, US2.4 — apps/web/src/pages/ReviewApprovals.test.tsx — 종류별 표시와 제외, 허용·거절, 요약 변경 뒤 새 ID로 결정하지 않음, 이미 처리됨을 검사한다.
- [ ] T005 [P] US5.1, US5.2 — apps/web/src/pages/ReviewPage.test.tsx — 빈 상태와 실패 구별, 읽기 전용의 허용·차단을 검사한다.

### 구현

- [ ] T006 확인할 것 구역과 `/settings/agents/review` 화면을 만든다.

## Phase 3 — User Story 3 지난 기록 (P2)

### 자동 테스트

- [ ] T007 [P] US3.1, US3.2, US3.3, US3.4, US3.5 — apps/web/src/pages/ReviewHistory.test.tsx — 종류별 문구, 지워진 메시지, 알 수 없는 코드 비노출, 하나와 전체 삭제, 취소, 보류 글 거절 안내, 연결 기록을 검사한다.

### 구현

- [ ] T008 지난 기록 구역을 만든다.

## Phase 4 — User Story 4 진입점 (P1)

### 자동 테스트

- [ ] T009 [P] US4.1 — apps/web/src/features/memory/MemoryHome.test.tsx, apps/web/src/pages/ReviewPage.test.tsx — 개수 유무와 이동, 3개 탭과 선택 상태를 검사한다.
- [ ] T010 [P] US4.2, US4.3 — apps/web/src/features/review/RoomReview.test.tsx — 본인 안내, 숨김, 조회 실패, 다른 구성원 안내에 이동 버튼이 없음을 검사한다.
- [ ] T011 [P] US4.4 — apps/web/src/features/connect/ReplyConfirm.test.tsx — 보류 결과의 이동 링크를 검사한다.

### 구현

- [ ] T012 '내 AI' 첫 화면, 대화방, 답장 확인 화면에 진입점을 붙인다.

## Phase 5 — 마무리

- [ ] T013 합성 데이터와 실제 서버로 390px과 1280px 화면을 확인하고 캡처를 PR에 첨부한다. 린트, 타입 검사, 웹 테스트를 통과한다.

## 의존성과 실행 순서

T001, T002 뒤에 각 여정의 테스트와 구현을 진행한다. T012는 T006 뒤에 한다. T013은 마지막이다.
