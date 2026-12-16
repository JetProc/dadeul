# 작업 — 대리인·에이전트 발언의 서버 출력 검사와 주인 보류

**Input**: `/specs/011-output-filter-server/`의 spec.md와 plan.md

**상태** — D-11~D-16 확정. D-15 수치, D-17, D-18은 미결정이다.

## Phase 1 — 준비

- [x] T001 D-11~D-16 결정을 spec.md `## Clarifications`에 기록한다(2026-12-16). D-15 수치, D-17, D-18은 미결정.

## Phase 2 — 공통 선행 작업

- [ ] T002 apps/server/prisma/schema.prisma — `HeldMessage`, `Message.protectionLabels` 추가, 방 삭제 cascade
- [ ] T003 apps/server/src/privacy/output-context.ts — 맥락 조립기(D-15 (b)+(c), N·T 수치 결정 필요. D-16 a)
- [ ] T004 apps/server/src/privacy/output-gate.ts — `checkOutput` 호출, 예외 시 닫힘

## Phase 3 — User Story 1 허용과 가림 (P1)

- [ ] T005 [P] [US1] US1.1 — apps/server/test/output-gate.e2e-spec.ts — 문제없는 agent 발언이 원문 그대로, 레이블 없음
- [ ] T006 [P] [US1] US1.2 — apps/server/test/output-gate.e2e-spec.ts — 전화번호·주소·계좌번호 원문이 저장 행과 두 구성원 이벤트에서 0건, 레이블 전달
- [ ] T007 [P] [US1] US1.3 — apps/server/test/output-gate.e2e-spec.ts — human 글은 검사 없이 003과 동일(전화번호 포함 글도 그대로)
- [ ] T008 [P] [US1] US1.4 — apps/server/test/output-gate.e2e-spec.ts — proxy·agent 행을 `MessagesService.post` 밖에서 만드는 경로 0개(정적 검사 또는 서비스 스파이)
- [ ] T009 [US1] apps/server/src/chat/messages.service.ts — 게이트 연결(T004 의존)

## Phase 4 — User Story 2 보류와 주인 검토 (P1)

- [ ] T010 [P] [US2] US2.1 — apps/server/test/output-gate.e2e-spec.ts — 비공개 예산 금액 발언: 방 행 0, 이벤트 0, 주인 보류 1
- [ ] T011 [P] [US2] US2.2 — apps/server/test/output-gate.e2e-spec.ts — 다른 방 복사 발언 보류
- [ ] T012 [P] [US2] US2.3 — apps/server/test/output-gate.e2e-spec.ts — 다른 구성원의 조회·승인·거절 거부, 응답에 원문 없음
- [ ] T013 [P] [US2] US2.4 — apps/server/test/output-gate.e2e-spec.ts — 거절 후 게시 0, 보류 원문 즉시 삭제(D-13)
- [ ] T014 [P] [US2] US2.5 — apps/server/test/output-gate.e2e-spec.ts — 숨긴 값 보류의 그대로 승인 거부, 수정·범위 변경 후 재검사 통과분만 게시(D-11)
- [ ] T015 [P] [US2] US2.6 — apps/server/test/output-gate.e2e-spec.ts — 수정본 재검사: 깨끗하면 게시, 다시 걸리면 보류 유지
- [ ] T016 [P] [US2] US2.7 — apps/server/test/output-gate.e2e-spec.ts — 만료 즉시 원문 삭제, 만료 후 승인 거부(D-14 1시간, 시계 주입)
- [ ] T017 [US2] apps/server/src/privacy/held-messages.controller.ts — 주인 전용 승인·거절·수정, 조건부 상태 전이

## Phase 5 — User Story 3 검사 맥락 (P1)

- [ ] T018 [P] [US3] US3.1 — apps/server/src/privacy/output-context.spec.ts — 해당 방·주인 카드만 포함
- [ ] T019 [P] [US3] US3.2 — apps/server/test/output-gate.e2e-spec.ts — 만료 카드 값 게시 0(D-16)
- [ ] T020 [P] [US3] US3.3 — apps/server/src/privacy/output-context.spec.ts — 다른 방 문구 범위(D-15), 현재 방 제외
- [ ] T021 [P] [US3] US3.4 — apps/server/src/privacy/output-context.spec.ts — 방 공개 문구가 allow로 들어가 disclosure가 아님

## Phase 6 — User Story 4 감사 기록 (P2)

- [ ] T022 [US4] US4.1 — apps/server/test/output-gate.e2e-spec.ts — 주인 감사 기록에만 판정 표시. 감사 기록 명세 병합 전 미완료
- [ ] T023 [US4] US4.2 — apps/server/test/output-gate.e2e-spec.ts — 삭제 후 원문·탐지 결과 0. 감사 기록 명세 병합 전 미완료

## Phase N — 마무리

- [ ] T024 예외 상황(검사 예외 시 닫힘, 빈 결과, 이중 승인) 테스트를 output-gate.e2e-spec.ts에 추가한다.
- [ ] T025 보안 검토 체크리스트, `pnpm lint`, `pnpm typecheck`, `pnpm test`.
- [ ] T026 005 tasks.md T007, T008, T011을 이 명세 작업과 연결한다.

## 의존성과 실행 순서

T001 → T002 → T003 → T004 → US1 → US2·US3 병렬 → US4(감사 기록 명세 의존). 012의 대화 질서 게이트와 `MessagesService.post` 안 순서를 맞춘다.

## 구현 전략

US1만으로 redact 보호가 동작한다. needs_approval은 US2 완료 전까지 "보류 후 승인 불가(거절만)"로 두면 헌법 II를 위반하지 않는 안전한 중간 상태가 된다.
