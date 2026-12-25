# 작업 — 내 AI 기억장

**Input**: `/specs/040-memory-book/`의 [spec.md](./spec.md), [plan.md](./plan.md), [data-model.md](./data-model.md), [contracts/memory-api.md](./contracts/memory-api.md)

## Phase 1 — 준비

- [ ] T001 [P] `packages/privacy-guard/src/memory.test.ts` — 공개 의도 `owner_only`/`room`+방/`all_rooms` 명시 저장·손상 값 나만 닫힘, 새 분야 `none` 기본값, 방별 필드 단계 교집합, `visibleMemoryForRoom`·`filterMemoryForAi`·`hiddenMemoryCount`·`memoryOutputForbiddenValues` 허용·차단을 검증한다. 기대: 나만·필드 막힘·다른 방·다른 구성원 숨긴 값·만료 카드 값은 0건, AI 입력에는 주인 메타데이터 0건.
- [ ] T002 [P] `apps/server/src/memory/knowledge-level.spec.ts` — US9.1·US9.2 경계값 0·1·2·3·4·5·6·7·8·9·20, 제외 항목, 나만 항목 포함, `owner_id+source_card_room_id+source_field` 안정된 키 중복 한 번 계산을 검증한다. 기대: 0→0칸, 1–2→1칸, 3–4→2칸, 5–6→3칸, 7–8→4칸, 9 이상→5칸과 이름 표.
- [ ] T003 `apps/server/prisma/schema.prisma`와 새 마이그레이션 — `memory_item`, `decision_rule`, `memory_candidate`, `memory_candidate_suppression`, `memory_card_candidate`, `card_field_override`, `memory_audit_entry`, `messages.version`, `RoomPrivacySetting.levels` 새 기억 분야 기본 `none`을 [data-model.md](./data-model.md)대로 추가한다. 기대: `db:check` 통과, `DelegationCard` 구조 유지, `memory_card_candidate`에 사람 메시지 FK 없음.
- [x] T004 [P] `apps/server/src/memory/knowledge-level.ts` — 서버 순수 함수와 응답 `{ stitches, label, confirmed_items, active_rules }` 구현.
- [ ] T005 [P] `packages/privacy-guard/src/memory.ts`, `policy.ts`, `index.ts` — T001 함수와 새 방 공개 단계 파싱·기본값 구현. 기대: 패키지 테스트 통과, 기존 공개 함수 동작 불변.

## Phase 2 — 공통 서버 기반

- [ ] T006 `apps/server/src/memory/memory.schemas.ts`·`memory.module.ts` — 카테고리·공개 필드·수준·visibility·037 행동 zod 스키마, 오류 코드, 소유자 스코프 쿼리. 기대: 비구성원·방 누락·손상 입력이 좁게 거부된다.
- [ ] T007 `apps/server/src/memory/audit.service.ts` — 감사 기록·조회·삭제·30일 정리, 운영 로그 허용 목록을 ID·행동·결과로 통일한다. 기대: 필드 이름·카테고리·내용·값 0건.
- [ ] T008 `apps/server/src/memory/preview.service.ts`·`card-override.service.ts` — 공통 공개 투영, 카드 원래 방·현재 공개 부분 제한, 안정된 원천 필드 키 조정(숨김·대체·삭제), 미리보기·AI 공통 함수. 기대: 같은 방 공개 집합 일치, 카드 교체·단계 축소·만료·B 전환·늦은 A 응답에도 조정 유지.
- [ ] T009 `apps/server/src/memory/memory.service.ts`·`memory.controller.ts` — 홈·카테고리·항목·규칙·후보·자연어·확인·미리보기·감사 API를 [contracts/memory-api.md](./contracts/memory-api.md)대로 구현한다.
- [ ] T010 `apps/server/test/memory.e2e-spec.ts`·`memory-privacy.e2e-spec.ts` 공통 준비 — 합성 사용자·방 A/B·카드·방 공개 단계·감시 문자열 픽스처. 기대: 빈 상태 8개 카테고리·후보 0건.

## Phase 3 — User Story 1: 기억장 홈 (Priority: P1)

