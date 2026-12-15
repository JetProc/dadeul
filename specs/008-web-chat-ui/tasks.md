# 작업 — 웹 채팅 목록과 채팅방

**입력** — [spec.md](./spec.md), [plan.md](./plan.md) 및 [PR #22](https://github.com/JetProc/dadeul/pull/22)의 `e0a188f`.

## 구현 근거

- [x] T001 `apps/web/src/App.tsx`의 구현을 계획 범위와 대조한다. 체크한 항목은 인용한 커밋에만 해당한다.

## 수용 테스트

### 사용자 이야기 1

- [x] T002 [US1] US1.1 — apps/web/src/pages/ChatListPage.test.tsx — 목록과 빈 상태를 확인한다.

- [x] T003 [US1] US1.2 — apps/web/src/pages/ChatRoomPage.test.tsx — 헤더, 관찰 표시줄과 알 수 없는 ID를 확인한다.

### 사용자 이야기 2

- [x] T004 [US2] US2.1 — apps/web/src/pages/ChatRoomPage.test.tsx 및 apps/web/src/components/Avatar.test.tsx — 발신자, 배지와 칩 표시를 확인한다.

- [x] T005 [US2] US2.2 — apps/web/src/pages/ChatRoomPage.test.tsx — 제안, 전송, 빈 입력과 모의 전달을 검증한다.

### 사용자 이야기 3

- [x] T006 [US3] US3.1 — apps/web/src/components/CandidateVoteCard.test.tsx 및 apps/web/src/pages/ChatRoomPage.test.tsx — 가능 여부, 콜백과 확정을 확인한다.

## 남은 작업과 의존성

- [ ] T007 apps/web/src/components/MessageRow.tsx에 주인·서비스와 함께 대리인과 에이전트를 한국어로 표시한다. 후속 설명이 없어도 표시 문구와 접근성 이름을 테스트한다.
- [ ] T008 apps/web/src/App.tsx의 모의 구현을 #23과 #26으로 교체한다. apps/web/src/api/에서 실제 구독, 캐시 격리, 로그아웃과 퇴장을 검증한다.
- [ ] T009 후보 확정을 연결하고 주인이 명시적으로 조작하는 승인 카드를 추가하며 apps/web/src/components/의 공개 규칙 링크를 #8 설정으로 교체한다. 거부와 미실행 테스트를 추가한다.
- [ ] T010 apps/web/src/pages/에서 모바일·데스크톱의 WCAG AA, 키보드, 대상 크기와 안전 영역을 검증한다. 브라우저와 셸 자동화를 추가하고 v4 화면을 캡처한다.

### 사용자 이야기 4 — 미충족 수용 조건

- [ ] T011 [US4] US4.1 — apps/web/src/pages/ChatRoomPage.test.tsx — 데이터 속성과 별개로 눈에 보이는 표시와 접근성 이름을 검증한다.

인용한 커밋에서 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 실행한다. 새 구현에 앞서 관련 명세를 병합한다.
