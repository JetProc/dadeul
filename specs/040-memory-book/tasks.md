# 작업 — 내 AI 기억장

**Input**: `/specs/040-memory-book/`의 [spec.md](./spec.md), 헌법 점검을 통과한 [plan.md](./plan.md), [data-model.md](./data-model.md), [contracts/memory-api.md](./contracts/memory-api.md)

## Phase 1 — 준비

- [ ] T001 [P] `packages/privacy-guard/src/memory.test.ts` — `MEMORY_VISIBILITIES`·`DEFAULT_MEMORY_VISIBILITY`·`parseMemoryVisibility`·`isMemoryVisibleToRoom`·`visibleMemoryForRoom`·`filterMemoryForAi`·`hiddenMemoryCount`·`memoryOutputForbiddenValues`의 허용·차단·손상 값 나만 닫힘·다른 방 제외·만료 제외를 검증한다. 기대 결과: 나만 항목은 모든 방 미리보기·AI 입력에서 0건, 공유 방 항목만 포함, 숨긴 개수는 내용 없이 정확하다.
- [ ] T002 [P] `apps/server/src/memory/knowledge-level.spec.ts` — US9.1·US9.2 경계값 0·1·2·3·4·5·6·7·8·9·20과 이름, 후보·거절·만료·철회·삭제 제외, 나만 항목 포함, 카드 투영 중복 한 번 계산을 검증한다. 기대 결과: 0→0칸 아직 몰라요, 1–2→1칸 조금 알아요, 3–4→2칸, 5–6→3칸, 7–8→4칸, 9 이상→5칸 아주 잘 알아요.
- [ ] T003 `apps/server/prisma/schema.prisma`와 새 마이그레이션 — `memory_item`, `decision_rule`, `memory_audit_entry`와 enum·인덱스·연결·cascade를 [data-model.md](./data-model.md)대로 추가한다. 기대 결과: `pnpm --filter @dadeul/server db:check` 통과, 기존 `DelegationCard`·`RoomPrivacySetting` 변경 없음.
- [ ] T004 [P] `apps/server/src/memory/knowledge-level.ts` — 서버 순수 함수와 응답 형식 `{ stitches, label, confirmed_items, active_rules }`를 구현한다. T002를 통과시킨다.
- [ ] T005 [P] `packages/privacy-guard/src/memory.ts`와 `index.ts` — T001의 함수를 구현해 내보낸다. 기대 결과: 패키지 테스트 통과, 기존 공개 함수 동작 불변.

## Phase 2 — 공통 서버 기반

- [ ] T006 `apps/server/src/memory/memory.schemas.ts`와 `memory.module.ts` — 카테고리 enum, 요청 zod 스키마, 오류 코드, 소유자 스코프 쿼리·감사 기록 서비스를 만든다. 기대 결과: 잘못된 공개 범위·방·기한·행동 입력이 400/422로 거부되고 모든 쿼리에 `owner_id`가 강제된다.
- [ ] T007 `apps/server/src/memory/audit.service.ts` — `memory_audit_entry` 기록·조회·삭제와 30일 정리 작업을 구현한다. 기대 결과: 내용·값·후보 문장 없이 ID·행동·필드 이름·결과만 남고 주인만 조회·삭제한다.
- [ ] T008 `apps/server/src/memory/preview.service.ts` — 방 미리보기와 AI 입력이 같은 `visibleMemoryForRoom`·`filterMemoryForAi` 함수를 쓰도록 공통 투영을 만든다. 기대 결과: 같은 방의 미리보기와 AI 입력 공개 집합이 같고 숨긴 값·규칙·후보는 0건이다.
- [ ] T009 `apps/server/src/memory/memory.service.ts`·`memory.controller.ts` — 홈, 카테고리, 항목 생성·수정·삭제, 일괄 숨김, 규칙 조회·변경, 후보 조회·결정, 미리보기, 감사 엔드포인트를 [contracts/memory-api.md](./contracts/memory-api.md)대로 구현한다. 기대 결과: 소유자 인증·소유자 스코프·버전 검사가 동작하고 화면 문구용 오류 코드만 반환한다.
- [ ] T010 `apps/server/test/memory.e2e-spec.ts` 공통 준비 — 합성 사용자·방·카드·기존 카드 투영을 만들고 `pnpm --filter @dadeul/server test`가 실행되는지 확인한다. 기대 결과: 빈 상태에서 홈 8개 카테고리와 후보 0건이 내려온다.

