# 작업 — Stitch 디자인 시스템과 주요 화면 시안 적용

**Input**: `/specs/034-stitch-design-system/`의 spec.md와 헌법 점검을 통과한 plan.md

> **2026-12-24 대조** 시각 디자인 작업은 038 펠트 시스템으로 대체했다고 표시하고, 남은 작업은 근거 파일이 있는 것만 체크했습니다. 테스트를 이번에 다시 실행하지는 않았습니다.

## Phase 1 — 준비

- [ ] T001 시안 7개 `code.html`과 `.ui-skill/dadeul_design_system.md`에서 토큰·컴포넌트·문구·미구현 요소를 정리하고 기준선을 캡처한다. **(기준선 정리 기록을 확인하지 못함)**
- [ ] T002 `Gaegu`·`Noto Sans KR` woff2 파일과 OFL 라이선스를 `apps/web/public/fonts/`, `apps/hello/public/assets/fonts/`에 자체 호스팅한다. **(대체: 038 FR-004, Gaegu 제거. Noto Sans KR 자체 호스팅은 `apps/web/public/fonts/`, `apps/hello/public/assets/fonts/`에 있음)**

## Phase 2 — 공통 기반 (US1)

### 자동 테스트

- [ ] T003 [P] [US1] US1.1–US1.2 — `apps/web/src/design-tokens.test.ts` — 새 색·타이포·간격·반경·모션 토큰 값, Gaegu/Noto Sans KR 선언, 라이트 단일, 입력 16px 규칙 검증. **(대체: 038 토큰, `apps/web/src/design-tokens.test.ts`)**
- [x] T004 [P] [US1] US1.4 — `apps/web/src/components/Icon.test.tsx` — 모든 아이콘이 인라인 SVG·`aria-hidden`이고 이모지·외부 아이콘 폰트가 없음을 검증. **(근거: `apps/web/src/components/Icon.test.tsx`)**
- [x] T005 [P] [US1] US1.5 — `apps/web/src/components/Mentions.test.tsx` — 시트 `transform` 추적·190ms 보정·reduced-motion 즉시 배치 검증. **(근거: `apps/web/src/components/Mentions.test.tsx` 190ms transform)**
- [x] T006 [P] [US1] US1.6 — `apps/web/src/components/MessageRow.test.tsx` — 사람/AI/내 말풍선 반경·표면·테두리·AI 배지·근거 문구 검증. **(근거: `apps/web/src/components/MessageRow.test.tsx`)**

### 구현

- [ ] T007 [US1] `apps/web/src/index.css`, `apps/web/index.html` — `@theme` 토큰 교체, `@font-face` 자체 호스팅, 라이트 테마 색·타이포·반경·모션·스피너·reduced-motion 정리(T003). **(대체: 038 펠트 토큰)**
- [ ] T008 [US1] `apps/web/src/components/Icon.tsx` — 손그림 인라인 SVG 아이콘 세트 추가(T004). **(대체: 현재 아이콘은 Lucide 인라인 SVG, `Icon.test.tsx`)**
- [ ] T009 [US1] `apps/web/src/components/{MessageRow,Chip,AiAvatar,Avatar,MessageTime,PendingReplies}.tsx` — 말풍선·아바타·칩·시각·대기 말풍선을 새 토큰과 시안 모양으로 변경(T006). **(대체: 038 펠트 표면)**
- [ ] T010 [US1] `apps/web/src/components/MentionPicker.tsx`, `apps/web/src/index.css`, `apps/web/src/app-shell.css` — 바텀시트 스타일·손잡이·transform 190ms·reduced-motion, 하단 탭·셸 토큰 정리(T005). **(대체: 038 펠트 표면과 3탭 바)**

## Phase 3 — 채팅 목록 (US2)

- [x] T011 [P] [US2] `apps/web/src/pages/ChatListPage.test.tsx` — US2.1–US2.6 헤더·방 행·시각 표기·안읽음/AI 수 미표시·탭·검색창 미표시 검증. **(근거: `apps/web/src/pages/ChatListPage.test.tsx`)**
- [x] T012 [P] [US2] `apps/web/src/pages/Accessibility.test.tsx` — US2.2·US2.5 새 토큰 대비·포커스·탭 44px 검증. **(근거: `apps/web/src/pages/Accessibility.test.tsx`, 탭 크기는 `AppTabs.test.tsx`)**
- [ ] T013 [US2] `apps/web/src/pages/ChatListPage.tsx`, `apps/web/src/components/AppTabs.tsx`, `apps/web/src/components/RoomEntryForm.tsx`, `apps/web/src/components/Notice.tsx` — 종이 톤 헤더·모인 마크·Gaegu 제목·방 행 아바타(모자이크/이니셜)·말줄임 위계·하단 탭 손그림 아이콘·빈/로딩/오류 상태(T011–T012). **(대체: 038 펠트 표면, Gaegu 제거)**

