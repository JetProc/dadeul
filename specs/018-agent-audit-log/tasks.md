# 작업 — 주인의 에이전트 감사 기록

**Input**: `/specs/018-agent-audit-log/`의 spec.md와 plan.md

**상태** — A-01~A-08 확정(2026-12-16).

> **2026-12-24 대조** 코드와 테스트 파일을 읽어 근거를 찾은 작업만 체크했습니다. 테스트를 이번에 다시 실행하지는 않았습니다.

## Phase 1 — 준비

- [x] T001 A-01~A-08 결정을 spec.md `## Clarifications`에 기록한다.

## Phase 2 — 공통 선행 작업

- [x] T002 apps/server/prisma/schema.prisma — `AgentAuditEntry`, 방 삭제 cascade
- [x] T003 apps/server/src/audit/audit.service.ts — 기록 서비스, 실패 시 닫힘(A-08)
- [x] T004 apps/server/src/audit/audit-redaction.ts — 다른 방 구간 제거

## Phase 3 — User Story 1 본 것 (P1)

- [x] T005 [P] [US1] US1.1 — apps/server/test/audit.e2e-spec.ts — room.read 전달분만 기록, 걸러진 메시지 0건(010 의존) **(근거: `apps/server/test/room-read-scope.e2e-spec.ts`, `mcp.e2e-spec.ts` US1.4)**
- [ ] T006 [P] [US1] US1.2 — apps/server/test/audit.e2e-spec.ts — 대리인 입력 기록에 비공개 부분 0건(#5 의존) **(일부: `proxy.e2e-spec.ts`가 `proxy_input` 참조를 확인. 감사 항목의 비공개 부분 0건 단언 없음)**
- [x] T007 [P] [US1] US1.3 — apps/server/test/audit.e2e-spec.ts — 거부된 읽기에 "본 것" 항목 0건(A-05) **(근거: `apps/server/test/audit.e2e-spec.ts` A-05)**

## Phase 4 — User Story 2 말한 것과 막은 것 (P1)

- [x] T008 [P] [US2] US2.1 — apps/server/test/audit.e2e-spec.ts — allow 게시 항목과 답변자 **(근거: `apps/server/test/mcp.e2e-spec.ts` 021 US1.1, US1.3. 메시지의 답변자만 단언하고 감사 항목의 answerer는 단언하지 않음)**
- [x] T009 [P] [US2] US2.2 — apps/server/test/audit.e2e-spec.ts — redact 결과·레이블, 가리기 전 원문 미표시(A-02) **(근거: `apps/server/test/audit.e2e-spec.ts` A-02)**
- [x] T010 [P] [US2] US2.3 — apps/server/src/audit/audit-redaction.spec.ts 및 audit.e2e-spec.ts — 보류 항목에 다른 방 복사 원문 0건 **(근거: `apps/server/src/audit/audit-redaction.spec.ts`, `apps/server/test/audit.e2e-spec.ts` A-02)**
- [x] T011 [P] [US2] US2.4 — apps/server/test/audit.e2e-spec.ts — 대화 질서 거부와 규칙 이름(012 의존) **(근거: `apps/server/test/mcp.e2e-spec.ts`의 `consecutive_bot` 거부 기록, `silence.e2e-spec.ts`)**

## Phase 5 — User Story 3 주인만 본다 (P1)

- [x] T012 [P] [US3] US3.1 — apps/server/test/audit.e2e-spec.ts — 다른 구성원 조회 거부, 존재 여부 비노출(없는 ID와 같은 응답)
- [x] T013 [P] [US3] US3.2 — apps/server/test/audit.e2e-spec.ts — 에이전트 토큰 조회 처리(A-06), 숨긴 값 전달 0 **(근거: `apps/server/test/audit.e2e-spec.ts` A-06, `mcp.e2e-spec.ts` "does not let an agent token read the audit log")**
- [x] T014 [P] [US3] US3.3 — apps/server/test/audit.e2e-spec.ts — 운영 로그 캡처에 본문·카드 값·일치 값 0

## Phase 6 — User Story 4 삭제 (P1)

- [x] T015 [P] [US4] US4.1 — apps/server/test/audit.e2e-spec.ts — 단건 삭제 후 내용 0, 방 메시지 유지
- [x] T016 [P] [US4] US4.2 — apps/server/test/audit.e2e-spec.ts — 방 일괄 삭제 범위가 그 방·그 주인뿐
- [x] T017 [P] [US4] US4.3 — apps/server/test/audit.e2e-spec.ts — 대기 보류 삭제 처리(A-07), 삭제 후 게시 0 **(근거: `apps/server/test/output-gate.e2e-spec.ts` "rejects pending holds on audit deletion")**
- [x] T018 [US4] apps/server/src/audit/audit.controller.ts — 주인 전용 조회·삭제 API

## Phase 7 — User Story 5 보관 (P2)

- [x] T019 [P] [US5] US5.1 — apps/server/test/audit.e2e-spec.ts — 방 삭제 후 항목 0
- [x] T020 [P] [US5] US5.2 — apps/server/test/audit.e2e-spec.ts — 퇴장 즉시 그 방 감사 항목 0건(A-03 a)
- [x] T021 [P] [US5] US5.3 — apps/server/test/audit.e2e-spec.ts — 30일 경과 항목 삭제(A-04, 시계 주입)

## Phase N — 마무리

- [ ] T022 010 T014, 011 T022·T023, 012 T026, 005 T008·T011을 이 명세 작업과 연결한다. **(다른 명세 작업과의 연결은 확인 대상이 아님)**
- [x] T024 `AgentAuditKind`에 `card_update`를 추가하고 014 T015에서 `card.update` 성공(카드 버전 참조)과 거부(`denied`)를 기록한다. **(근거: `apps/server/prisma/schema.prisma`의 `card_update`, `apps/server/test/cards.e2e-spec.ts`)**
- [ ] T025 [US2] US2.5 — apps/server/test/audit.e2e-spec.ts에서 직접 거절 시 게시 0건, `owner_rejected` 1건, 거절 항목의 원문·탐지 결과 0건을 검증한다. 1시간 자동 만료와 015 P-06 자동 폐기는 주인 거절 0건인지 확인한다. **(일부: `apps/server/test/audit.e2e-spec.ts` "T025 records only direct owner rejection"이 직접 거절과 만료를 확인. 015 P-06 자동 폐기 경우는 없음)**
- [x] T026 [US2] FR-002a — T025 이후 `AgentAuditKind`에 `owner_rejected`를 추가하고 011에서 주인 거절로 대기 상태가 종료될 때만 기록한다. 만료 후 거절 요청이나 중복 요청으로 기록이 추가되지 않는지 검증한다. **(근거: `apps/server/test/audit.e2e-spec.ts` T025, `AgentAuditKind.owner_rejected`)**
- [ ] T023 보안 검토 체크리스트, `pnpm lint`, `pnpm typecheck`, `pnpm test`. **(구현 PR의 보안 검토와 로컬 검사 기록을 확인하지 않음)**

## 의존성과 실행 순서

T001 → T002 → T003·T004 → US3·US4(감사 자체) 먼저, US1·US2는 010·011·012·#5 호출 지점이 생긴 뒤 → US5.

## 구현 전략

US3·US4만으로 "주인만 보고 지운다"를 독립 검증할 수 있다. 호출 지점이 늘 때마다 SC-001 회귀 테스트에 경로를 추가한다.
