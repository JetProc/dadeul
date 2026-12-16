# 작업 — 웹 채팅 화면과 방 서버 연결

**Input**: [명세](./spec.md)와 [헌법 점검을 통과한 계획](./plan.md)

명세 병합 뒤 진행한다. 각 여정은 Vitest로 먼저 실패를 확인하고 구현 뒤 통과 근거를 남긴다. 실행하지 않은 테스트와 건너뛴 테스트는 완료로 표시하지 않는다.

## Phase 1 — 준비

- [x] T001 `specs/009-web-chat-integration/`을 CONTRIBUTING.md의 사전 검사로 확인하고 002·003·008의 기존 테스트 결과와 `packages/room-protocol/src/chat.ts`를 대조한다.

## Phase 2 — 공통 선행 작업

- [x] T002 `apps/web/src/test/fetch-mock.ts`와 `apps/web/src/test/chat-socket.ts`에 합성 계정 두 개, 공통 방과 단독 방, 지연 가능한 조회·ack, ready·수신·해제 횟수를 제공하는 테스트 대역을 준비한다.
- [x] T003 `apps/web/src/api/room-api.ts`, `types.ts`, `mock-api.ts`에서 퇴장과 준비 상태, 미제공 메타데이터를 표현하고 기존 008 픽스처 검증을 유지한다.

## Phase 3 — User Story 1 내 방과 대화 읽기 (Priority: P1)

**목표와 독립 검증** — 미리 채운 두 방에서 로그인과 읽기만으로 FR-001·002를 확인한다.

### 자동 테스트

- [x] T004 [P] [US1] US1.1 — `apps/web/src/pages/RoomLayout.test.tsx` — 미인증·이름 미설정 시 방 요청과 소켓 0회, 설정 후 브라우저 쿠키와 셸 토큰으로 각각 본인만 조회한다.
- [x] T005 [P] [US1] US1.2 — `apps/web/src/pages/ChatListPage.test.tsx` — 참여 방만 서버 순서대로 표시하고 null 미리보기, 조회 도중 새 글과 목록 단독 수신 후 순서·시각·인원 갱신을 검증한다.
- [x] T006 [P] [US1] US1.3 — `apps/web/src/api/live-room-api.test.ts` — 실제 상세와 내역을 변환해 본인·타인·서버와 대리인·에이전트 유형, 누락 이름을 구분하고 이메일·초대 코드·가상 배지·카드가 없음을 검증한다.
- [x] T007 [US1] US1.4 — `apps/web/src/pages/ChatState.test.tsx` — 목록과 내역 각각 지연, 빈 성공, 5xx와 재시도를 구분한다. 수신이 먼저 와도 조회 실패를 숨기지 않고 목 데이터가 보이지 않는다.
- [x] T008 [US1] US1.5 — `apps/web/src/pages/ChatState.test.tsx` — 없는 방과 비구성원 403에서 안내가 같고 기존 본문·입력창이 없으며 목록 복귀가 가능하다.

### 구현

- [x] T009 [US1] `apps/web/src/api/live-room-api.ts`에서 room-server.ts를 감싸고 `apps/web/src/pages/RoomLayout.tsx`에 인증별로 주입한다. `apps/web/src/components/RequireAuth.tsx`에서 인증 조회 실패를 구분한다.
- [x] T010 [US1] `apps/web/src/api/chat-socket.ts`와 `hooks.ts`에 세션별 키, 준비 상태, 목록 갱신과 방 상세 권한 확인을 연결한다.
- [x] T011 [US1] `apps/web/src/pages/ChatListPage.tsx`와 `ChatRoomPage.tsx`에서 미제공 정보와 조회 상태를 구분하고 `apps/web/src/components/MessageRow.tsx`에서 답변자를 표시한다. T004–T008과 기존 화면 검사를 실행한다.

## Phase 4 — User Story 2 같은 방에서 대화 이어가기 (Priority: P1)

**목표와 독립 검증** — 공통 방에 두 세션을 연결해 FR-003과 SC-002를 확인한다.

### 자동 테스트

- [x] T012 [P] [US2] US2.1 — `apps/web/src/pages/TwoUsers.test.tsx` — 독립된 두 화면에서 전송 후 양쪽에 같은 ID가 한 번씩 보이고 저장 확인 뒤에만 초안이 사라지며 재입장해도 유지된다.
- [x] T013 [P] [US2] US2.2 — `apps/web/src/api/chat-sync.test.ts` — ready 전후, 늦은 내역, ack와 수신 순서를 뒤집어도 ID별 한 건이다. 같은 본문의 다른 ID와 같은 시각의 정렬도 확인한다.
- [x] T014 [US2] US2.3 — `apps/web/src/api/chat-sync.test.ts` — 연결 중단 중 전송 0회, 51건 복구와 새 수신 경합, 빈 방, 이미 준비된 연결, 반복 재접속, 커서 정체·실패 후 재시도에서 누락과 중복이 없다.
- [x] T015 [P] [US2] US2.4 — `apps/web/src/components/Composer.integration.test.tsx` — 공백과 2,001자 차단, 2,000자 허용, 연속 제출 1회, invalid_input·internal·10초 시간 초과 시 초안 보존과 자동 재전송 0회를 확인한다.