- [ ] T011 [P] [US1] US1.1 — `apps/server/test/memory.e2e-spec.ts` — 채워진 카테고리 최근 활동 정렬, 빈 카테고리 `더 알려 줄래요?` 접힘, 8개 외 목록·`돈·정산` 없음.
- [ ] T012 [P] [US1] US1.2 — `apps/web/src/pages/MemoryHomePage.test.tsx` — 단순한 5칸 표시·이름, 라벨보다 큰 숫자, 닫힌/반쯤 자물쇠, 몸통 바느질 장식 0건.
- [ ] T013 [P] [US1] US1.3 — `MemoryHomePage.test.tsx`·`RoomNavigation` — 연결 칩이 `/settings/agents/connect`로 이동, 미연결에도 `비서 연결하기` 항상 표시, `다들에 알려 준 것만 보여요`, 기존 `MentionHandoff`·`AccountSettingsPage` 링크와 직접 진입·뒤로 가기·하위 화면 가운데 탭 선택을 검증한다.
- [ ] T014 [P] [US1] US1.4 — `MemoryHomePage.test.tsx` — 후보 3개일 때만 확인 대기 띠, 0이면 0건.
- [ ] T015 [US1] `GET /memory`, `api/memory.ts`, `MemoryHomePage.tsx`, `MemoryCategoryCard.tsx`, `KnowledgeCells.tsx` 구현. T011–T014 통과.

## Phase 4 — User Story 2: 카테고리 안 기억 관리 (Priority: P1)

- [ ] T016 [P] [US2] US2.1 — `MemoryCategoryPage.test.tsx` — 머리·요약, 내용·세 출처 꼬리표·세 공개 범위 칩·키보드 넘김 메뉴. 방 필드 단계로 막힌 항목의 쉬운 이유와 방 공개 설정 안내 포함.
- [ ] T017 [P] [US2] US2.2 — `apps/server/test/memory.e2e-spec.ts`·`MemoryCategoryPage.test.tsx` — `숨기기` 뒤 `owner_only`, 다음 미리보기·AI 0건, 숨긴 수 +1, 내용 유지.
- [ ] T018 [P] [US2] US2.3 — `memory.e2e-spec.ts` — `DELETE` 뒤 DB 행 0건, 후보·확인 카드·캐시 무효, 감사 ID·행동·결과만.
- [ ] T019 [P] [US2] US2.4 — `memory.e2e-spec.ts`·`MemoryQueuePage.test.tsx` — 카드 투영 주인 수정 우선, `owner_edited`·출처 변경, 다른 값 `card.update`는 사람 메시지 없이 `memory_card_candidate`에 1건만 생김, 확인 전 값 사본 0건, 조회·수락 시 현재 공개 부분·소유·구성원·만료·버전·숨김·삭제 재검사, 카드 교체·만료·숨김·삭제 뒤 이전 후보 수락 0건, 원본 카드 필드 억제, 이후 다른 카드 값은 다시 후보로만.
- [ ] T020 [P] [US2] US2.5 — `memory.e2e-spec.ts`·`MemoryCategoryPage.test.tsx` — 일괄 숨김이 모든 항목 `owner_only`, 끄기 자동 공유 0건.
- [ ] T021 [P] [US2] US2.6 — `packages/privacy-guard/src/memory.test.ts`·`memory.e2e-spec.ts` — 비구성원·없는 방 거부, 손상 visibility·방 누락·방 필드 단계 막힘은 좁게 해석하고 화면 이유 표시.
- [ ] T022 [US2] `MemoryCategoryPage.tsx`, `MemoryRow.tsx`, 삭제 확인, `PATCH`·`DELETE`·일괄 숨김 구현. T016–T021 통과.

## Phase 5 — User Story 3: 대신 정하는 것 3단계 스위치 (Priority: P1)

