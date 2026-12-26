# 작업 — 방별 공개 설정 저장과 room.read 열람 범위 적용

**Input**: `/specs/010-privacy-settings-server/`의 spec.md와 plan.md

**상태** — D-01~D-07 확정. 014 E3에 따라 공개 단계가 달라지면 같은 트랜잭션에서 CardLevelsChanged.apply를 호출한다. 구현체 등록과 카드 재가공은 014 담당이다.

## Phase 1 — 준비

- [x] T001 D-01~D-07 결정을 spec.md `## Clarifications`에 기록하고 미결정 표식을 제거한다.

## Phase 2 — 공통 선행 작업

- [x] T002 apps/server/prisma/schema.prisma에 `RoomPrivacySetting`과 `Room.fullRoomForbidden`(D-01에 따라 방장 필드)을 추가하고 마이그레이션을 만든다. 퇴장·방 삭제 cascade 포함.
- [x] T003 apps/server/src/privacy/privacy-settings.service.ts — 조회 시 `parseRoomPrivacySettings`, 변경 시 `changeScope`만 사용한다.

## Phase 3 — User Story 1 설정 저장과 기본값 (P1)

### 자동 테스트

- [x] T004 [P] [US1] US1.1 — apps/server/test/privacy-settings.e2e-spec.ts — 새 구성원 조회 결과가 헌법 II 기본값과 schedule_signals, 동의 null인지 확인
- [x] T005 [P] [US1] US1.2 — apps/server/test/privacy-settings.e2e-spec.ts — DB에 잘못된 값·동의 없는 full_room을 직접 넣고 조회 시 필드별 기본값으로 좁혀지는지 확인
- [x] T006 [P] [US1] US1.3 — apps/server/test/privacy-settings.e2e-spec.ts — 다른 구성원 설정 조회·변경이 거부되고 값이 그대로인지 확인
- [x] T007 [P] [US1] US1.4 — apps/server/test/privacy-settings.e2e-spec.ts — 퇴장과 방 삭제 후 설정 행 0건 확인

### 구현

- [x] T008 [US1] apps/server/src/privacy/privacy-settings.controller.ts — 본인 설정 조회·변경 API(T002, T003 의존)

## Phase 4 — User Story 2 room.read 범위 적용 (P1)

### 자동 테스트

- [x] T009 [P] [US2] US2.1 — apps/server/test/room-read-scope.e2e-spec.ts — 기본 범위에서 신호·멘션만 순서대로, 멘션 없는 chat 0건
- [x] T010 [P] [US2] US2.2 — apps/server/test/room-read-scope.e2e-spec.ts — mentions 범위에서 주인·에이전트 멘션만
- [x] T011 [P] [US2] US2.3 — apps/server/test/room-read-scope.e2e-spec.ts — 동의한 full_room이 금지 직후 첫 읽기에서 schedule_signals로 판정
- [x] T012 [P] [US2] US2.4 — apps/server/test/room-read-scope.e2e-spec.ts — 다른 방 ID 요청 거부, 다른 방 메시지 0건
- [x] T013 [P] [US2] US2.5 — apps/server/test/room-read-scope.e2e-spec.ts — 에이전트용 응답을 만드는 모든 공개 메서드가 `AgentRoomReader`를 거치는지(필터 우회 회귀)
- [x] T014 [US2] US2.6 — apps/server/test/room-read-scope.e2e-spec.ts — 감사 기록에 전달한 ID만 남는지. 018 AuditService 사용

### 구현

- [x] T015 [US2] apps/server/src/privacy/agent-room-reader.ts — 구성원 확인 → 설정·정책 → history → `filterForScope`(T003 의존, D-05 b)

## Phase 5 — User Story 3 전체 열람 동의와 알림 (P1)

### 자동 테스트

