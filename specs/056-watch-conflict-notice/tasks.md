# 작업 — 지켜보기 방에서 내 사정과 부딪히는 말 알리기

**Input**: `/specs/056-watch-conflict-notice/`의 spec.md, plan.md, contracts/api.md

## Phase 1 — 공통 규칙

- [ ] T001 [P] US2.1, US2.2, US4.1 — packages/privacy-guard/src/watch-conflict.test.ts — R1, R2, R3의 "어려워요."만 종류를 돌려주고 가능, 확인 필요, 판정 불가는 `null`인지, 공개와 비공개 카드의 결과가 같은지, 카드 값이 결과에 없는지, 같은 질문을 가리는지 검사한다.
- [ ] T002 packages/privacy-guard/src/watch-conflict.ts를 만든다.
- [ ] T003 apps/server/prisma에 `agent_room_bindings.watch_enabled`와 `watch_notices`를 더하고 packages/room-protocol에 응답과 이벤트 스키마를 정의한다.

## Phase 2 — User Story 1 방마다 켜고 끄기

- [ ] T004 [P] [US1] US1.1–US1.5 — apps/server/test/watch-notice.e2e-spec.ts — 기본 꺼짐, 한 방에서만 켜짐, 켤 수 없는 세 경우와 저장 값 유지, 범위 축소와 방장 금지 뒤 새 알림과 조회 0건, 다른 구성원의 방 정보와 AI 도구 응답에 설정이 없는지 검사한다.
- [ ] T005 [P] [US1] US1.2, US1.3, US1.4 — apps/web/src/features/watch/WatchSetting.test.tsx — 켜고 끄기, 막힌 이유, 쉬는 중 안내, 저장 실패 때 이전 값 유지를 검사한다.
- [ ] T006 [US1] 설정 API와 '이 방의 공개 설정'의 지켜보기 설정을 만든다.

## Phase 3 — User Story 2 부딪히면 나에게만 알리기

- [ ] T007 [P] [US2] US2.1, US2.2, US2.4, US2.5, US2.6 — apps/server/test/watch-notice.e2e-spec.ts — 세 형식의 알림, 알리지 않는 말, 외부 AI와 검사와 푸시 호출 0건, 카드 수정과 만료 뒤 조회 0건, 두 주인의 알림 분리를 검사한다. 응답과 `watch_notices` 행에 카드 값과 말의 사본이 없는지도 본다.
- [ ] T008 [P] [US2] US2.3 — apps/web/src/features/review/WatchNoticeCard.test.tsx, apps/web/src/features/review/RoomReview.test.tsx — 확인 화면의 방 이름, 말, 이유, 기한과 방 안 띠, 첫 화면 개수를 검사하고 띠에 말과 이유가 없는지 본다.
- [ ] T009 [US2] 응답 뒤 판정하는 서비스, 조회 API, 주인 전용 이벤트, 052 화면의 알림 항목을 만든다.

## Phase 4 — User Story 3 다른 사람에게 단서를 남기지 않기

- [ ] T010 [P] [US3] US3.1, US3.3, US3.4 — apps/server/test/watch-notice-privacy.e2e-spec.ts — 부딪힘, 부딪히지 않음, 꺼짐, 카드 없음에서 보낸 사람의 응답, 다른 구성원의 이벤트 순서, 이력이 같은지 검사한다. 다른 구성원과 주인의 AI가 조회, 지우기, 방 읽기, 이벤트로 알림을 알 수 없고 로그에 단서가 없는지 본다.
- [ ] T011 [P] [US3] US3.2 — apps/server/test/watch-notice-privacy.e2e-spec.ts — 허용 기록 행을 다른 트랜잭션이 잠가 판정을 멈춘 상태와 판정이 실패하는 상태에서 이어지는 글의 응답과 전송이 끝나는지 검사한다. 시간 측정값이 아니라 완료 순서로 확인한다.

## Phase 5 — User Story 4 너무 자주 알리지 않기

- [ ] T012 [P] [US4] US4.1–US4.3 — apps/server/test/watch-notice.e2e-spec.ts — 시계를 고정해 같은 질문, 확인한 뒤의 같은 질문, 네 번째 질문, 24시간 경계, 다른 방, 동시에 온 두 말, 같은 메시지 재처리를 검사한다.
- [ ] T013 [US4] 허용 기록 행 잠금 안에서 횟수와 같은 질문을 확인한다.

## Phase 6 — User Story 5 확인하거나 그대로 두기

- [ ] T014 [P] [US5] US5.1–US5.3 — apps/server/test/watch-notice.e2e-spec.ts — 확인한 알림의 조회 제외와 다른 기기 갱신, 그대로 둔 알림의 재알림 0건, 24시간 뒤 조회 제외와 정리, 방의 변화 0건을 검사한다.
- [ ] T015 [P] [US5] US5.1 — apps/web/src/features/review/WatchNoticeCard.test.tsx — "확인했어요" 뒤 목록과 개수에서 빠지는지, "대화 보기"가 그 방만 여는지, 이미 사라진 알림의 안내를 검사한다.
- [ ] T016 [US5] 확인 API와 1시간마다의 정리를 만든다.

## Phase 7 — User Story 6 끄기, 퇴장, 연결 해제

- [ ] T017 [P] [US6] US6.1–US6.3 — apps/server/test/watch-notice.e2e-spec.ts — 끄기, 퇴장, 허용 해제, 연결 해제, 다른 AI로 교체, 탈퇴, 방 삭제 뒤 설정과 알림 0건과 다시 시작할 때 꺼짐, 판정과 끄기의 동시 처리, 자연 만료 때 새 알림 0건과 끄기와 확인 허용, 갱신 뒤 설정 유지를 검사한다.
- [ ] T018 [P] [US6] US6.3 — apps/web/src/features/watch/WatchSetting.test.tsx — 읽기 전용에서 끄기만 되는지 검사한다.
- [ ] T019 [P] [US6] US6.4 — apps/server/src/chat/account-deletion-restore.spec.ts — 켠 설정과 알림이 든 합성 백업을 복구한 뒤 켜진 설정과 알림이 0건인지 검사한다.
- [ ] T020 [US6] 끄기의 알림 삭제와 deploy/restore.sh의 초기화를 만들고 deploy/README.md에 적는다.

## Phase 8 — 마무리

- [ ] T021 390px과 1280px에서 합성 데이터로 설정, 확인 화면, 방 안 띠를 수동 확인하고 docs/ui/screenshots/056-watch-conflict-notice/에 캡처한다. 다른 구성원의 같은 방 화면도 함께 확인한다.
- [ ] T022 pnpm lint, pnpm typecheck, DB를 포함한 pnpm test를 실행하고 구현 PR에 결과를 적는다.
- [ ] T023 처리방침(apps/web/src/pages/DirectoryPolicyPage.tsx)에 spec.md의 "처리방침에 더할 문장"을 넣는 PR을 따로 낸다. 주인이 문장을 승인하기 전에는 병합하지 않고, 이 기능을 배포하기 전에 반영한다.

## 의존성과 실행 순서

이 명세와 055 구현(#313)이 병합된 뒤 시작한다. T001–T003을 마치고 US1, US2, US3, US4, US5, US6 순서로 진행한다. 구현은 PR 하나로 낸다.
