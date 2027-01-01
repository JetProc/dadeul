# 작업 — 받은편지함과 질문 시작 시각

**Input**: `/specs/063-ai-inbox/`의 spec.md와 헌법 점검을 통과한 plan.md

합성 계정, 격리 PostgreSQL, 시험 시계, 모델 대역을 쓴다. 시험을 먼저 작성해 실패를 확인한다. 증거가 없는 작업은 체크하지 않는다.

## Phase 1 — 질문 시작 시각 (서버 PR 1, User Story 2와 3)

### 자동 테스트

- [ ] T001 [P] [US2] US2.1, US2.5 — `packages/privacy-guard/src/scope.test.ts` — 시작 시각의 직전·같은 시각·직후와 null, 개인 지목·`@모두`·일반 대화·AI 발언·시스템 안내를 조합해 닫힌 질문만 빠지는지 검증한다. `filterForScope`의 기존 결과는 그대로다.
- [ ] T002 [US2] US2.1, US2.2 — `apps/server/test/question-start.e2e-spec.ts` — 같은 연결로 껐다 켠 뒤 MCP와 REST에서 이전 질문은 읽히지 않는지, 개인 지목 답은 `not_found`와 404이고 `@모두` 답은 기존 거부 응답인지, 둘 다 게시·보류·안내·유료 검사가 0건인지 비교한다. 입력 검사가 막을 문장으로 답해도 결과가 같다. 꺼 둔 동안 온 질문도 같고, 새 질문에 단 첫 답은 게시된다. 이전 질문이 쪽 경계에 있어도 다음 쪽을 읽을 수 있다.
- [ ] T003 [US2] US2.2, US2.7, US2.8 — `apps/server/test/question-start.e2e-spec.ts` — 입력 검사와 출력 검사 중에 각각 껐다 켜면 게시와 보류가 0건인지, 첫 답과 이미 답한 질문에 다시 다는 답, 개인 지목과 `@모두`로 나눠 검증한다. 껐다 켜기 전후에 준비한 062 답장은 모두 거부된다. 주인이 직접 승인한 개인 지목 보류 답은 기존대로 게시되고 `@모두` 보류 답은 거부된다. `apps/server/test/request-create.e2e-spec.ts` — 주인과 다른 사람의 이전 지목, 이전 `@모두`를 근거로 `asked_by_user`를 참과 거짓으로 각각 보내면 요청·승인 요청·유료 검사가 0건이다. 새 질문을 근거로 하면 기존 결과와 같다. `apps/server/test/one-time-share.e2e-spec.ts` — 껐다 켠 뒤 주인이 보내면 한 번 게시되고, 꺼져 있을 때는 기존 403이며, 이전 질문으로 새 확인 카드가 생기지 않는다.
- [ ] T004 [US2] US2.3 — `apps/server/test/agent-events.e2e-spec.ts` — 끄기 전 커서로 다시 요청하면 이전 질문은 없고 새 질문은 온다. 대기 중 껐다 켜면 기존 거부로 끝난다. `apps/server/test/join-readonly.e2e-spec.ts` — 임시 읽기 요약에도 이전 질문이 없다.
- [ ] T005 [US2] US2.4 — `apps/server/test/mention-target-state.e2e-spec.ts` — 껐다 켠 상대, 허용하지 않은 상대, 만료된 상대에게 다시 요청했을 때 질문자가 받는 응답·이벤트·안내가 같고 즉시 답이 0건인지 비교한다. 정해진 형식의 질문과 055 카드도 포함한다.
- [ ] T006 [US2] US2.5, US2.9, US2.10 — `apps/server/test/question-start.e2e-spec.ts` — 처음 켠 방은 이전 대화를 읽고 답할 수 있다. 켜기 반복, 정상 갱신, 연결 만료 뒤 복구로 시각이 바뀌지 않는다. 켜 둔 채 비서를 끊었다 잇거나 바꾸고, 또는 나갔다 재입장해 켜면 껐다 켠 이력이 있는 방과 없는 방 모두 개인 지목에는 게시되고 `@모두`는 거부된다. 껐다 켜서 막힌 질문은 두 경우 모두 계속 거부된다. 직접 끈 뒤 비서를 바꾸거나 재입장하고 설정이나 방 한정 링크로 켜면 새 시각이 정해진다. 방이나 계정을 삭제하면 행이 지워진다. 방 한정 링크 claim과 방 접근 변경을 동시에 반복해도 교착(40P01) 없이 끝난다. `apps/server/test/output-gate.e2e-spec.ts` — 다른 방 내용 검사는 이전 질문의 복사를 계속 찾는다.
- [ ] T007 [US3] US3.3 — `apps/server/test/mention-all.e2e-spec.ts` — 열람 범위를 줄인 직후 넓혀도, 두 변경이 겹쳐도 이전 `@모두` 대상은 닫힌 채다. 방 정책 변경도 같다. 껐다 켠 뒤의 기존 061 거부를 유지한다.
- [ ] T008 [US2] US2.1, US2.2 — `apps/server/test/mcp.e2e-spec.ts` — 도구 이름, 설명, 스키마 스냅숏에 차이가 없다. `apps/server/test/review-login.e2e-spec.ts`의 심사 흐름도 그대로 통과한다(FR-013).

