# 작업 — 받은편지함과 질문 시작 시각

**Input**: `/specs/063-ai-inbox/`의 spec.md와 헌법 점검을 통과한 plan.md

합성 계정, 격리 PostgreSQL, 시험 시계, 모델 대역을 쓴다. 시험을 먼저 작성해 실패를 확인한다. 증거가 없는 작업은 체크하지 않는다.

## Phase 1 — 질문 시작 시각 (서버 PR, User Story 2와 3)

### 자동 테스트

- [ ] T001 [P] [US2] US2.1, US2.5 — `packages/privacy-guard/src/scope.test.ts` — 시작 시각의 직전·같은 시각·직후와 null, 개인 지목·`@모두`·일반 대화·AI 발언·시스템 안내를 조합해 닫힌 질문만 빠지는지 검증한다. `filterForScope`의 기존 결과는 그대로다.
- [ ] T002 [US2] US2.1, US2.2 — `apps/server/test/question-start.e2e-spec.ts` — 같은 연결로 껐다 켠 뒤 MCP와 REST에서 이전 질문은 읽히지 않고 답은 `not_found`와 404이며 게시·보류·안내·유료 검사가 0건인지, 꺼 둔 동안 온 질문도 같은지, 새 질문은 한 번 게시되는지 비교한다. 이전 질문이 쪽 경계에 있어도 다음 쪽을 읽을 수 있다.
- [ ] T003 [US2] US2.2 — `apps/server/test/question-start.e2e-spec.ts` — 입력 검사와 출력 검사 중에 각각 껐다 켜면 게시와 보류가 0건인지, 껐다 켜기 전후에 준비한 062 답장이 모두 거부되는지, 이전 메시지를 근거로 한 `request.create`가 요청을 만들지 않는지 검증한다. 주인이 직접 승인한 개인 지목 보류 답은 기존대로 게시되고 `@모두` 보류 답은 거부된다.
- [ ] T004 [US2] US2.3 — `apps/server/test/agent-events.e2e-spec.ts` — 끄기 전 커서로 다시 요청하면 이전 질문은 없고 새 질문은 온다. 대기 중 껐다 켜면 기존 거부로 끝난다. `apps/server/test/join-readonly.e2e-spec.ts` — 임시 읽기 요약에도 이전 질문이 없다.
- [ ] T005 [US2] US2.4 — `apps/server/test/mention-target-state.e2e-spec.ts` — 껐다 켠 상대, 허용하지 않은 상대, 만료된 상대에게 다시 요청했을 때 질문자가 받는 응답·이벤트·안내가 같고 즉시 답이 0건인지 비교한다. 정해진 형식의 질문과 055 카드도 포함한다.
- [ ] T006 [US2] US2.5 — `apps/server/test/question-start.e2e-spec.ts` — 처음 켠 방은 이전 대화를 읽고 답할 수 있다. 켜기 반복, 정상 갱신, 연결 만료 뒤 복구로 시각이 바뀌지 않는다. 꺼 둔 동안 비서를 바꾸고 설정이나 방 한정 링크로 켜면 새 시각이 정해진다. 나가면 지워진다. `apps/server/test/output-gate.e2e-spec.ts` — 다른 방 내용 검사는 이전 질문의 복사를 계속 찾는다.
- [ ] T007 [US3] US3.3 — `apps/server/test/mention-all.e2e-spec.ts` — 열람 범위를 줄인 직후 넓혀도, 두 변경이 겹쳐도 이전 `@모두` 대상은 닫힌 채다. 방 정책 변경도 같다. 껐다 켠 뒤의 기존 061 거부를 유지한다.
- [ ] T008 [US2] US2.1, US2.2 — `apps/server/test/mcp.e2e-spec.ts` — 도구 이름, 설명, 스키마 스냅숏에 차이가 없다. `apps/server/test/review-login.e2e-spec.ts`의 심사 흐름도 그대로 통과한다(FR-013).

### 구현

- [ ] T009 [US2] `apps/server/prisma/schema.prisma`와 마이그레이션에 열 두 개를 더하고 `packages/privacy-guard/src/scope.ts`에 판정 함수를 더한다(T001).
- [ ] T010 [US2] `rooms.service.ts`와 `link.service.ts`에서 시각을 정하고 plan.md 표의 읽기·답장 경로에 판정을 넣는다(T002~T006).
- [ ] T011 [US3] `privacy-settings.service.ts`와 `mention-all-scope.ts`에서 범위 축소와 맡기기 닫기를 한 트랜잭션으로 묶는다(T007).

## Phase 2 — 받은편지함 API (서버 PR, User Story 1과 3)

### 자동 테스트