- [ ] T023 [P] [US3] US3.1 — `MemoryCategoryPage.test.tsx`·`memory.e2e-spec.ts` — 직접·카드·037·사정 카드 규칙 한 줄 통합, 3단계 기본 `먼저 물어봐요`, 기한·방 범위, 안정된 원천 키 중복 0건.
- [ ] T024 [P] [US3] US3.2 — `memory.e2e-spec.ts`·`MemoryCategoryPage.test.tsx` — `알아서 해요` 즉시 적용 0건, 037 확인 카드의 방·구성원·주제·행동·공개 필드·최종 미리보기 제안 기한=확인 기한·변경 표시, 범위·행동·기한 변경 시 미리보기 재발급, 누락·변조·재전송·만료·구성원 변경 0건.
- [ ] T025 [P] [US3] US3.3 — `memory.e2e-spec.ts`·`MemoryCategoryPage.test.tsx` — 외부 행동 `알아서 해요` 비활성·매번 승인 안내, 허용 목록 밖 `forbidden_auto_action`.
- [ ] T026 [P] [US3] US3.4 — `memory.e2e-spec.ts` — 지난 기한 규칙 실행·집계 제외, `하지 마요` 철회·대기 취소·실행 0건.
- [ ] T027 [P] [US3] US3.5 — `memory.e2e-spec.ts` — `내 모든 방` 자동 확인의 방별 037 권한·구성원 스냅숏·기한, 구성원 변경 시 실행 중지·재확인, 좁히기 즉시 반영, 공개 의도와 037 권한 분리.
- [ ] T028 [P] [US3] US3.6 — `memory.e2e-spec.ts` — 첫 위임 한 건 완료 즉시 소진, 반복 별도 카드 빈 종료일, `actions` 기본 false, 복합 행동 전부 허용 필요, `먼저 물어봐요` 원 질문당 1회·하루 2회 합산·무응답 재촉 금지·개인 사정은 주인에게만·공통 빈칸은 대표 한 명만, 동시 요청·세 번째 질문 차단.
- [ ] T029 [US3] `DecisionSwitch.tsx`, 통합 규칙 투영·변경 API, 037 확인 카드·첫 위임·질문 제한 연결 구현. T023–T028 통과.

## Phase 6 — User Story 4: 말로 알려 주기와 확인 카드 (Priority: P1)

- [ ] T030 [P] [US4] US4.1 — `memory.e2e-spec.ts`·`MemoryNaturalLanguage.test.tsx` — 입력 직후 저장·권한 0건, 확인 카드 문장·기본 나만·먼저 물어봐요·범위·빈 기한·초안 만료·변경 요약.
- [ ] T031 [P] [US4] US4.2 — `memory.e2e-spec.ts` — 확인 기한=최종 미리보기 제안 기한, 변경 시 `preview_changed`·재발급, 한 번만 적용, 거절·만료·재사용·주인/버전 불일치·재전송 0건.
- [ ] T032 [P] [US4] US4.3 — `memory.e2e-spec.ts`·`MemoryNaturalLanguage.test.tsx` — 모호·허용 밖 입력 주인 전용 안내·저장 0건, 방 인용문·AI 출력·`card.update`·타인 발화 근거 불가, 주인 본인의 숨긴 값 겹침 자유문은 모델 호출 전 제외, 다른 구성원의 숨긴 값과 겹친 자유문은 겹치지 않을 때와 같은 결과, 미확인 입력은 서버 규칙 우선.
- [ ] T033 [P] [US4] US4.4 — `memory.e2e-spec.ts` — `그만해` 확인 카드 없이 즉시 철회, 모호한 중지는 관련 규칙 전부 즉시 정지·주인 전용 범위 질문·재개 0건.
- [ ] T034 [US4] `natural-language.service.ts`, 확인 저장소·잠금·단일 소비, 확인 카드 UI 구현. T030–T033 통과.

## Phase 7 — User Story 5: 대화에서 배운 것 확인 대기 (Priority: P1)