## Phase 3 — User Story 1: 기억장 홈 (Priority: P1)

**목표와 독립 검증** — 홈에서 카테고리 정렬·카드 정보·머리말·확인 대기 띠를 서버 응답과 `MemoryHomePage.test.tsx`로 확인한다.

### 자동 테스트

- [ ] T011 [P] [US1] US1.1 — `apps/server/test/memory.e2e-spec.ts` — 채워진 카테고리 최근 활동 내림차순 정렬, 빈 카테고리 `더 알려 줄래요?` 접힘, 8개 카테고리만 존재하고 방 종류별 목록·`돈·정산`이 없음을 검증한다.
- [ ] T012 [P] [US1] US1.2 — `apps/web/src/pages/MemoryHomePage.test.tsx` — 서버 응답의 땀 5칸·이름, 라벨보다 큰 숫자 `N가지 알아요 · M가지 대신 정해요`, 모든 항목 나만이면 닫힌 자물쇠·공유 시 반쯤 열린 자물쇠를 검증한다.
- [ ] T013 [P] [US1] US1.3 — `apps/web/src/pages/MemoryHomePage.test.tsx` — 연결 비서 표시 이름 칩 `{이름}와 함께 써요` 표시·미연결 시 없음, `모인이 아는 나` Gaegu 제목, `다들에 알려 준 것만 보여요` 안내를 검증한다.
- [ ] T014 [P] [US1] US1.4 — `apps/web/src/pages/MemoryHomePage.test.tsx` — `pending_count = 3`일 때만 `새로 알게 된 것 3개, 맞는지 봐 주세요` 띠가 엄지 영역 가까이 보이고 0이면 0건임을 검증한다.

### 구현

- [ ] T015 [US1] `GET /memory` 응답과 `apps/web/src/api/memory.ts` 훅, `MemoryHomePage.tsx`, `MemoryCategoryCard.tsx`, `StitchLevel.tsx`를 구현한다. T011–T014를 통과시킨다.

## Phase 4 — User Story 2: 카테고리 안 기억 관리 (Priority: P1)

**목표와 독립 검증** — 주인이 기억 줄을 보고 고치기·숨기기·지우기·일괄 숨김을 수행하며 즉시 반영과 사본 없음을 확인한다.

### 자동 테스트

- [ ] T016 [P] [US2] US2.1 — `apps/web/src/pages/MemoryCategoryPage.test.tsx` — 머리 이름·아는 정도·요약, 기억 줄 내용, 세 출처 꼬리표, 세 공개 범위 칩, 키보드로 여는 넘김 메뉴 `고치기`·`숨기기`·`지우기`를 검증한다.
- [ ] T017 [P] [US2] US2.2 — `apps/server/test/memory.e2e-spec.ts`와 `MemoryCategoryPage.test.tsx` — 공유 항목에 `숨기기` 뒤 다음 미리보기·AI 입력에서 0건, 숨긴 개수 +1, 저장 내용 유지, 공개 범위 칩 `나만` 표시를 검증한다.
- [ ] T018 [P] [US2] US2.3 — `apps/server/test/memory.e2e-spec.ts` — `DELETE /memory/items/:id` 뒤 DB 행 0건, 다음 조회 0건, 확인 카드 무효, 감사에 ID·행동·결과만 있고 내용 0건임을 검증한다.
- [ ] T019 [P] [US2] US2.4 — `apps/server/test/memory.e2e-spec.ts` — 카드 투영 기억을 주인이 고친 뒤 출처 `내가 적음`, `owner_edited = true`, 이후 다른 값의 `card.update`가 덮어쓰지 않고 후보만 생김을 검증한다.
- [ ] T020 [P] [US2] US2.5 — `apps/server/test/memory.e2e-spec.ts`와 `MemoryCategoryPage.test.tsx` — 일괄 숨김 스위치가 카테고리 모든 `shared_room_ids`를 비우고 스위치 켜짐을 보이며, 끄기 동작으로 자동 공유되지 않음을 검증한다.
- [ ] T021 [P] [US2] US2.6 — `packages/privacy-guard/src/memory.test.ts`와 `apps/server/test/memory.e2e-spec.ts` — 비구성원 방 공개 요청 403/422, 없는 방 거부, 손상된 저장 공개 범위가 나만으로 해석됨을 검증한다.

