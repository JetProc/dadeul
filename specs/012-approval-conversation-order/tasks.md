# 작업 — 외부 행동 주인 승인과 대화 질서

**Input**: `/specs/012-approval-conversation-order/`의 spec.md와 plan.md

**상태** — D-22와 D-27 수치 외 결정 완료(2026-12-16). 해당 수치에 의존하는 작업은 결정 전 구현하지 않는다.

## Phase 1 — 준비

- [x] T001 D-21~D-31(D-22, D-27 수치 제외)과 plan.md의 `consumed` 상태 추가 여부를 spec.md `## Clarifications`에 기록한다.

## Phase 2 — 공통 선행 작업

- [ ] T002 packages/privacy-guard/src/approval.ts, conversation-order.ts 골격과 index.ts export(테스트 먼저)
- [ ] T003 apps/server/prisma/schema.prisma — `ExternalActionApproval`, 방 삭제 cascade, 주인 FK

## Phase 3 — User Story 1 외부 행동 승인 (P1)

### 자동 테스트

- [ ] T004 [P] [US1] US1.1 — apps/server/test/approvals.e2e-spec.ts — approval.ask가 주인·방·종류 하나의 pending 생성, 다른 구성원 조회 0건
- [ ] T005 [P] [US1] US1.2 — packages/privacy-guard/src/approval.test.ts — owner_button 승인 시 approved
- [ ] T006 [P] [US1] US1.3 — packages/privacy-guard/src/approval.test.ts 및 approvals.e2e-spec.ts — agent·member·vote·standing_rule 행위자 전부 거부(표 기반), 상태 불변
- [ ] T007 [P] [US1] US1.4 — packages/privacy-guard/src/approval.test.ts — 거절 후 승인 불가
- [ ] T008 [P] [US1] US1.5 — packages/privacy-guard/src/approval.test.ts — 기한 경과 시 expired, 승인·소비 거부(D-22)
- [ ] T009 [P] [US1] US1.6 — packages/privacy-guard/src/approval.test.ts — 두 번째 소비, 다른 종류·다른 방 행동 거부
- [ ] T010 [P] [US1] US1.7 — apps/server/test/approvals.e2e-spec.ts — 서버 통제 실행 경로가 비유효 승인에서 실행 0건(D-21: M1은 서버 통제 경로만)
- [ ] T011 [P] [US1] US1.8 — apps/server/test/approvals.e2e-spec.ts — summary가 방 메시지·이벤트에 0건(D-24)

### 구현

- [ ] T012 [US1] apps/server/src/approvals/ — 주인 전용 승인·거절 API, 조건부 상태 갱신, approval.ask 서비스(D-23)

## Phase 4 — User Story 2 봇 연속 발언 (P1)

- [ ] T013 [P] [US2] US2.1 — packages/privacy-guard/src/conversation-order.test.ts — 세 번째 봇 발언 allow, 네 번째 deny(D-25 a)
- [ ] T014 [P] [US2] US2.2 — packages/privacy-guard/src/conversation-order.test.ts — 연속 세 번 뒤 다음 봇 발언 deny(bot_streak)
- [ ] T015 [P] [US2] US2.3 — packages/privacy-guard/src/conversation-order.test.ts — 사람 메시지 후 초기화
- [ ] T016 [P] [US2] US2.4 — packages/privacy-guard/src/conversation-order.test.ts — system 메시지는 세지도 끊지도 않음(D-26 a)
- [ ] T017 [P] [US2] US2.5 — packages/privacy-guard/src/conversation-order.test.ts — 같은 입력 반복 시 동일 결과, 입력 불변

## Phase 5 — User Story 3 빈도 제한 (P1)

- [ ] T018 [P] [US3] US3.1 — packages/privacy-guard/src/conversation-order.test.ts — 멘션·예외 없는 발언 deny(unmentioned_silent). 예외 ①② 창 안 상한 도달 후 deny(rate_limit), retryAfter 포함(D-27 수치는 인자 주입)
- [ ] T019 [P] [US3] US3.2 — packages/privacy-guard/src/conversation-order.test.ts — 멘션 답은 빈도 면제(D-28 a), 봇 상호 멘션으로 연속 규칙 우회 불가. 예외 ③은 notify_owner이고 방 게시 0
- [ ] T020 [P] [US3] US3.5 — packages/privacy-guard/src/conversation-order.test.ts — 창 경과 후 allow
- [ ] T021 [P] [US3] US3.6 — apps/server/test/conversation-order.e2e-spec.ts — 방 간 독립

## Phase 6 — User Story 4 대표 답변 (P2)

- [ ] T022 [P] [US4] US4.1 — packages/privacy-guard/src/conversation-order.test.ts — 대표 정확히 1명, 입력 순서를 바꿔도 동일(D-29 a)
- [ ] T023 [P] [US4] US4.2 — packages/privacy-guard/src/conversation-order.test.ts — 비대표 답 deny(not_representative)
- [ ] T024 [P] [US4] US4.3 — packages/privacy-guard/src/conversation-order.test.ts — 같은 질문 판정이 연결 ID로만 결정(D-30 a)

## Phase 7 — User Story 5 서버 연결 (P1)

- [ ] T025 [P] [US5] US5.1 — apps/server/test/conversation-order.e2e-spec.ts — 거부 발언 저장·전송 0, 출력 검사 미호출
- [ ] T026 [US5] US5.2 — apps/server/test/conversation-order.e2e-spec.ts — 감사 기록에 거부와 규칙 이름. 감사 기록 명세 병합 전 미완료
- [ ] T027 [P] [US5] US5.3 — apps/server/test/conversation-order.e2e-spec.ts — human 글은 판정 없음
- [ ] T028 [US5] apps/server/src/chat/messages.service.ts — 대화 질서 게이트(011 게이트 앞, 같은 트랜잭션에서 직렬화)

## Phase N — 마무리

- [ ] T029 예외 상황(승인·만료 경합, 동시 봇 발언) 테스트 추가
- [ ] T030 privacy-guard 변경이므로 구현 PR에 보안 검토 체크리스트, `pnpm lint`, `pnpm typecheck`, `pnpm test`

## 의존성과 실행 순서

T001 → T002·T003 병렬 → US1(승인)과 US2~US4(순수 함수) 병렬 → US5(서버 연결, 011 게이트 위치와 함께) → 마무리.

## 구현 전략

US2·US3 순수 함수와 테스트가 먼저 독립 가치(검증 가능한 공개 규칙)를 준다. US1은 D-21 확정에 따라 서버 통제 경로(ICS 발급 등)만 대상으로 하며, 외부 에이전트 직접 실행은 M1에서 지원하지 않는다.
