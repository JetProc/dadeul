# 작업 — 비공개 정보 이번만 보내기

**Input**: `/specs/055-one-time-share/`의 spec.md, plan.md, contracts/api.md

## Phase 1 — 공통 규칙

- [x] T001 [P] US1.1, US1.2, US1.8, US2.8 — packages/privacy-guard/src/one-time-share.test.ts — 공개 부분만의 판정, 질문별 문장과 전하지 않는 항목 이름, 템플릿 문장과 고친 문장의 통과와 거부를 검사한다.
- [x] T002 packages/privacy-guard/src/one-time-share.ts를 만들고 041 질문 분류에 못 먹는 음식 질문을 더한다.
- [x] T003 apps/server/prisma에 `one_time_shares` 테이블과 `messages.owner_confirmed` 열을 더하고 packages/room-protocol의 메시지에 `owner_confirmed`를 더한다.

## Phase 2 — User Story 1 비공개 정보가 필요할 때만 확인하기

### 자동 테스트

- [x] T004 [P] [US1] US1.1–US1.8 — apps/server/test/one-time-share.e2e-spec.ts — 공개 답변, 확인 카드, 비공개와 미기재와 카드 없음의 방 결과와 진행 이벤트 동일, 질문당 카드 한 번, 외부 호출 0건, 다른 구성원 비노출, @모두 제외를 검사한다.
- [x] T005 [P] [US1] US1.2, US1.5 — apps/web/src/features/one-time-share/OneTimeShareCard.test.tsx — 주인에게만 카드가 보이고 문장, 전하지 않는 항목, 사람 수가 나오는지 검사한다.

### 구현

- [x] T006 [US1] 041 직접 답변을 공개 부분만으로 판정하게 바꾸고 고정 문구 전송 뒤 카드를 만드는 서비스를 ProxyRuntime에 연결한다.

## Phase 3 — User Story 2 확인한 문장만 한 번 보내기

### 자동 테스트

- [x] T007 [P] [US2] US2.1–US2.8 — apps/server/test/one-time-share.e2e-spec.ts — 문장 일치, 다시 확인, 동시 보내기, 구성원과 카드 변경, 거부하는 문장, 설정 유지를 검사한다.
- [x] T016 [P] [US2] US2.9 — apps/server/test/one-time-share-ai-input.e2e-spec.ts — 확인하고 보낸 문장이 MCP 방 읽기(처음, `since`, `before`, `after`), 에이전트 이벤트, 읽기 연결 요약, 즉시 답과 @모두 답의 모델 입력, 외부 검사 요청에 0건이고 쪽 이동이 이어지며, 연결한 AI의 답글이 없는 메시지와 같게 거부되고, 사람의 이력에는 남는지 검사한다.
- [x] T008 [P] [US2] US2.1, US2.3, US2.4, US2.6, US2.8 — apps/web/src/features/one-time-share/OneTimeShareCard.test.tsx — 고친 뒤 다시 확인, 고치는 중 보내기 없음, 거부 안내, 확인 표시를 검사한다.

### 구현

- [x] T009 [US2] 목록, 고치기, 보내기 API와 채팅 화면의 카드, 확인 표시를 만든다.
- [x] T017 [US2] 확인하고 보낸 메시지를 방 읽기, 에이전트 이벤트, 읽기 연결 요약의 조회와 답글 대상에서 뺀다(FR-012).

## Phase 4 — User Story 3 안 보내거나 시간이 지난 경우

### 자동 테스트

- [x] T010 [P] [US3] US3.1–US3.4 — apps/server/test/one-time-share.e2e-spec.ts — 안 보내기, 만료, 퇴장, 감사 기록 삭제, 읽기 전용에서 방의 변화 0건과 문장 삭제를 검사한다.
- [x] T011 [P] [US3] US3.1, US3.2, US3.4 — apps/web/src/features/one-time-share/OneTimeShareCard.test.tsx — 안 보내기, 기한이 지난 카드, 읽기 전용 차단을 검사한다.

### 구현

- [x] T012 [US3] 안 보내기 API와 만료 정리, 퇴장과 감사 기록 삭제의 연쇄 삭제를 연결한다.

## Phase 5 — 마무리

- [x] T013 바뀐 041 동작에 맞춰 apps/server/test/situation-card.e2e-spec.ts와 answer-basis.e2e-spec.ts를 고친다.
- [x] T014 390px과 1280px에서 합성 데이터로 주인과 다른 구성원의 실제 화면을 확인하고 docs/ui/screenshots/055-one-time-share/에 캡처한다.
- [x] T015 pnpm lint, pnpm typecheck, DB를 포함한 pnpm test, pnpm test:promptfoo를 실행하고 구현 PR에 결과를 적는다.
- [ ] T018 처리방침(apps/web/src/pages/DirectoryPolicyPage.tsx)에 확인 전 문장과 항목 이름의 저장(본인만 열람, 처리나 만료 즉시 삭제, 최대 1시간, 백업 최대 7일), 보낸 문장과 확인 표시가 방 메시지로 남는 점, 문장 없는 기록의 최대 30일 보관을 적는다. 별도 PR로 내고 주인이 문장을 승인하기 전에는 병합하지 않으며, 이 기능을 배포하기 전에 반영한다. 미완료 사유: 문장과 시험은 #321에 있고 주인 승인을 기다린다. #321을 병합한 뒤 체크한다.

## 의존성과 실행 순서

T001–T003을 마친 뒤 US1, US2, US3 순서로 진행한다. #297과 이 명세가 병합되기 전에는 구현 PR을 병합하지 않는다.
