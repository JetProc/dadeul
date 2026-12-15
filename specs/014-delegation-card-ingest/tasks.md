# 작업 — 위임 카드 수신과 공개 단계별 저장

**Input**: [명세](./spec.md), [계획](./plan.md), [조사](./research.md), [계약](./contracts/card-update.md), [검증 계획](./quickstart.md)

[013](../013-mcp-server-oauth/spec.md)의 구현 병합과 E1–E7 결정 뒤 진행한다. 각 테스트는 먼저 실패를 확인하고 구현 뒤 통과 근거를 남긴다. 실행하지 않았거나 건너뛴 테스트는 완료로 표시하지 않는다.

## Phase 0 — 결정 반영

- [ ] T000 [research.md](./research.md)의 E1–E7과 013 D7 결정을 `spec.md`의 Clarifications에 옮기고 계획과 계약의 값을 고친다. #8 담당과 E2 저장 소유를 합의한다.

## Phase 1 — 준비

- [ ] T001 `apps/server/prisma/schema.prisma`에 `RoomPrivacySetting`과 `DelegationCard`의 사용자 관계를 추가하고 마이그레이션과 `db:check`를 통과시킨다.
- [ ] T002 `apps/server/test/helpers.ts`에 감시 문자열을 담은 합성 카드, 시각 고정, 013 시험 연결 도우미를 추가한다.
- [ ] T003 `packages/room-protocol/src/tools.ts`에 `card.update` 응답 스키마를 추가하고 `protocol.test.ts`를 보강한다.
- [ ] T004 `packages/privacy-guard/src/coarsen.ts`에 `restoreCard`를 추가한다. 보안 점검표 대상이다.

## Phase 2 — User Story 1 카드 수신 (P1)

- [ ] T005 [P] [US1] US1.1 — `apps/server/test/cards.e2e-spec.ts` — 기본 단계 저장 결과의 공개·비공개 분리와 원본 부재를 검증한다(A1).
- [ ] T006 [P] [US1] US1.2 — `apps/server/test/cards.e2e-spec.ts` — 통째 대체를 검증한다(A2).
- [ ] T007 [US1] US1.3–1.4 — `apps/server/test/cards.e2e-spec.ts` — 비구성원, 범위 밖, 불일치, 기간 오류에서 저장 0건과 값 없는 오류를 검증한다(A3).
- [ ] T008 [US1] US1.5 — `apps/server/test/cards.e2e-spec.ts` — 응답이 항목 이름만 담는다.
- [ ] T009 [US1] `apps/server/src/cards/`에 `card.update` 처리와 013 도구 등록 연결을 구현하고 T005–T008을 실행한다.

## Phase 3 — User Story 2 만료 (P1)

- [ ] T010 [US2] US2.1–2.3 — `apps/server/test/cards.e2e-spec.ts` — 만료 직전·직후 읽기, 정리 작업, 퇴장·방 삭제 시 삭제를 검증한다(A4, SC-002). 이어서 정리 작업과 퇴장 처리 연결을 구현한다.

## Phase 4 — User Story 3 단계 변경 (P1)

- [ ] T011 [P] [US3] US3.1–3.3 — `packages/privacy-guard/src/coarsen.test.ts` — 모든 단계 조합에서 복원 후 자르기와 직접 자르기가 같다(A5).
- [ ] T012 [US3] US3.1–3.3 — `apps/server/test/cards.e2e-spec.ts` — 넓힘·좁힘 뒤 첫 읽기와 다른 방 불변을 검증한다(A6, SC-003). 이어서 설정 저장과 재계산을 구현한다.

## Phase 5 — User Story 4 비공개 부분 차단 (P1)

- [ ] T013 [US4] US4.1–4.3 — `apps/server/test/cards.e2e-spec.ts` — 공개 카드 읽기, 방 메시지·목록, `card.update` 응답·오류, 로그 캡처에서 감시 문자열 0건과 비구성원 404를 검증한다(A7, SC-001). `CardPrivateReader`가 컨트롤러·게이트웨이·MCP 모듈에 주입되지 않음을 모듈 테스트로 확인한다.
- [ ] T014 [US4] `GET /rooms/:roomId/cards`와 엄격한 응답 스키마를 구현하고 T013을 실행한다.

## Phase 6 — 마무리

- [ ] T015 013 D7 결정에 따라 `card.update` 입출력 감사 기록을 연결하고 원본 값이 기록되지 않음을 테스트한다.
- [ ] T016 [검증 계획](./quickstart.md) B단계를 실행하고 결과를 구현 PR에 기록한다.
- [ ] T017 루트에서 `pnpm lint`, `pnpm typecheck`, `pnpm test`와 DB 서버 테스트를 실행하고 구현 PR에 보안 검토 점검표를 작성한다.
- [ ] T018 013 D8 승인 뒤 #17에서 C단계를 실행하고 V1–V3을 `research.md`에 갱신한다.

## 의존성과 실행 순서

013 구현 → T000 → T001–T004 → US1 → US2 → US3 → US4 → T015–T017. T018은 별도 승인 뒤 진행한다.