- [ ] T035 [P] [US5] US5.1 — `apps/server/test/memory.e2e-spec.ts`·`apps/web/src/pages/MemoryQueuePage.test.tsx` — 대화 후보(utterance) 카드에 조회 시점 원본 메시지의 방 이름·문장 표시, `memory_candidate` 행에 문장 사본 0건, `memory_item` 저장 0건, 주인 외 조회 0건, 카드 충돌 후보가 사람 메시지 FK 경로를 타지 않음.
- [ ] T036 [P] [US5] US5.2 — `memory.e2e-spec.ts`·`MemoryQueuePage.test.tsx` — 대화 후보 `기억해`(utterance 결정) 잠금 아래 원본·작성자=주인·사람 발화·인용 아님·구성원·읽기 권한·버전·만료 재검사, 기본 나만·`대화에서 알게 됨, 확인함` 한 번 생성, 개수·칸 갱신, 성공 짧은 페이드·reduced-motion 즉시.
- [ ] T037 [P] [US5] US5.3 — `memory.e2e-spec.ts` — `이번만` 뒤 영구 기억 0건·후보 삭제, DB·대기열·로그·캐시 문장 사본 0건.
- [ ] T038 [P] [US5] US5.4 — `memory.e2e-spec.ts` — `틀렸어` 뒤 후보 삭제, 원문 없는 30일 억제 표시, 같은 메시지·버전 재제안 0건, 버전 변경·30일 뒤 재후보 가능, 감사 원문 0건.
- [ ] T039 [P] [US5] US5.5 — `memory.e2e-spec.ts` — utterance 후보의 원본 삭제·수정·퇴장·읽기 권한 상실·7일 만료·병렬 확인 경합 시 후보 삭제·`기억해` 0건, 확인 전 모든 경로 문장 사본 0건.
- [ ] T040 [US5] `candidate.service.ts`(대화 후보 참조·버전·재검사·억제)와 별도 `card-candidate.service.ts`(카드 참조·버전·재검사·수락/거절), 분리된 API `/memory/candidates/utterance/:id/decision`·`/memory/candidates/card/:id/decision`, 입력 필터, `MemoryQueuePage.tsx`의 두 출처 카드, 차분한 성공 반응 구현. T019·T035–T039 통과.

## Phase 8 — User Story 6: 이 방에서 보이는 나 미리보기 (Priority: P1)

- [ ] T041 [P] [US6] US6.1 — `apps/server/test/memory-privacy.e2e-spec.ts`·`apps/web/src/pages/MemoryPreviewPage.test.tsx` — 공개 의도∩방 필드 단계 항목만 카드, 나만·필드 막힘 감시 문자열 응답·헤더·로그 0건, 숨긴 개수만.
- [ ] T042 [P] [US6] US6.2 — `MemoryPreviewPage.test.tsx` — 서버 문구, `다들에 알려 준 것만 보여요`, 외부 비서 자체 기억 0건, 과장 표현 0건.
- [ ] T043 [P] [US6] US6.3 — `memory-privacy.e2e-spec.ts` — A 방 전용·`내 모든 방` 두 항목의 B 방 합류, A 방 탈퇴·재가입, 방 0개, 다른 주인 같은 방 자료 제외를 각각의 기대 집합으로 검증한다.
- [ ] T044 [P] [US6] US6.4 — `packages/privacy-guard/src/memory.test.ts`·`memory-privacy.e2e-spec.ts` — `food=none` 기본 숨김·`preferences` 허용, `time=availability` 세부 문장 제외·`details` 포함, `location=station` 주소·자유 문장 제외, 분리 불가·새 분야 기본 `none` 제외·`shared` 포함.
- [ ] T045 [P] [US6] US6.5 — `memory-privacy.e2e-spec.ts` — 퇴장·방 삭제 뒤 0건, 미리보기 기대 집합과 AI 기대 집합을 각각 별도 검증(같은 `visibleMemoryForRoom` 사용), AI 입력에 출처·숨긴 수·공개 라벨·아는 정도 0건, 숨긴 값·다른 방·카드 비공개·규칙·후보 0건.
- [ ] T046 [US6] `preview.service.ts`, 미리보기 API, `MemoryPreviewPage.tsx` 구현. T041–T045 통과.

## Phase 9 — User Story 7: 상태와 첫 채우기 (Priority: P1)

- [ ] T047 [P] [US7] US7.1 — `apps/web/src/pages/MemoryStates.test.tsx` — 빈 문구, 빠른 선택 칩 3개, 직접 입력 보조, 칩 저장 기본 `owner_only`.
- [ ] T048 [P] [US7] US7.2 — `MemoryStates.test.tsx` — 로딩 펠트 뼈대, `role="status"`, 중복 저장·삭제 비활성, 레이아웃 안정.
- [ ] T049 [P] [US7] US7.3 — `MemoryStates.test.tsx` — 오류 문구, `role="alert"`, 다시 시도 성공 복구.
- [ ] T050 [P] [US7] US7.4 — `MemoryStates.test.tsx` — 성공 짧은 페이드·반동 0건, reduced-motion 즉시, `aria-live="polite"` 알림.
- [ ] T051 [US7] `MemoryEmptyState.tsx`, `MemoryFeltSkeleton.tsx`, 오류·성공 상태·접근성 이름 구현. T047–T050 통과.