## Phase 4 — 채팅방 (US3)

- [x] T014 [P] [US3] `apps/web/src/pages/ChatRoomPage.test.tsx` — US3.1–US3.7 한 줄 헤더·말풍선 구분·카드·입력창·메뉴/대화상자 접근성 회귀 검증. **(근거: `apps/web/src/pages/ChatRoomPage.test.tsx`)**
- [ ] T015 [P] [US3] `apps/web/src/components/Composer.integration.test.tsx`, `apps/web/src/components/Mentions.test.tsx` — US3.6 입력 폭·칩·전송·첨부 버튼 미표시 검증. **(첨부 버튼 미표시 단언을 찾지 못함)**
- [ ] T016 [US3] `apps/web/src/components/RoomHeader.tsx`, `apps/web/src/pages/ChatRoomPage.tsx`, `apps/web/src/components/{Composer,SuggestionBar,WatchBar,RequestCard,CandidateVoteCard,ConfirmationCard,RequestForm,InvitePanel,ConnectionBanner,Notice}.tsx` — 시안 배치·토큰·말풍선·스케치 카드·입력 셸·헤더(참가자 목록 포함) 적용, 기존 동작 유지(T014–T015). **(대체: 시각 규칙은 038. 헤더와 입력창 동작은 `ChatRoomPage.test.tsx`)**

## Phase 5 — 멘션 시트·답 대기 (US4)

- [x] T017 [P] [US4] `apps/web/src/components/Mentions.test.tsx` — US4.1–US4.5 시트 헤더·검색·후보 구분·선택 칩·드래그·대기 행·추정 수 미표시 검증. **(근거: `apps/web/src/components/Mentions.test.tsx`)**
- [ ] T018 [US4] `apps/web/src/components/{MentionPicker,PendingReplies,Composer}.tsx` — 시안 시트 배치·사람/AI 후보 구분·선택 칩·대기 말풍선·진행 문구 적용, 추정 개수 미표시(T017). **(대체: 시각 규칙은 038. 시트 동작은 `Mentions.test.tsx`)**

## Phase 6 — 방 공개 설정 (US5)

- [x] T019 [P] [US5] `apps/web/src/pages/RoomPrivacySettingsPage.test.tsx` — US5.1–US5.5 헤더·보호 배너·세그먼트 수준·열람 범위·방 전체 정책·저장 바·접근성 검증. **(근거: `apps/web/src/pages/RoomPrivacySettingsPage.test.tsx`)**
- [ ] T020 [US5] `apps/web/src/pages/RoomPrivacySettingsPage.tsx` — 시안 헤더·보호 배너·스케치 카드·세그먼트 버튼·열람 범위 카드·정책 행·하단 저장 바 적용, 기존 요청·오류 문구 유지(T019). **(대체: 시각 규칙은 038. 배치와 동작은 `RoomPrivacySettingsPage.test.tsx`)**

## Phase 7 — 내 정보 (US6)

- [x] T021 [P] [US6] `apps/web/src/pages/AccountSettingsPage.test.tsx` — US6.1–US6.6 제목·프로필 카드·연결 AI 요약(있을 때만)·계정 동작 순서·`다들 소개 · 오픈소스 안내`(`/hello`) 링크 미표시·공개 `/hello`와 정책·지원·로그아웃·계정 탈퇴 링크 유지·탭·미구현 항목 미표시 검증.
- [x] T022 [US6] `apps/web/src/pages/AccountSettingsPage.tsx`, `apps/web/src/components/ProfileEditor.tsx` — 시안 내 정보 배치·스케치 카드·연결 AI 요약 카드·계정 동작 스타일 적용, 기존 표시 이름 편집·계정 연결·로그아웃·탈퇴 흐름 유지 및 내 정보의 `/hello` 링크 제거(T021).

## Phase 8 — 소개 페이지와 나의 AI (US7)

