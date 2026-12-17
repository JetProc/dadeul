# 작업 — 메신저 홈·채팅방·내 정보 화면 구성

## Phase 1 — 준비

- [x] T001 `specs/033-messenger-shell/tasks.md`의 수용 시나리오 ID를 테스트에 연결하고 390×320 기준선을 캡처한다.

## Phase 2 — 자동 테스트

- [x] T002 [P] [US1] `apps/web/src/pages/ChatListPage.test.tsx` — 홈 헤더의 모인 마크·`채팅`·`방 만들기`/`코드로 참여` 버튼, 로그아웃 부재, 방 행의 이름·미리보기·시각·멤버/AI 메타, 긴 이름 320px 넘침 없음, 안읽음 배지 없음, 하단 탭 `채팅`/`내 AI 연결`/`내 정보`와 `aria-current` 확인.
- [x] T003 [P] [US1] `apps/web/src/pages/ChatListPage.test.tsx` — `formatActivity`의 오늘 시각·`어제`·올해 `M월 D일`·이전 해 `YYYY. M. D.` 표시 확인.
- [x] T004 [P] [US2] `apps/web/src/pages/ChatRoomPage.test.tsx` — 한 줄 방 헤더의 뒤로가기·제목/인원·모인·메뉴, 인원 표시로 참가자 목록 열기, 메뉴의 초대하기/공개 설정/나가기와 바깥 클릭·ESC 닫힘 확인.
- [x] T005 [P] [US2] `apps/web/src/pages/RoomEntry.test.tsx`, `LeaveRoom.test.tsx`, `Accessibility.test.tsx` — 메뉴를 연 뒤 초대 패널·나가기 확인·포커스 트랩·트리거 복귀·ESC 동작 확인.
- [x] T006 [P] [US2] `apps/web/src/components/Mentions.test.tsx` — 입력 필드 안 멘션 버튼과 입력창의 320px 폭, 멘션 시트/인라인 후보·칩·전송 회귀 확인.
- [x] T007 [P] [US3] `apps/web/src/pages/AccountSettingsPage.test.tsx` — 프로필 카드, 계정 연결, 로그아웃(계정 탈퇴 위), 계정 탈퇴 순서, 로그아웃 `/sign-out` 이동, 뒤로가기 링크 부재, 320px 치수 확인.
- [x] T008 [P] [US3] `apps/web/src/pages/AgentConnectionsPage.test.tsx` — `내 AI 연결` 탭 루트의 뒤로가기 링크 부재와 기존 연결/프로필 동작 회귀 확인.

## Phase 3 — 구현

- [x] T009 [US1] `apps/web/src/pages/ChatListPage.tsx` — 모인 마크 + 제목 헤더, 아이콘 방 만들기/코드로 참여 버튼, 로그아웃 제거, 방 행 위계(아바타·이름·미리보기·시각·메타), `formatActivity` 어제/연도 형식, 빈/로딩/오류 상태 유지.
- [x] T010 [US1] `apps/web/src/components/AppTabs.tsx`, `apps/web/src/app-shell.css` — 하단 탭 `채팅`/`내 AI 연결`/`내 정보`, 색·굵기 활성 표시, 44px 이상.
- [x] T011 [US2] `apps/web/src/components/RoomHeader.tsx`, `apps/web/src/pages/ChatRoomPage.tsx` — 한 줄 헤더, 인원 표시 참가자 목록, 메뉴(초대·공개 설정·나가기) 팝오버, 바깥 클릭/ESC/포커스 복귀, 기존 나가기 확인·AI 구분 유지.
- [x] T012 [US2] `apps/web/src/components/Composer.tsx`, `MentionPicker.tsx` — 입력 필드 안 멘션 버튼, 320px 최소 입력 폭, 기존 멘션·전송·오류 유지.
- [x] T013 [US3] `apps/web/src/pages/AccountSettingsPage.tsx`, `apps/web/src/pages/AgentConnectionsPage.tsx` — 내 정보 제목·프로필 카드·계정 연결·로그아웃(맨 아래, 계정 탈퇴 위) 배치, 탭 루트 뒤로가기 링크 제거.
- [x] T014 [US1–3] `docs/ui/mobile-ui-audit.md` — 실제 채팅앱 관례 비교 절(하단 탭바·헤더·방 행·안읽음 배지 보류 사유·채팅방 헤더·입력창·설정/내 정보·계정 동작 위치) 추가.
- [x] T015 전체 `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter @dadeul/web build`와 390×844·320×640 캡처·DOM 치수 확인.

## Phase 4 — 로컬 확인 환경

- [x] T016 합성 데이터만 담은 로컬 PostgreSQL DB와 개발 로그인(`/sign-in?review`) 계정을 준비하고, 작업공간에서 웹(5173)·서버(3000)를 백그라운드로 띄워 작업 종료 후에도 열려 있게 둔다.
- [x] T017 로컬 주소·로그인 방법·390px 기기 모드 확인 방법·다시 켜는 명령을 정리해 보고한다.