### 구현

- [x] T016 [US2] `apps/web/src/api/chat-sync.ts`와 `hooks.ts`에 내역·수신·ack 병합, 준비 후 재조회, before 기반 복구와 오류 재시도를 구현한다.
- [x] T017 [US2] `apps/web/src/components/Composer.tsx`와 `apps/web/src/pages/ChatRoomPage.tsx`에 전송 조건, 초안과 결과 미확인 안내를 연결하고 T012–T015를 실행한다.

## Phase 5 — User Story 3 방과 계정 전환 (Priority: P1)

**목표와 독립 검증** — 지연시킨 응답을 방과 계정 전환 뒤 전달해 FR-004와 SC-003을 확인한다.

### 자동 테스트

- [x] T018 [P] [US3] US3.1 — `apps/web/src/pages/RoomNavigation.test.tsx` — 이동 시 leave 호출 0회, 이전 방 리스너·초안·내역 제거, 재진입 시 수신 1회와 늦은 ack 무시를 검증한다.
- [x] T019 [P] [US3] US3.2 — `apps/web/src/pages/LeaveRoom.test.tsx` — 204, 다른 기기 퇴장 후 포커스 복귀, forbidden·not_found에서 목록 행과 캐시가 사라지고 지연 이벤트로 되살아나지 않는다.
- [x] T020 [US3] US3.3 — `apps/web/src/pages/LeaveRoom.test.tsx` — 취소 시 요청 0회, 실패 후 재확인에서 구성원이면 재시도, 비구성원이면 접근 차단을 검증한다.
- [x] T021 [P] [US3] US3.4 — `apps/web/src/api/chat-session.test.tsx` — 로그아웃 성공·401·서버 강제 종료 후 만료 확인 시 이전 소켓과 캐시를 제거한다. 계정 교체 뒤 늦은 응답·401을 무시하고 로그아웃 503에는 재시도할 수 있다.

### 구현

- [x] T022 [US3] `apps/web/src/pages/ChatRoomPage.tsx`와 `apps/web/src/api/hooks.ts`에 퇴장 확인, 재검증, 방별 구독 해제와 세대 폐기를 적용한다.
- [x] T023 [US3] `apps/web/src/api/auth.ts`, `chat-socket.ts`와 `apps/web/src/pages/RoomLayout.tsx`에서 계정 전환·만료 정리와 일시 실패 재시도를 연결하고 T018–T021을 실행한다.

## Phase 6 — 마무리

- [x] T024 `apps/server/test/chat.e2e-spec.ts`의 실제 DB 테스트를 대조하고 부족한 검증을 보완한다. 두 사용자로 참여 전 차단, 참여 후 같은 ID 수신, 재접속 내역, 퇴장 뒤 읽기·쓰기·수신 차단을 DB가 있는 환경에서 실행한다.
- [ ] T025 `apps/web`에서 실제 서버와 독립 세션 두 개로 공통 방을 열고 한쪽 연결을 끊은 뒤 다른 쪽에서 51건을 보낸다. 복구 후 양쪽 순서·개수와 퇴장·재로그인을 확인한다. 브라우저와 셸에서 FR-005의 키보드·초점·상태 읽기·대비·안전 여백을 확인하고 합성 데이터 스크린샷을 첨부한다.
  - 진행 기록: 실제 서버, PostgreSQL과 독립 브라우저 세션 두 개로 51건 복구, 퇴장, 다른 기기 퇴장 감지와 재로그인을 확인했다. 네이티브 셸 확인과 스크린샷 첨부는 남았다.
- [x] T026 루트에서 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 실행한다. `specs/009-web-chat-integration/spec.md`의 모든 ID와 실행 결과를 대조하고 구현 PR에 보안 점검과 검증 범위를 기록한다.
- [x] T027 T025 브라우저 점검에서 찾은 FR-005 결함 5건을 고친다. 내 말풍선은 배경 `#f2694a`를 그대로 두고 같은 색조의 거의 검정 글자색 `#300c03`(5.85:1)으로, 목록 아바타는 브랜드 색상과 채도를 유지한 채 명도만 낮춘 `#bc472c`(4.53:1)로 4.5:1을 맞추고, 목록 링크 focus-visible 윤곽선, 나가기 alertdialog의 aria-modal·포커스 이동·Tab 순환·Esc 닫기, 방 화면 main 랜드마크를 추가한다. `apps/web/src/pages/Accessibility.test.tsx`에 결함별 회귀 테스트를 둔다. 실기기 안전 여백·소프트 키보드와 VoiceOver·TalkBack 낭독 확인은 T025에 남긴다.

## 의존성과 실행 순서

T001 → T002–T003 → US1 → US2 → US3 → T024–T027 순이다. 여정 안에서 [P] 테스트는 서로 다른 파일이므로 함께 작성할 수 있다. 같은 파일의 후속 테스트는 순서대로 작성한다.

## 구현 전략

읽기부터 검증한 뒤 실시간 전송과 격리 검증을 쌓는다. 각 여정의 자동 테스트와 앞선 여정의 회귀 검사가 통과해야 다음으로 넘어간다. 세 여정이 모두 통과하기 전에는 실제 사용자에게 배포하지 않는다.