### 구현

- [ ] T009 [US2] `apps/server/prisma/schema.prisma`와 마이그레이션에 `ai_question_starts`를 더하고 `packages/privacy-guard/src/scope.ts`에 판정 함수를 더한다(T001).
- [ ] T010 [US2] `rooms.service.ts`와 `link.service.ts`에서 방, 사용자 순서로 잠그고 시각을 정하며 plan.md 표의 읽기·답장 경로에 판정을 넣는다. `ai-access` 응답에 `questions_from`을 더한다(T002~T006).
- [ ] T011 [US3] `privacy-settings.service.ts`와 `mention-all-scope.ts`에서 범위 축소와 맡기기 닫기를 한 트랜잭션으로 묶는다(T007).

## Phase 2 — 받은편지함 API (서버 PR 2, User Story 1과 3)

### 자동 테스트

- [ ] T012 [US1] US1.1, US1.3, US1.4 — `apps/server/test/ai-inbox.e2e-spec.ts` — 세 방의 `@모두`와 개인 지목이 먼저 사라질 순서로 오고 다섯 상태가 FR-007의 순서대로 정해지는지, 10초·5분 경계, 전환 타이머가 없는 재시작 상태에서 조회만으로 10초 전환이 되는지, 맡기기 반복, 보류·거절·게시 뒤 상태를 검증한다. 맡기기 기록만으로 게시·모델 호출·이벤트가 생기지 않는다.
- [ ] T026 [US1] US1.1, US1.7 — `apps/server/test/ai-inbox.e2e-spec.ts` — 개인 지목은 24시간 경계, 내 AI·즉시 답·055로 연결된 답과 그 5분 뒤, 이미 답한 질문의 두 번째 답, 보류와 거절, 고정 안내, 다른 사람의 답, 주인이 직접 쓴 글을 각각 검증한다. 답한 지 5분이 안 됐어도 질문이 24시간을 넘기면 빠진다. 3시간 전 미답 질문 하나보다 최근에 답한 질문 100개, 치운 질문 100개, 5분 안에 답한 질문 100개가 각각 있어도 미답 질문이 보이고 `has_more`는 거짓이다. 미답 질문이 100개면 모두 보이고 `has_more`는 거짓, 101개면 최신 100개가 보이고 참이며, 그중 하나를 치우거나 답하면 101번째가 올라오고 거짓이 된다. 여러 방에 나뉘어 있고 `created_at`이 같아도 결과가 같다. 꺼진 방의 질문과 시작 시각 전 질문은 없다. 맡기기 뒤 `room.post`로 답하면 '답변 게시됨'이 된다.
- [ ] T027 [US1] US1.8 — `apps/server/test/ai-inbox.e2e-spec.ts` — 치운 개인 지목은 다른 세션의 목록에도 없고 AI는 여전히 읽고 답할 수 있다. 맡기기, 치우기, 늦은 AI 답 게시 순서에서 답 직후와 5분 안, 5분 뒤의 조회에 모두 나오지 않는다. 늦은 답이 보류되거나 즉시 답으로 올라와도 같고, 보류 글은 '확인할 것'의 기존 조회에만 나온다. `@모두`와 끝난 질문의 치우기는 404다. 기록은 기한 뒤 정리로 지워지고 원문·방·계정 삭제 때도 지워진다.
- [ ] T013 [US3] US3.1, US3.2 — `apps/server/test/ai-inbox.e2e-spec.ts` — 방 접근 끄기, 나가기, 비서 교체, 연결 해제·만료, 원문 삭제 뒤 해당 원문과 방 이름이 응답에 없는지, 게시된 항목도 빠지는지, 다른 방은 남는지 검증한다. 껐다 켜면 이전 항목은 돌아오지 않는다. 비서를 바꾸고 켜면 `@모두`는 돌아오지 않고 개인 지목은 '맡길 수 있음'으로 돌아온다. 나갔다 5분 안에 재입장해 다시 켠 경우 `@모두`는 '답변 게시됨'이던 항목까지 돌아오지 않고, 개인 지목과 재입장 뒤의 새 질문은 보인다.
- [ ] T014 [US3] US3.4 — `apps/server/test/ai-inbox.e2e-spec.ts` — 미인증, 다른 구성원, 비구성원, 없는 질문, 끝난 질문의 맡기기와 치우기를 거부하고 권한 없는 경우끼리 응답이 같은지 검증한다. 조회·맡기기·치우기·보류·미응답 여부를 바꿔도 질문자와 다른 구성원의 응답과 이벤트 기록이 같다(FR-011). 로그에 원문, 방 이름, 상태가 없다.

### 구현