- [x] T016 [P] [US3] US3.1 — apps/server/test/privacy-settings.e2e-spec.ts — 두 구성원 소켓이 system 메시지를 각각 정확히 1건 수신
- [x] T017 [P] [US3] US3.2 — apps/server/test/privacy-settings.e2e-spec.ts — 동일 변경 반복·동시 중복 요청에서 추가 알림 0건
- [x] T018 [P] [US3] US3.3 — apps/server/test/privacy-settings.e2e-spec.ts — 동의 없는 요청이 consent_required, 저장·알림 변화 없음
- [x] T019 [P] [US3] US3.4 — apps/server/test/privacy-settings.e2e-spec.ts — 금지된 방에서 full_room_forbidden
- [x] T020 [P] [US3] US3.5 — apps/server/test/privacy-settings.e2e-spec.ts — 범위 축소 후 동의 null, 재활성화에 새 동의 필요

### 구현

- [x] T021 [US3] apps/server/src/privacy/privacy-settings.service.ts — 설정 갱신과 시스템 메시지를 한 트랜잭션에서 저장 후 브로드캐스트(D-02 a, D-03 a)

## Phase 6 — User Story 4 방장 금지 (P2)

- [x] T022 [P] [US4] US4.1 — apps/server/test/privacy-settings.e2e-spec.ts — 방장 금지 저장 후 모든 구성원 읽기에 즉시 반영
- [x] T023 [P] [US4] US4.2 — apps/server/test/privacy-settings.e2e-spec.ts — 비방장 변경 거부
- [x] T024 [P] [US4] US4.3 — apps/server/test/privacy-settings.e2e-spec.ts — 금지 해제 후 알림 없이 full_room이 유효해지는 경우 0건(D-04)
- [x] T025 [US4] apps/server/src/privacy/room-policy.controller.ts — 금지 변경 API(D-01 a, D-04 a. 방장 지정 승계, 방장 없는 방에서 구성원 누구나 금지, 해제는 금지를 켠 구성원만이며 그가 나가면 새 방장까지 유지)

## Phase 7 — User Story 5 웹 설정 화면 (P2)

- [x] T026 [P] [US5] US5.1 — apps/web/src/pages/RoomPrivacySettingsPage.test.tsx — 기본값 선택과 한국어 설명 표시
- [x] T027 [P] [US5] US5.2 — apps/web/src/pages/RoomPrivacySettingsPage.test.tsx — 동의 미확인 시 요청 0건, 확인 전 알림 안내 표시
- [x] T028 [P] [US5] US5.3 — apps/web/src/pages/RoomPrivacySettingsPage.test.tsx — 금지 시 full_room 비활성·사유 표시, 방장에게만 토글
- [x] T029 [P] [US5] US5.4 — apps/web/src/pages/RoomPrivacySettingsPage.test.tsx — 키보드만으로 전체 조작, 접근 가능한 이름
- [x] T030 [US5] apps/web/src/pages/RoomPrivacySettingsPage.tsx와 라우트(D-07 a)

## Phase N — 마무리

- [x] T031 구현 PR에 보안 검토 체크리스트를 작성하고 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 실행한다.
- [x] T032 004 tasks.md의 T008, T009, T011을 이 명세의 작업과 연결해 갱신한다.

## 의존성과 실행 순서

T001 → T002 → T003 → (US1, US2, US3 병렬) → US4 → US5 → 마무리. 테스트를 먼저 작성해 실패를 확인한다.

- [x] T033 [US5] FR-006 — `apps/web/src/pages/RoomPrivacySettingsPage.test.tsx`와 `RoomPrivacyRoundTrip.test.tsx`, `apps/web/src/features/disclosure/AnswerBasis.test.tsx`, `apps/server/test/privacy-settings.e2e-spec.ts`에서 다른 화면의 비공개 유지, 같은 항목과 열람 범위 충돌 거절과 재시도, 일곱 항목 비공개 저장과 기준값 없는 확대 거절, 직접 선택 기록과 두 설정 모드의 왕복을 확인한다.

## 구현 전략

US1·US2만으로 에이전트 읽기 경로가 안전해진다(기본값 + 필터). US3는 full_room을 켤 수 있게 하는 첫 시점이므로 US3 완료 전에는 서버가 full_room 요청을 거부해도 된다.