- [ ] T012 [US1] US1.1, US1.3, US1.4 — `apps/server/test/ai-inbox.e2e-spec.ts` — 세 방의 질문이 끝나는 순서로 오고 다섯 상태가 FR-007의 순서대로 정해지는지, 10초·5분 경계, 맡기기 반복, 보류·거절·게시 뒤 상태를 검증한다. 맡기기 기록만으로 게시·모델 호출·이벤트가 생기지 않는다.
- [ ] T013 [US3] US3.1, US3.2 — `apps/server/test/ai-inbox.e2e-spec.ts` — 방 접근 끄기, 나가기, 비서 교체, 연결 해제·만료, 원문 삭제 뒤 해당 원문과 방 이름이 응답에 없는지, 게시된 항목도 빠지는지, 다른 방은 남는지 검증한다. 다시 켜거나 교체해도 이전 항목은 돌아오지 않는다.
- [ ] T014 [US3] US3.4 — `apps/server/test/ai-inbox.e2e-spec.ts` — 미인증, 다른 구성원, 비구성원, 없는 질문, 끝난 질문의 맡기기 기록을 거부하고 권한 없는 경우끼리 응답이 같은지 검증한다. 조회·맡기기·보류 여부를 바꿔도 질문자와 다른 구성원의 응답과 이벤트 기록이 같다(FR-011). 로그에 원문, 방 이름, 상태가 없다.

### 구현

- [ ] T015 [US1] `packages/room-protocol/src`에 응답 스키마를, `mention-all.service.ts`와 `apps/server/src/chat`의 컨트롤러에 두 API를, `ai-access` 응답에 `questions_from`을 더한다(T012~T014).

## Phase 3 — 화면 (웹 PR)

### 자동 테스트

- [ ] T016 [US1] US1.1, US1.2, US1.4, US1.5 — `apps/web/src/pages/ReviewQuestions.test.tsx` — 목록·상태별 문구와 조작, 복사 내용과 앱 주소, 빈 상태·실패·연결 끊김의 구별, 구역별 독립 실패를 검증한다. 이벤트·복귀·종료 시각·10초 조회로 갱신되고 화면을 닫으면 조회가 멈춘다. '읽음' 표현이 없다.
- [ ] T017 [US1] US1.3 — `apps/web/src/pages/MentionHandoff.test.tsx` — 방과 받은편지함이 같은 요청을 복사하고 `@모두`만 기록을 보내는지, 기록이 느리거나 실패해도 앱이 바로 열리는지, 다시 열면 서버 상태를 보이는지 검증한다.
- [ ] T018 [US3] US3.1, US3.2 — `apps/web/src/pages/ReviewQuestions.test.tsx` — 빠진 항목은 원문과 방 이름 없이 '종료됨'으로 바뀌고 다시 열면 없다. 계정 전환 뒤 이전 내용이 화면과 캐시에 없다.
- [ ] T019 [US2] US2.6 — `apps/web/src/pages/RoomAiAccess.test.tsx` — 설정 안내가 보이고, 껐다 켠 방에서 이전 개인 지목의 맡기기만 사라지며 새 질문에는 보인다.
- [ ] T020 [US4] US4.3, US4.4 — `apps/web/src/pages/Accessibility.test.tsx` — 버튼별 고유한 이름과 역할, 글자 대비 4.5:1, Tab 순서, 항목이 사라질 때 초점 이동, 상태 변화 한 번 알림을 검증한다. `apps/web/src/features/memory/MemoryHome.test.tsx` — 이동 문구와 겹치지 않는 개수, 일부 실패 때 개수를 숨기는지 검증한다.
- [ ] T021 [US4] US4.1, US4.2 — `apps/web/src/pages/review-questions-layout.test.ts` — 적용된 스타일에서 조작 대상 44px 이상, 긴 글의 줄바꿈, 고정 폭·고정 높이로 자르는 규칙이 없는지, 하단 탭만큼 아래 여백이 있는지 검증한다. 저장소에 브라우저 시험 도구가 없어 실제 배치는 T025에서 측정한다.

### 구현

- [ ] T022 [US1] `ReviewPage.tsx`, `features/review/`, `MemoryHome.tsx`, `MentionHandoff.tsx`에 받은편지함을 구현한다(T016~T018, T020, T021).
- [ ] T023 [US2] `ChatRoomPage.tsx`와 `RoomPrivacySettingsPage.tsx`에 버튼 숨김과 안내를 구현한다(T019).

## Phase 4 — 마무리

- [ ] T024 021·036·046·052·061·062에서 달라진 문장에 이 명세의 링크를 더하고 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 통과시킨다.
- [ ] T025 [US4] US4.1~US4.4 수동 확인 — 합성 계정으로 실제 브라우저의 390px, 1280px의 200% 확대, 글자 크기 200%에서 가로 넘침·겹침·잘림과 조작 대상 크기를 측정한다. 키보드와 화면 읽기로 맡기기부터 게시 확인까지 진행한다. 사용한 브라우저와 화면 읽기 도구, 결과, 캡처를 웹 PR에 남긴다.

## 의존성과 실행 순서

T001~T008의 실패를 확인한 뒤 T009, T010, T011 순으로 구현한다. T009의 열이 있어야 T015를 시작할 수 있다. 서버 PR은 T001~T015를 담는다. 서버 배포 뒤 웹 PR에서 T016~T023을 진행한다. T024는 각 PR에서 해당 부분을 확인하고 웹 PR에서 체크한다.