### 구현

- [ ] T022 [US2] `MemoryCategoryPage.tsx`, `MemoryRow.tsx`, `MemoryConfirmationCard.tsx`(삭제 확인), `PATCH`·`DELETE`·일괄 숨김 서버 경로를 구현한다. T016–T021을 통과시킨다.

## Phase 5 — User Story 3: 대신 정하는 것 3단계 스위치 (Priority: P1)

**목표와 독립 검증** — 통합 규칙 줄, 037 확인 카드, 외부 행동 금지, 만료·철회 집행을 서버와 웹 테스트로 확인한다.

### 자동 테스트

- [ ] T023 [P] [US3] US3.1 — `apps/web/src/pages/MemoryCategoryPage.test.tsx`와 `apps/server/test/memory.e2e-spec.ts` — 직접·위임 카드·037·사정 카드 출처가 같은 논리 규칙 한 줄로 합쳐지고 세 단계 스위치·기한·방 범위가 보이며 기본값이 `먼저 물어봐요`임을 검증한다.
- [ ] T024 [P] [US3] US3.2 — `apps/server/test/memory.e2e-spec.ts`와 `MemoryCategoryPage.test.tsx` — `알아서 해요` 선택 시 즉시 적용 0건, 037 확인 카드의 방·구성원·주제·행동·공개 필드·직접 고른 기한·변경 표시, 한 번 확인으로만 적용, 거절·만료·재사용·재전송 시 권한 유지를 검증한다.
- [ ] T025 [P] [US3] US3.3 — `apps/server/test/memory.e2e-spec.ts`와 `MemoryCategoryPage.test.tsx` — 외부 행동 줄에서 `알아서 해요` 비활성과 매번 승인 안내, 허용 목록 밖 자동 권한 `forbidden_auto_action` 거부를 검증한다.
- [ ] T026 [P] [US3] US3.4 — `apps/server/test/memory.e2e-spec.ts` — 지난 기한 규칙이 실행·집계·활성 목록에서 빠지고 `하지 마요`가 권한 철회와 대기 작업 취소를 하며 실행 0건임을 검증한다.
- [ ] T027 [P] [US3] US3.5 — `apps/server/test/memory.e2e-spec.ts` — `내 모든 방` 자동 확인이 방별 037 권한·구성원 스냅숏·기한을 만들고 구성원 변경 뒤 실행 중지·재확인, 좁히기·철회는 다음 판정부터 즉시 반영됨을 검증한다.

### 구현

- [ ] T028 [US3] `DecisionSwitch.tsx`, 통합 규칙 투영·변경 API, 037 확인 카드 연결, 만료·철회 집행 검사를 구현한다. T023–T027을 통과시킨다.

## Phase 6 — User Story 4: 말로 알려 주기와 확인 카드 (Priority: P1)

**목표와 독립 검증** — 자연어 입력이 저장 없이 확인 초안을 만들고 한 번의 확인으로만 적용되며 재사용·모호한 중지를 안전하게 처리한다.