- [x] T023 [P] [US7] `apps/hello/test/app.test.mjs` — US7.1–US7.2 `/hello` 새 마크업·폰트·CSP·외부 호스트 없음·기존 예시/신청/동의 유지 검증. **(근거: `apps/hello/test/app.test.mjs` US7.1–US7.2)**
- [x] T024 [P] [US7] `apps/web/src/pages/AgentConnectionsPage.test.tsx` — US7.3–US7.5 제목·히어로 카드·연결/해제/복사/오류·3단계 프로필·미구현 항목 미표시 검증. **(근거: `apps/web/src/pages/AgentConnectionsPage.test.tsx`. 화면은 035, 038에 맞게 바뀜)**
- [ ] T025 [US7] `apps/hello/public/{index.html,assets/hello.css,assets/hello.js}` — 시안 `_6` 배치·토큰·문구·손그림 SVG·자체 호스팅 폰트로 개편하되 기존 예시 대화·사전 신청·동의·정책 기능 유지(T023). **(대체: 038, 043, 047의 소개 페이지)**
- [ ] T026 [US7] `apps/web/src/pages/AgentConnectionsPage.tsx`, `apps/web/src/components/ProfileEditor.tsx` — 시안 `ai` 제목·히어로 카드·연결됨 칩·프로필 꾸미기 카드·버튼 토큰 적용, 기존 동작 유지(T024). **(대체: 035, 038의 연결 화면)**

## Phase 9 — 문구 규칙과 마무리