## Phase 10 — User Story 8: 비공개·즉시 지우기·감사 (Priority: P1)

- [ ] T052 [P] [US8] US8.1 — `packages/privacy-guard/src/memory.test.ts`·`memory-privacy.e2e-spec.ts` — 새 항목·규칙·후보 기본 `owner_only`, 손상 공개 의도·방·필드 단계·후보 상태가 더 좁게 닫힘.
- [ ] T053 [P] [US8] US8.2 — `memory-privacy.e2e-spec.ts` — 나만 기억·카드 비공개·규칙·다른 구성원 숨긴 값·후보 감시 문자열이 방 응답·소켓·미리보기·즉시 답/연결 비서/다른 방 AI 입력·039 프롬프트·운영 로그 0건, 주인 인증 응답에만 자기 값.
- [ ] T054 [P] [US8] US8.3 — `memory-privacy.e2e-spec.ts` — 연결 AI 읽기·즉시 답·후보 추출·요약·묶음·수정 후 승인 각각에서 호출 전·저장/소켓 직전 재검사, 주인 화면의 직접 입력·비공개 규칙과 겹친 주인 본인의 숨긴 값 모델 호출 전 제외, 방 사람들의 말은 숨긴 값과 겹쳐도 유지(039 FR-011), 다른 구성원 숨긴 값 표식, 생성 중 숨김·철회 시 저장·전송 0건, 출력 차단·보류·승인 불가.
- [ ] T055 [P] [US8] US8.4 — `memory.e2e-spec.ts` — 모든 변경·결정·확인·공개 의도 변경 감사 및 운영 로그에 ID·행동·결과·시각만, 필드 이름·카테고리·원문·값 0건, 30일 정리, 주인 삭제·계정 삭제.
- [ ] T056 [P] [US8] US8.5 — `memory.e2e-spec.ts` — 지우기 뒤 DB·캐시·확인 카드·다음 AI 입력 0건, 지운 항목 재생성 확인 실패, 복구 사본 0건.
- [ ] T057 [P] [US8] US8.6 — `memory-privacy.e2e-spec.ts` — A 방 카드 투영을 숨김·수정·삭제한 뒤 카드 교체·공개 단계 축소·만료·B 방 전환·늦은 A 응답에서 원래 방 원천 필드가 선택대로 숨김·대체·삭제, B 방 A 카드 필드 0건, 미리보기·AI 기대 집합 각각 검증, 늦은 응답 게시 직전 차단.
- [ ] T058 [US8] 누락된 감사·정리·출력 금지 값·입력 검사·재검사·지우기 트랜잭션·카드 조정·캐시 무효화 구현. T052–T057 통과.

## Phase 11 — User Story 9: 서버 계산 아는 정도 (Priority: P1)

- [ ] T059 [P] [US9] US9.1 — `knowledge-level.spec.ts`·`memory.e2e-spec.ts` — 확인 항목+활성 규칙, 후보·거절·만료·철회·삭제 제외, 나만 항목 포함·값 미전송, 안정된 키 카드 중복 1회.
- [x] T060 [P] [US9] US9.2 — `knowledge-level.spec.ts` — 경계값 0·1·2·3·4·5·6·7·8·9·20과 이름 표.
- [ ] T061 [P] [US9] US9.3 — `MemoryHomePage.test.tsx`·`memory.e2e-spec.ts` — 서버 칸·이름·개수 그대로, 단순 5칸만·퍼센트/그래프/바느질 0건, 데이터 변경 뒤 재계산.
- [ ] T062 [P] [US9] US9.4 — `memory.e2e-spec.ts`·`MemoryCategoryPage.test.tsx` — 활성 규칙 요약, 없을 때 문구, 요약이 다른 구성원·AI에 0건.
- [ ] T063 [US9] `knowledge-level.ts`·카테고리 요약·홈/카테고리 연결 구현. T059–T062 통과.

## Phase 12 — User Story 10: 깔끔한 화면·접근성·문구·차분한 모션 (Priority: P1)