### 자동 테스트

- [ ] T029 [P] [US4] US4.1 — `apps/server/test/memory.e2e-spec.ts`와 `apps/web/src/pages/MemoryNaturalLanguage.test.tsx` — 입력 직후 저장·권한 변경 0건, 확인 카드의 문장·기본 나만·먼저 물어봐요·범위·빈 기한 칸·변경 요약을 검증한다.
- [ ] T030 [P] [US4] US4.2 — `apps/server/test/memory.e2e-spec.ts` — 기한 직접 선택과 한 번 확인으로 적용, 두 번 확인·재전송 1회만 반영, 거절·만료·화면 재사용·주인/버전 불일치 0건임을 검증한다.
- [ ] T031 [P] [US4] US4.3 — `apps/server/test/memory.e2e-spec.ts`와 `MemoryNaturalLanguage.test.tsx` — 모호·허용 목록 밖 입력은 주인에게만 안내하고 저장 0건이며 방 인용문·AI 출력·`card.update`·타인 발화를 근거로 받지 않음을 검증한다.
- [ ] T032 [P] [US4] US4.4 — `apps/server/test/memory.e2e-spec.ts` — 명확한 중지 대상 철회, 모호한 중지에서 관련 규칙 전부 즉시 정지·주인 전용 범위 질문·새 확인 없이는 재개 0건을 검증한다.

### 구현

- [ ] T033 [US4] `natural-language.service.ts`, 확인 저장소·잠금·단일 소비, 확인 카드 UI와 입력창을 구현한다. T029–T032를 통과시킨다.

## Phase 7 — User Story 5: 대화에서 배운 것 확인 대기 (Priority: P1)

**목표와 독립 검증** — 후보가 확인 전 저장되지 않고 `기억해`·`이번만`·`틀렸어`와 만료·애니메이션·기본 범위가 동작한다.

### 자동 테스트

- [ ] T034 [P] [US5] US5.1 — `apps/server/test/memory.e2e-spec.ts`와 `apps/web/src/pages/MemoryQueuePage.test.tsx` — 후보 카드에 방 이름·문장·기억할까요?가 한 장씩 보이고 `confirmed` 저장 0건이며 주인 외 조회가 0건임을 검증한다.
- [ ] T035 [P] [US5] US5.2 — `apps/server/test/memory.e2e-spec.ts`와 `MemoryQueuePage.test.tsx` — `기억해`가 기본 나만·`대화에서 알게 됨, 확인함`으로 저장하고 개수·땀 갱신, 기본 모션 바느질 반응, reduced-motion 페이드 대체를 검증한다.
- [ ] T036 [P] [US5] US5.3 — `apps/server/test/memory.e2e-spec.ts` — `이번만` 뒤 영구 기억·후보 0건이고 이후 조회·집계에 쓰이지 않음을 검증한다.
- [ ] T037 [P] [US5] US5.4 — `apps/server/test/memory.e2e-spec.ts` — `틀렸어` 뒤 후보 삭제, 같은 출처·문장 재제안 0건(30일·출처 변경까지), 감사에 원문 0건임을 검증한다.
- [ ] T038 [P] [US5] US5.5 — `apps/server/test/memory.e2e-spec.ts` — 가짜 시계로 7일 뒤 후보 삭제·자동 저장 0건·감사 원문 0건을 검증한다.

### 구현

- [ ] T039 [US5] `candidate.service.ts`, 후보 추출 입력 필터, 결정 API, `MemoryQueuePage.tsx`, 바느질 반응과 reduced-motion 처리를 구현한다. T034–T038을 통과시킨다.

## Phase 8 — User Story 6: 이 방에서 보이는 나 미리보기 (Priority: P1)

**목표와 독립 검증** — 방별 미리보기와 실제 AI 입력이 같은 공개 집합을 쓰고 숨긴 값이 어디에도 없음을 확인한다.

