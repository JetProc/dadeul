# 작업 — 공개 설정 미리보기와 답한 근거

**Input**: `/specs/051-share-preview-basis/`의 spec.md, plan.md, contracts/api.md

## Phase 1 — 공통 규칙

- [x] T001 [P] packages/privacy-guard/src/reproject.test.ts — 수동 카드와 위임 카드의 좁힘, 넓힘 대기, 재적용 결과가 기존과 같은지 검사한다.
- [x] T002 packages/privacy-guard/src/reproject.ts로 재분할 규칙을 옮기고 apps/server/src/cards/cards.service.ts가 쓰게 한다.

## Phase 2 — User Story 1 고르는 즉시 상대가 볼 내용 확인

### 자동 테스트

- [x] T003 [P] [US1] US1.3, US1.4, US1.5 — packages/privacy-guard/src/disclosure-preview.test.ts — 일곱 항목의 모든 단계에서 공개 값과 비공개 차단, 예시 구분, 넓힘 대기를 검사한다.
- [x] T004 [P] [US1] US1.3, US1.5, US1.6 — apps/server/test/privacy-preview.e2e-spec.ts — 미리보기와 실제 저장 결과가 같은지, 본인 값만 받는지, 비구성원과 미인증 요청이 거부되는지 검사한다.
- [x] T005 [P] [US1] US1.1, US1.2, US1.4, US1.7 — apps/web/src/pages/RoomPrivacyPreview.test.tsx — 첫 화면, 저장 요청 없는 즉시 변경, 저장 전 표시와 해제, 예시 표시, 조회 실패를 검사한다.

### 구현

- [x] T006 [US1] packages/privacy-guard/src/disclosure-preview.ts와 서버 미리보기 경로를 만든다.
- [x] T007 [US1] apps/web/src/features/disclosure/에 항목 정의와 미리보기를 두고 RoomPrivacySettingsPage에 연결한다.

## Phase 3 — User Story 2 내 AI가 답한 근거 확인

### 자동 테스트

- [x] T008 [P] [US2] US2.1, US2.2, US2.5 — packages/privacy-guard/src/answer-basis.test.ts — 규칙과 모델의 사용 항목, 전하지 않은 항목 이름, 값 부재를 검사한다.
- [x] T009 [P] [US2] US2.1–US2.6 — apps/server/test/answer-basis.e2e-spec.ts — 서버 규칙 답, 멘션 모델 답, @모두 모델 답의 기록, 연결 AI 답과 보류 뒤 주인이 승인하거나 고친 답의 부재, 다른 구성원의 이력·소켓·API 비노출, 로그의 숨긴 표식 부재, 삭제·퇴장·만료를 검사한다.
- [x] T010 [P] [US2] US2.1–US2.4 — apps/web/src/features/disclosure/AnswerBasis.test.tsx — 주인에게만 줄이 보이고 근거가 없거나 조회에 실패하면 숨기는지 검사한다.

### 구현

- [x] T011 [US2] packages/privacy-guard/src/answer-basis.ts를 만들고 041 직접 답변, ProxyRuntime, MessagesService, AuditService에 연결한다.
- [x] T012 [US2] 근거 조회 API와 채팅 화면의 근거 줄, 시트를 만든다.

## Phase 4 — User Story 3 근거에서 공개 단계 바꾸기

### 자동 테스트

- [x] T013 [P] [US3] US3.1, US3.2, US3.4 — apps/server/test/answer-basis.e2e-spec.ts — 한 항목만 바뀌고 다음 답부터 적용되며 이전 답과 근거가 그대로인지, 읽기 전용에서 넓힘이 거부되는지 검사한다.
- [x] T014 [P] [US3] US3.1, US3.3, US3.4, US3.5 — apps/web/src/features/disclosure/AnswerBasis.test.tsx — 바꾼 항목만 전송, 두 시점의 단계 구분, 읽기 전용 차단, 저장 실패를 검사한다.

### 구현

- [x] T015 [US3] 공개 설정 API가 일부 항목만 받게 하고 시트의 저장을 연결한다.

## Phase 5 — 마무리

- [x] T016 390px과 1280px에서 합성 데이터로 주인과 다른 구성원의 실제 화면을 확인하고 docs/ui/screenshots/051-share-preview-basis/에 캡처한다.
- [x] T017 pnpm lint, pnpm typecheck, DB를 포함한 pnpm test를 실행하고 구현 PR에 결과를 적는다.

## Phase 6 — 최대 범위 안내와 조회 실패 보완

- [x] T018 [US1] US1.1, US1.2, US1.7 — apps/web/src/pages/RoomPrivacyPreview.test.tsx — 최대 범위를 알리는 제목과 안내, 다시 조회하기에 실패하면 이전 결과 대신 오류와 다시 시도가 보이는지 검사한다.
- [x] T019 [US1] apps/web/src/features/disclosure/DisclosurePreview.tsx의 제목과 안내, 조회 실패 처리를 고친다.
- [x] T020 390px과 1280px에서 합성 데이터로 바뀐 미리보기를 확인하고 docs/ui/screenshots/051-share-preview-basis/에 캡처한다.

## Phase 7 — 연결 AI가 읽어 간 정보 (2026-12-25)

주인이 041의 "주인 확인 필요" 4번에서 추천안을 고른 뒤 041 PR 2에서 진행한다.

- [ ] T021 [P] [US2] US2.7 — packages/privacy-guard/src/answer-basis.test.ts — `agent` 근거의 항목, 단계, 기억 개수, 읽은 시각과 잘못된 저장 값의 거부를 검사한다.
- [ ] T022 [P] [US2] US2.3, US2.7 — apps/server/test/answer-basis.e2e-spec.ts — 마지막 읽기의 연결, 읽은 적 없음, 24시간 경계, 다시 연결한 뒤, AI가 주장한 근거, 다른 구성원의 조회, 값 0건을 검사한다.
- [ ] T023 [P] [US2] US2.7 — apps/web/src/features/disclosure/AnswerBasis.test.tsx — 제목과 안내, 읽은 시각, 기억만 있는 경우를 검사한다.
- [ ] T024 [US2] answer-basis.ts, MessagesService, AuditService, AnswerBasisLine.tsx를 구현한다. T021–T023 통과.
- [ ] T025 390px과 1280px에서 합성 데이터로 확인하고 구현 PR에 캡처한다.

## 의존성과 실행 순서

T001–T002를 마친 뒤 US1과 US2를 진행한다. US3은 US2의 시트를 쓴다. 각 단계에서 테스트를 먼저 작성해 실패를 확인한다.