- [ ] T064 [P] [US10] US10.1 — `apps/web/src/pages/MemoryDesign.test.tsx` — 크림·패치·라즈베리 10% 이내 사용처(대신 정하는 것 강조·확인 버튼·채워진 5칸), Gaegu 700·Noto Sans KR·4단계 이내·8pt, 몸통·카드·목록·입력·확인 카드 바느질/뉴모피즘/글래스/blur 0건, 바느질은 하단 탭 바에만.
- [ ] T065 [P] [US10] US10.2 — `apps/web/src/pages/MemoryAccessibility.test.tsx` — 44px·16px·4.5:1·키보드 포커스·WAI-ARIA 이름·그림자만 상태 구분 0건, 글자 없는 채팅·모인·사람 아이콘 탭 접근성 이름, 320/390/1280 가로 넘침 0.
- [ ] T066 [P] [US10] US10.3 — `MemoryAccessibility.test.tsx`·`MemoryStates.test.tsx` — 오류·빈 화면 포함 이모지·개발 용어·`대리인`·불안 표현·과장 약속 0건, 쉬운 한국어·`모인`·`연결한 비서`, 버튼·메뉴·탭·오류·빈 상태 접근성 이름 검사.
- [ ] T067 [P] [US10] US10.4 — `MemoryDesign.test.tsx` — 기본 모션에 스쿼시·스프링·반동·튀기기·바늘 애니메이션 0건과 짧은 페이드만, reduced-motion 즉시 반영·동일 결과.
- [ ] T068 [US10] 펠트 토큰·공용 클래스를 기억장 화면에 적용하되 본문 장식 제거, 깔끔한 표면·차분한 모션·문구·접근성 다듬기. T064–T067 통과.

## Phase 13 — 마무리