### 자동 테스트

- [ ] T040 [P] [US6] US6.1 — `apps/server/test/memory-privacy.e2e-spec.ts`와 `apps/web/src/pages/MemoryPreviewPage.test.tsx` — 방 선택 시 공개 항목만 카드로, 나만 항목 감시 문자열이 응답 본문·헤더·로그에 0건, `숨겨 둔 것 N개`만 표시됨을 검증한다.
- [ ] T041 [P] [US6] US6.2 — `apps/web/src/pages/MemoryPreviewPage.test.tsx` — 서버 문구 `숨긴 것은 어떤 AI에게도 넘어가지 않아요.`, `다들에 알려 준 것만 보여요` 표시, 외부 비서 자체 기억 0건, 과장 표현 0건을 검증한다.
- [ ] T042 [P] [US6] US6.3 — `apps/server/test/memory-privacy.e2e-spec.ts` — 퇴장·방 삭제 뒤 미리보기·AI 입력 0건, 방 전용 항목 나만 전환, `내 모든 방`에서 그 방 제외를 검증한다.
- [ ] T043 [P] [US6] US6.4 — `apps/server/test/memory-privacy.e2e-spec.ts` — 같은 방 미리보기 집합과 AI 입력 집합 일치, 숨긴 값·다른 방·카드 비공개·규칙·후보 0건, 출력 검사 차단을 검증한다.

### 구현

- [ ] T044 [US6] `preview.service.ts`, 미리보기 API, `MemoryPreviewPage.tsx`와 안내 문구·방 선택 UI를 구현한다. T040–T043을 통과시킨다.

## Phase 9 — User Story 7: 상태와 첫 채우기 (Priority: P1)

**목표와 독립 검증** — 빈·로딩·오류·성공 상태와 빠른 선택 칩이 접근성 있게 동작한다.

### 자동 테스트

- [ ] T045 [P] [US7] US7.1 — `apps/web/src/pages/MemoryStates.test.tsx` — 빈 상태 문구, 빠른 선택 칩 세 개, 직접 입력 보조, 칩 저장 시 기본 나만과 저장 결과를 검증한다.
- [ ] T046 [P] [US7] US7.2 — `apps/web/src/pages/MemoryStates.test.tsx` — 로딩 펠트 뼈대, `role="status"`, 중복 저장·삭제 버튼 비활성, 레이아웃 이동 최소를 검증한다.
- [ ] T047 [P] [US7] US7.3 — `apps/web/src/pages/MemoryStates.test.tsx` — 오류 문구 `지금은 못 불러왔어요. 다시 해 볼까요?`, `role="alert"`, 다시 시도 성공 복구를 검증한다.
- [ ] T048 [P] [US7] US7.4 — `apps/web/src/pages/MemoryStates.test.tsx` — 성공 반응, reduced-motion 페이드 대체, `aria-live="polite"` 저장 알림을 검증한다.

### 구현

- [ ] T049 [US7] `MemoryEmptyState.tsx`, `MemoryFeltSkeleton.tsx`, 오류·성공 상태와 접근성 알림을 구현한다. T045–T048을 통과시킨다.

## Phase 10 — User Story 8: 비공개·즉시 지우기·감사 (Priority: P1)

**목표와 독립 검증** — 기본값·허용·차단·로그·감사·삭제 잔존물을 개인정보 테스트로 전수 확인한다.

### 자동 테스트