- [x] T027 화면 문구 전수 점검 — 개발 용어·금지 표현·용어 통일·시각 표기를 앱과 소개 페이지 전체에서 확인하고 테스트로 고정한다. **(근거: `apps/web/src/pages/CopyRules.test.tsx`)**
- [x] T028 전체 검증 — `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter @dadeul/web build`, `node --test apps/hello/test/app.test.mjs` 통과 확인. **(근거: PR #167의 CI 성공과 본문의 검사 체크. 웹 build와 hello 테스트의 개별 실행 결과는 따로 확인하지 않음)**
- [ ] T029 7개 화면을 390·320·1280에서 시안 HTML과 구현을 나란히 캡처해 `docs/ui/screenshots/034-stitch/`에 저장하고 PR에 첨부한다. **(일부: `docs/ui/screenshots/034-stitch/compare/`에 세 폭 캡처가 있음. PR 첨부는 확인하지 못함)**
- [ ] T030 PR 문서 정리 — 시안과 기존 확정 사항 충돌 표, 서버 기능 없어 미표시한 시안 요소 목록, 확인 방법, English summary를 채운다. **(PR 문서 기록을 확인하지 못함)**
- [ ] T031 로컬 프리뷰 상시 실행 — 5173의 다른 프리뷰를 이 작업공간으로 교체하고 합성 시드·`/sign-in?review`로 띄운 뒤 주소·로그인·재시작 명령을 보고한다. **(로컬 프리뷰 실행은 확인할 수 없음)**

## Phase 10 — 글래스 컨트롤 확장 (US8)

- [ ] T032 [P] [US8] `apps/web/src/glass-controls.test.tsx` — US8.2–US8.6 공용 글래스 토큰·스케치 테두리·라즈베리 강조·대체 표면(`@supports`, `prefers-reduced-transparency`)·reduced-motion·대비·표준 컴포넌트 사용 검증. **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**
- [ ] T033 [US8] `apps/web/src/index.css`, `apps/web/src/components/GlassControls.tsx` — 글래스 토큰·유틸리티와 공용 컨트롤(체크박스·라디오·세그먼트·글래스 입력/검색·메뉴·아코디언·디바이더·뱃지·토스트) 추가(T032). **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**
- [ ] T034 [US8] `apps/web/src/components/{Composer,MentionPicker,RoomHeader,Chip,AiAvatar,AppTabs,Notice,ProfileEditor,RequestCard,RequestForm,RoomEntryForm}.tsx` — 입력·시트·메뉴·칩 선택 상태·탭·아코디언·세그먼트·토스트/상태 안내를 공용 글래스 스타일로 전환(T033). **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**
- [ ] T035 [US8] `apps/web/src/pages/{ChatListPage,ChatRoomPage,RoomPrivacySettingsPage,AccountSettingsPage,AgentConnectionsPage}.tsx` — 5개 앱 화면에 글래스 컨트롤·정갈한 여백 적용, 체크박스·라디오·세그먼트·셀렉트·색 선택을 공용 컴포넌트로 교체(T034). **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**
- [ ] T036 [US8] `apps/hello/public/{index.html,assets/hello.css}` — 소개 페이지 입력·동의 체크박스·버튼·카드에 글래스 스타일과 대체 표면 적용, CSP·외부 요청 없음 유지(T033). **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**
- [ ] T037 [US8] 390·320 전후 비교 캡처를 `docs/ui/screenshots/034-stitch/`에 갱신하고 넘침·44px·대비를 재측정한다. **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**
- [ ] T038 [US8] `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter @dadeul/web build`, `node --test apps/hello/test/app.test.mjs`와 PR #167 CI 녹색 확인. **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**
- [ ] T039 [US8] 로컬 프리뷰에 반영하고 계속 켜 둔 채 PR 본문·작업 목록을 갱신한다. **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**

## Phase 11 — 뉴모피즘 우선·글래스 보조 (US8 개정)

- [ ] T040 [P] [US8] `apps/web/src/glass-controls.test.tsx` — 뉴모피즘 토큰·양방향 돌출/inset 눌림·스케치 테두리·상태별 색/테두리/아이콘/포커스 링·글래스 보조 한정·대체·reduced-motion·대비 검증으로 갱신. **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**
- [ ] T041 [US8] `apps/web/src/index.css` — `.neu-*` 토큰/유틸리티 추가, 기본 컨트롤에서 글래스 배경/blur 제거, 떠 있는 레이어(`.glass-menu`/`.glass-sheet`/`.glass-toast`)만 blur 유지(T040). **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**
- [ ] T042 [US8] `apps/web/src/components/{GlassControls,Chip,AiAvatar,AppTabs,Composer,MentionPicker,RequestCard,RequestForm,RoomHeader,Notice,ProfileEditor,InvitePanel,SuggestionBar,WatchBar}.tsx`, `app-shell.css` — 기본 컨트롤을 뉴모피즘으로 전환하고 메뉴·시트·토스트만 글래스 유지(T041). **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**
- [ ] T043 [US8] `apps/web/src/pages/{RoomPrivacySettingsPage,AccountSettingsPage,AgentConnectionsPage,ChatListPage,ChatRoomPage}.tsx` — 뉴모피즘 컨트롤 적용, 섹션 제목 Gaegu·여백 정리(T042). **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**
- [ ] T044 [US8] `apps/hello/public/assets/hello.css` — 입력·버튼·체크박스·카드·탭 없음 범위에 뉴모피즘 적용, 떠 있는 레이어만 글래스 유지, 320 제목 28px·대체·reduced-motion 갱신(T041). **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**
- [ ] T045 [US8] 검증 지적 반영 — `MentionPicker` 손잡이 드래그, 멘션 삭제 버튼 44px, 연결 문구 중복·빈 글머리표, `CopyRules.test` 멘션 열기, 날짜 구분선 `tabular-nums`, 계정 섹션 제목, `/hello` 프록시 확인. **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**
- [ ] T046 [US8] 390·320·1280 비교 캡처와 390·320 전후 캡처를 갱신하고 넘침·44px·대비를 재측정한다. **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**
- [ ] T047 [US8] `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter @dadeul/web build`, `node --test apps/hello/test/app.test.mjs`, PR #167 CI 녹색과 로컬 프리뷰 반영을 확인한다. **(대체: 038이 US8의 글래스, 뉴모피즘 시각 규칙을 전면 대체)**

## 의존성과 실행 순서

T001–T002 → T003–T010(공통 토큰·아이콘·공용 표현) → 화면별 테스트와 구현(T011–T026, 화면 간 병렬 가능) → T027–T031 → 글래스 확장 T032–T039 → 뉴모피즘 우선 개정 T040–T047. 공용 토큰·컴포넌트가 바뀌면 화면 캡처를 다시 찍는다.

## 구현 전략

공통 토큰과 공용 표현을 먼저 고정해 화면마다 중복 스타일을 만들지 않는다. 각 화면은 기존 테스트를 새 시안 기대값으로 보강한 뒤 구현하고, 모든 화면이 끝나면 문구 전수 점검과 3개 폭 캡처로 시각 일치를 확인한다. 구현 PR은 별도 검증 워커가 확인하므로 병합하지 않는다.

## 화면별 피드백 후속 적용 (2026-12-21)

- [x] T048 [US5] 공개 설정과 내 사정 카드의 하위 헤더, 상호 이동, 입력 영역과 저장 버튼을 맞추고 기존 접근성 이름과 저장 동작을 검증한다.
- [x] T049 [US1, US7] 답장 확인과 오류 화면에 초대 카드 레이아웃을 적용하고 연결, 계정 이전, 채팅과 투표의 텍스트 동작 크기를 점검한다.
- [x] T050 320, 390, 768, 1440px에서 웹 화면을 확인하고 합성 데이터 캡처를 `docs/ui/screenshots/screen-feedback-remaining/`에 남긴다.