- [ ] T069 `apps/web/src/router.tsx`, 기존 `MentionHandoff.tsx`·`AccountSettingsPage.tsx`·023·028 링크, 라우트 중첩 — `/settings/agents` 기억장 홈, `/settings/agents/connect` 연결 관리, 카테고리·대기열·미리보기 하위 경로, 직접 진입·뒤로 가기·하위 화면 가운데 탭 활성(#167 접두사 판정 재사용) 회귀 테스트. 탭 컴포넌트·아이콘은 수정하지 않는다.
- [ ] T070 전체 통합 — `pnpm --filter @dadeul/privacy-guard test`, `pnpm --filter @dadeul/server test`, `pnpm --filter @dadeul/web test`에서 SC-001–SC-007을 확인한다.
- [ ] T071 루트 검증 — `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter @dadeul/server db:check`와 320·390·1280 기억장 화면 캡처·reduced-motion 확인을 구현 PR에 첨부한다.
- [ ] T072 명세·구현 대조 — US1.1–US10.4와 tasks의 테스트 경로·근거를 대조하고 증거 없는 항목은 완료로 표시하지 않는다. 사정 카드 명세 PR #195(이슈 #192, 번호 재정 중)·#177·#167 상태에 따라 이름·경로를 맞춘다.

## Phase 14 — `건강과 주의` 분류 보류 (2026-12-24, FR-019, #291)

- [x] T073 [P] US2.7·US5.6 — `apps/server/test/memory-book.e2e-spec.ts` — 생성·수정 400, 행 수와 내용 불변, 저장된 `health`의 보기·삭제, 빈 `health`는 홈에서 제외, `health` 후보 `기억해` 410과 저장 0건.
- [x] T074 `apps/server/src/memory/memory.controller.ts`·`memory.service.ts` — 생성·수정·후보 거부와 홈 제외 구현. T073 통과.
- [x] T075 [P] US2.7 — `apps/web/src/pages/MemoryBookPage.test.tsx` — `health` 화면에 입력란·`수정` 없음, `지우기` 동작.
- [x] T076 `apps/web/src/pages/MemoryBookPage.tsx` — 읽기·삭제 전용 화면 구현. T075 통과, 390px 캡처.

## Phase 15 — User Story 11 방을 골라 공유한 기억을 내 AI가 읽기 (2026-12-25, FR-020·FR-021)

041의 PR 1(T056–T066)이 병합된 뒤 시작한다. 테스트를 먼저 쓰고 실패를 확인한다.

- [x] T077 [P] [US11] US11.2, US11.3, US11.4 — `packages/privacy-guard/src/memory.test.ts` — 공유한 방과 단계의 교집합, `places`와 `health` 제외, 손상 값과 다른 방, 다른 주인의 기억이 0건인지 검사한다.
- [x] T078 [P] [US11] US11.6, US11.7 — `packages/privacy-guard/src/hidden-output.test.ts`와 `apps/server/test/memory-sharing.e2e-spec.ts` — 공유한 방의 통과, 다른 방과 숨긴 뒤의 차단(`room.post`와 `request.create` 제목), 끈 서버의 차단을 검사한다.
- [x] T079 [P] [US11] US11.1, US11.3, US11.8 — `apps/server/test/memory-sharing.e2e-spec.ts` — 공유와 숨기기, 새 기억과 후보의 기본 나만, 분류와 방의 거부, 읽기 전용에서 공유 거부와 숨기기 허용을 검사한다.
- [x] T080 [P] [US11] US11.4 — `apps/server/test/memory-sharing.e2e-spec.ts` — `context.read`에 허용된 기억의 분류와 내용만 있고 나만 기억, 후보, 다른 방, 다른 구성원의 감시 문자열이 0건인지 검사한다.
- [x] T081 [P] [US11] US11.5 — `apps/server/test/memory-sharing.e2e-spec.ts` — 숨기기, 지우기, 단계 축소, 퇴장, 방 삭제, 재가입 뒤의 읽기를 검사한다.
- [x] T082 [P] [US11] US11.7 — `apps/server/test/owner-context-off.e2e-spec.ts` — 끈 서버의 기억 API, 공개 설정 API의 응답과 거부가 041 T056의 스냅숏과 같은지 검사한다.
- [x] T083 [P] [US11] US11.1, US11.2, US11.3, US11.7, US11.8 — `apps/web/src/pages/MemoryBookPage.test.tsx`와 `apps/web/src/pages/RoomPrivacySettingsPage.test.tsx` — 방 고르기와 안내, 방 이름 칩, 막힌 이유와 설정 링크, 공유할 수 없는 분류, 새 단계 네 개, 끈 서버와 읽기 전용 화면을 검사한다.
- [x] T084 [US11] `apps/server/prisma/schema.prisma`와 새 마이그레이션, `apps/server/src/memory/`, `apps/server/src/privacy/`, `packages/privacy-guard/src/hidden-output.ts`를 구현한다. T077–T082 통과.
- [x] T085 [US11] `apps/web/src/pages/MemoryBookPage.tsx`와 `apps/web/src/pages/RoomPrivacySettingsPage.tsx`를 구현한다. T083 통과.
- [x] T086 [US11] 390px과 1280px에서 합성 데이터로 공유, 막힘, 숨기기를 확인하고 구현 PR에 캡처한다.

## 의존성과 실행 순서

- T001–T005 준비·아는 정도 함수가 Phase 2 기반이다. T003 스키마가 T006–T009의 선행 조건이다.
- T009 서버 API와 T015 홈 뒤 각 사용자 이야기를 독립 검증한다. T022·T029·T034·T040·T046·T051은 서로 다른 화면·서비스 파일이라 병렬 실행할 수 있다.
- T052–T058 개인정보 검증은 T017·T021·T041–T045와 함께 통과해야 한다. T068 디자인·접근성과 T069 라우트 연결은 화면 구현 뒤 진행한다.
- T071 전체 검증과 T072 대조는 모든 이야기 뒤에 한다.

## 구현 전략

1. P1 기반(개인정보 필터·방 필드 단계·공개 의도·스키마·아는 정도)을 먼저 테스트로 고정한다. 숨긴 값이 AI 입력·미리보기·로그에 0건이고 호출 전·게시 직전 재검사가 통과하지 못하면 다음으로 넘어가지 않는다.
2. 홈·카테고리·결정 규칙·말로 확인을 구현해 기억장 한 바퀴를 완성하고, 이어서 후보(원문 참조만)·미리보기·상태·디자인을 더한다.
3. 각 단계는 해당 사용자 이야기 자동 테스트와 개인정보 허용·차단 테스트가 통과할 때만 완료로 표시한다.
4. 구현 전에 사정 카드 명세 PR [#195](https://github.com/JetProc/dadeul/pull/195)(이슈 #192, 번호 재정 중)와 #177·#167 펠트 시스템·디자인 갱신 병합 상태를 확인해 저장 이름과 경로를 맞춘다.