- [ ] T050 [P] [US8] US8.1 — `packages/privacy-guard/src/memory.test.ts`와 `apps/server/test/memory-privacy.e2e-spec.ts` — 새 항목·규칙·후보 기본 나만, 손상 공개 값 나만 닫힘, 더 넓게 해석 0건을 검증한다.
- [ ] T051 [P] [US8] US8.2 — `apps/server/test/memory-privacy.e2e-spec.ts` — 나만 기억·카드 비공개·규칙·후보 감시 문자열이 방 응답·소켓·미리보기·대리인/연결 비서/다른 방 AI 입력·039 프롬프트·운영 로그에 0건이고 주인 인증 응답에만 있음을 검증한다.
- [ ] T052 [P] [US8] US8.3 — `packages/privacy-guard/src/memory.test.ts`와 `apps/server/test/memory-privacy.e2e-spec.ts` — 공유 방 항목 허용, 다른 방 전용·나만·만료 카드 제외, 숨긴 값 출력 차단·보류·승인 불가를 검증한다.
- [ ] T053 [P] [US8] US8.4 — `apps/server/test/memory.e2e-spec.ts` — 모든 변경·결정·확인·공개 범위 변경 감사 기록, 주인만 조회, 원문·값 0건, 30일 정리, 주인 삭제·계정 삭제 시 삭제를 검증한다.
- [ ] T054 [P] [US8] US8.5 — `apps/server/test/memory.e2e-spec.ts` — 지우기 뒤 DB·캐시·확인 카드·다음 AI 입력 0건, 이미 지운 항목 재생성 확인 실패, 복구 사본 0건을 검증한다.

### 구현

- [ ] T055 [US8] 누락된 감사·정리 작업·출력 금지 값 연결·지우기 트랜잭션·캐시 무효화를 구현한다. T050–T054를 통과시킨다.

## Phase 11 — User Story 9: 서버 계산 아는 정도 (Priority: P1)

**목표와 독립 검증** — 서버 계산·제외 항목·경계·요약과 클라이언트 비계산을 확인한다.

### 자동 테스트

- [ ] T056 [P] [US9] US9.1 — `apps/server/src/memory/knowledge-level.spec.ts`와 `apps/server/test/memory.e2e-spec.ts` — 확인 항목+활성 규칙, 후보·거절·만료·철회·삭제 제외, 나만 항목 포함·값 미전송, 카드 중복 1회 계산을 검증한다.
- [ ] T057 [P] [US9] US9.2 — `apps/server/src/memory/knowledge-level.spec.ts` — 경계값 0·1·2·3·4·5·6·7·8·9·20과 이름 매핑 표를 검증한다.
- [ ] T058 [P] [US9] US9.3 — `apps/web/src/pages/MemoryHomePage.test.tsx`와 `apps/server/test/memory.e2e-spec.ts` — 서버 땀·이름·개수 그대로 표시, 클라이언트 재계산·퍼센트·그래프 0건, 데이터 변경 뒤 재계산 응답을 검증한다.
- [ ] T059 [P] [US9] US9.4 — `apps/server/test/memory.e2e-spec.ts`와 `MemoryCategoryPage.test.tsx` — 활성 규칙 쉬운 요약, 없을 때 `아직 대신 정하는 일이 없어요`, 요약이 다른 구성원·AI에 0건임을 검증한다.

### 구현

- [ ] T060 [US9] `knowledge-level.ts`와 카테고리 요약 생성, 홈·카테고리 응답 연결을 구현한다. T056–T059를 통과시킨다.

## Phase 12 — User Story 10: 펠트 디자인·접근성·문구 (Priority: P1)

**목표와 독립 검증** — 펠트 토큰·라즈베리 10%·타이포·44px·16px·4.5:1·reduced-motion·금지 문구와 레이아웃을 자동 테스트와 캡처로 확인한다.

### 자동 테스트