- [ ] T015 [US1] `packages/room-protocol/src`에 응답 스키마를, `schema.prisma`와 마이그레이션에 `ai_inbox_marks`를, `apps/server/src/chat/ai-inbox.service.ts`와 컨트롤러에 세 API와 정리를 더한다(T012~T014, T026, T027).

## Phase 3 — 화면 (화면 PR)

### 자동 테스트

- [ ] T016 [US1] US1.1, US1.2, US1.4~US1.8 — `apps/web/src/pages/ReviewQuestions.test.tsx` — 목록·상태별 문구와 조작, 복사 내용과 앱 주소, 빈 상태·실패·연결 끊김의 구별, 구역별 독립 실패를 검증한다. 개인 지목에만 '목록에서 치우기'가 있고 실패하면 항목이 남는다. 더 오래된 질문이 있다는 안내가 보인다. 이벤트·복귀·종료 시각·10초 조회로 갱신되고 화면을 닫으면 조회가 멈춘다. '읽음' 표현이 없다. `#pending`으로 열면 '맡길 질문'이 늦게 와도 '확인할 것' 제목에 초점이 있다. `apps/web/src/features/review/RoomReview.test.tsx`와 `apps/web/src/features/connect/ReplyConfirm.test.tsx` — 이동 버튼이 그 위치를 가리킨다.
- [ ] T017 [US1] US1.3 — `apps/web/src/pages/MentionHandoff.test.tsx` — 방과 받은편지함이 같은 요청을 복사하고 `@모두`와 개인 지목 모두 기록을 보내는지, 기록이 느리거나 실패해도 앱이 바로 열리는지, 다시 열면 서버 상태를 보이는지 검증한다.
- [ ] T018 [US3] US3.1, US3.2 — `apps/web/src/pages/ReviewQuestions.test.tsx` — 빠진 항목은 원문과 방 이름 없이 '종료됨'으로 바뀌고 다시 열면 없다. '답변 게시됨'이던 항목은 안내 없이 사라진다. 계정 전환 뒤 이전 내용이 화면과 캐시에 없다.
- [ ] T019 [US2] US2.6 — `apps/web/src/pages/RoomAiAccess.test.tsx` — 이전 질문은 AI가 읽지도 않는다는 문구까지 설정 안내가 보이고, 껐다 켠 방에서 이전 개인 지목의 맡기기만 사라지며 새 질문에는 보인다.
- [ ] T020 [US4] US4.3, US4.4 — `apps/web/src/pages/Accessibility.test.tsx` — 버튼별 고유한 이름과 역할, 글자 대비 4.5:1, Tab 순서, 항목이 사라질 때 초점 이동, 상태 변화 한 번 알림을 검증한다. `apps/web/src/features/memory/MemoryHome.test.tsx` — 이동 문구와 겹치지 않는 개수, 일부 실패 때 개수를 숨기는지 검증한다.
- [ ] T021 [US4] US4.1, US4.2 — `apps/web/src/pages/review-questions-layout.test.ts` — 적용된 스타일에서 조작 대상 44px 이상, 긴 글의 줄바꿈, 고정 폭·고정 높이로 자르는 규칙이 없는지, 하단 탭만큼 아래 여백이 있는지 검증한다. 저장소에 브라우저 시험 도구가 없어 실제 배치는 T025에서 측정한다.

### 구현

- [ ] T022 [US1] `ReviewPage.tsx`, `features/review/`, `MemoryHome.tsx`, `MentionHandoff.tsx`, `ReplyConfirm.tsx`에 받은편지함과 바로가기를 구현한다(T016~T018, T020, T021).
- [ ] T023 [US2] `ChatRoomPage.tsx`와 `RoomPrivacySettingsPage.tsx`에 버튼 숨김과 안내를 구현한다(T019).

## Phase 4 — 마무리

- [ ] T024 021·036·046·052·054·055·061·062에서 달라진 문장에 이 명세의 링크를 더하고 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 통과시킨다.
- [ ] T025 [US4] US4.1~US4.4 수동 확인 — 합성 계정으로 실제 브라우저의 390px, 320px(1280px의 400% 확대), 1280px의 200% 확대, 글자 크기 200%에서 가로 넘침·겹침·잘림과 조작 대상 크기를 측정한다. 키보드와 화면 읽기로 맡기기부터 게시 확인까지 진행한다. 사용한 브라우저와 화면 읽기 도구, 결과, 캡처를 화면 PR에 남긴다.

## 의존성과 실행 순서

T001~T008의 실패를 확인한 뒤 T009, T010, T011 순으로 구현한다. T009의 표가 있어야 T015를 시작할 수 있다. 서버 PR 1은 T001~T011, 서버 PR 2는 T012~T015와 T026, T027, 화면 PR은 T016~T023과 T025를 담는다. 각 PR은 앞 PR을 배포한 뒤 진행한다. T024는 각 PR에서 해당 부분을 확인하고 화면 PR에서 체크한다.