- [ ] T061 [P] [US10] US10.1 — `apps/web/src/pages/MemoryDesign.test.tsx` — 크림 펠트 `#F2E7D3`·패치 `#FBF3E2`·라즈베리 `#B52462` 사용처와 10% 예산, Gaegu 700 제목·Noto Sans KR 본문·글자 4단계 이내·8pt 간격, 뉴모피즘·글래스·blur 0건을 검증한다.
- [ ] T062 [P] [US10] US10.2 — `apps/web/src/pages/MemoryAccessibility.test.tsx` — 44px 터치·16px 입력·4.5:1 대비·키보드 포커스·WAI-ARIA 이름·그림자만 상태 구분 0건·320/390/1280 가로 넘침 0을 검증한다.
- [ ] T063 [P] [US10] US10.3 — `apps/web/src/pages/MemoryAccessibility.test.tsx` — 문구에서 이모지·개발 용어·`대리인`·불안 표현·과장 보호 약속 0건, 쉬운 한국어와 `모인`·`연결한 비서` 사용, 하단 탭 컴포넌트 변경 0건을 검증한다.
- [ ] T064 [P] [US10] US10.4 — `apps/web/src/pages/MemoryDesign.test.tsx` — 기본 모션 스쿼시·스프링·바느질 반응과 `prefers-reduced-motion: reduce` 변형 0·페이드·동일 결과를 검증한다.

### 구현

- [ ] T065 [US10] 038/PR #167 펠트 토큰·공용 컴포넌트 클래스를 기억장 화면에 적용하고 문구·접근성·reduced-motion을 다듬는다. T061–T064를 통과시킨다.

## Phase 13 — 마무리

- [ ] T066 `apps/web/src/router.tsx`, `AppTabs.tsx` 대상 경로 연결, 기존 023·028 연결 링크 이전 — 가운데 탭 대상 `/settings/agents`가 기억장 홈을 열고 기존 연결 관리는 `/settings/agents/connect`로 남으며 PR #167의 탭 모양·아이콘은 건드리지 않는다. 기존 연결·멘션 테스트 회귀를 확인한다.
- [ ] T067 `apps/server/test/memory.e2e-spec.ts`와 `memory-privacy.e2e-spec.ts` 전체 통합 — `pnpm --filter @dadeul/privacy-guard test`, `pnpm --filter @dadeul/server test`, `pnpm --filter @dadeul/web test`에서 SC-001–SC-007을 확인한다.
- [ ] T068 루트 검증 — `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter @dadeul/server db:check`를 실행하고 320·390·1280 기억장 화면 캡처와 reduced-motion 확인 결과를 구현 PR에 첨부한다.
- [ ] T069 명세·구현 대조 — US1.1–US10.4와 tasks의 테스트 경로·근거를 대조해 누락된 작업을 추가하고 증거가 없는 항목은 완료로 표시하지 않는다. #192·#177·#167 병합 상태에 따라 이름·경로를 맞춘다.

## 의존성과 실행 순서

- T001–T005 준비와 T002·T004 아는 정도 함수가 Phase 2의 기반이다. T003 스키마가 T006·T007·T008의 선행 조건이다.
- T009 서버 API와 T015 홈 구현 뒤 각 사용자 이야기를 독립 검증한다. T022·T028·T033·T039·T044·T049는 서로 다른 화면·서비스 파일이라 병렬 실행할 수 있다.
- T050–T055 개인정보 검증은 T017·T021·T040–T043과 함께 통과해야 한다. T065 디자인·접근성과 T066 라우트 연결은 화면 구현 뒤 진행한다.
- T068 전체 검증과 T069 대조는 모든 이야기 뒤에 한다.

## 구현 전략

1. P1 기반(개인정보 필터·스키마·아는 정도)을 먼저 테스트로 고정한다. 이 단계에서 숨긴 값이 AI·미리보기·로그에 0건임을 증명하지 못하면 다음으로 넘어가지 않는다.
2. 홈·카테고리·결정 규칙·말로 확인을 구현해 기억장의 한 바퀴를 완성하고, 이어서 후보·미리보기·상태·디자인을 더한다.
3. 각 단계는 해당 사용자 이야기 자동 테스트와 개인정보 허용·차단 테스트가 통과할 때만 완료로 표시한다.
4. 구현 전에 #192 내 사정 카드 명세 PR과 #177·#167 펠트 시스템 병합 상태를 확인해 저장 이름과 경로를 맞춘다.
