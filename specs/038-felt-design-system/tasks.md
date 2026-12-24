# 작업 — 손바느질 펠트 패치워크 디자인 시스템과 3탭 하단 바

**Input**: `/specs/038-felt-design-system/`의 spec.md와 헌법 점검을 통과한 plan.md

> **2026-12-24 대조** 코드, 테스트, PR #167 기록에서 근거를 찾은 작업만 체크했습니다. 테스트를 이번에 다시 실행하지는 않았습니다.

## Phase 1 — 준비

- [x] T001 [US1] `apps/web/src/design-tokens.test.ts` — US1.1·US1.6: 크림 펠트·라즈베리 토큰, 라이트 모드 단일, `neu-*`·`glass-*`·`backdrop-filter`·`prefers-reduced-transparency` 부재를 검증한다. **(근거: `apps/web/src/design-tokens.test.ts`)**
- [ ] T002 [US1] `apps/web/src/design-tokens.test.ts` — US1.2·US1.3·US1.4·US1.5: 인라인 SVG `feTurbulence` 노이즈 데이터 URI, 외부 이미지 없음, 점선 바느질이 하단 탭 바·슬라이딩 필에만 있고 화면 가장자리 틀·카드·입력·버튼·구분선·배지·소개 페이지에는 없음, Gaegu·제목 그림자 부재와 산세리프 전용, `tabular-nums`·16px 입력을 검증한다. **(대체: #257에서 앱 바탕의 섬유 노이즈를 없애고 목록 구분선에 점선을 씀. 명세와 헌법 XIV에는 반영되지 않아 주인 확인 필요)**
- [x] T003 [US2] `apps/web/src/felt-controls.test.tsx` — US2.1·US2.3·US2.4·US2.5·US2.6·US2.8: Felt 공용 컴포넌트 렌더, 주요/보조/비활성 펠트 버튼, 입력 포커스 실선 링, 선택 상태 비그림자 단서, 떠 있는 레이어 blur 없음, 대비 4.5:1을 검증한다. **(근거: `apps/web/src/felt-controls.test.tsx`)**
- [x] T004 [US2] `apps/web/src/felt-controls.test.tsx` — US2.2·US2.7: `.felt-press` 아주 작은 눌림과 차분한 복귀, reduced-motion 변형 제거와 페이드, 멘션 시트 오버슈트 없는 보정·reduced-motion 즉시 전환을 검증한다. **(근거: `apps/web/src/felt-controls.test.tsx`, `components/Mentions.test.tsx`)**

## Phase 2 — 공통 기반

- [ ] T005 [US1] `apps/web/src/index.css` — `@theme` 토큰·반경·차분한 모션, 크림 펠트 팔레트, 인라인 SVG 노이즈, 바탕 비네트(가장자리 점선 틀 없음), 하단 탭 바·슬라이딩 필 전용 점선 바느질, 페이지 전환은 확대·오버슈트 없이 즉시/짧은 페이드, reduced-motion 페이드를 구현한다. Gaegu 없이 산세리프만 쓰고 뉴모피즘·글래스 규칙을 삭제한다. **(대체: #257에서 앱 바탕의 섬유 노이즈를 없애고 목록 구분선에 점선을 씀. 명세와 헌법 XIV에는 반영되지 않아 주인 확인 필요. 토큰, 탭 바 바느질, reduced-motion은 `index.css`에 있음)**
- [x] T006 [US2] `apps/web/src/components/FeltControls.tsx` — `GlassControls.tsx`를 대체해 공용 펠트 컴포넌트(FeltInput·Select·Checkbox·Radio·Segment·Menu·Panel·Accordion·Divider·Badge·Toast·Spinner·ColorSwatch)를 구현하고 `GlassControls.tsx`를 삭제한다. **(근거: `apps/web/src/components/FeltControls.tsx`, `GlassControls.tsx` 삭제)**
- [x] T007 [US1] `apps/web/src/app-shell.css` — 설정 셸·목록·기본 버튼을 펠트 스타일로 바꾸고 `neu-*` 규칙을 제거한다. 공용 데코레이터가 `position`을 덮지 않게 한다. **(근거: `apps/web/src/design-tokens.test.ts`의 `neu-` 부재 단언)**
- [x] T008 [US1] `apps/web/src/test/app-styles.ts` — 새 토큰·유틸리티가 테스트 CSS 컴파일에 반영되도록 확인한다. **(근거: `apps/web/src/test/app-styles.ts`를 쓰는 `felt-controls.test.tsx`)**

## Phase 3 — User Story 1·2 공용 표면 적용 (Priority: P1)

**목표와 독립 검증** — 토큰·질감·컴포넌트 테스트와 화면 회귀 테스트로 확인한다.

- [x] T009 [US4] `apps/web/src/components/Notice.tsx`, `Avatar.tsx`, `AiAvatar.tsx`, `Chip.tsx`, `Moin.tsx`, `RoomHeader.tsx`, `ConnectionBanner.tsx`, `SuggestionBar.tsx`, `WatchBar.tsx`, `InvitePanel.tsx`, `PendingReplies.tsx`, `MessageRow.tsx`, `MessageTime.tsx`, `CandidateVoteCard.tsx`, `ConfirmationCard.tsx`, `RequestCard.tsx`, `RequestForm.tsx`, `MentionHandoff.tsx`, `ServiceBadge.tsx` — US4.2·US4.3: 펠트 패치·펠트 칩/말풍선/카드/배지/아바타를 적용하되 표면에 점선 바느질을 두르지 않고 `neu-*`·`glass-*` 클래스를 제거한다. **(근거: `apps/web/src/design-tokens.test.ts`, 해당 컴포넌트에 `neu-`, `glass-` 없음)**
- [x] T010 [US4] `apps/web/src/components/Composer.tsx`, `MentionPicker.tsx` — US4.3: 멘션·전송 원형 버튼과 어울리는 캡슐형 입력 셸, 멘션 시트·손잡이·후보 패치·선택 필·오버슈트 없는 보정을 적용하고 기능·44px·16px를 유지한다. **(근거: `apps/web/src/components/Mentions.test.tsx`)**
- [x] T011 [US2] `apps/web/src/components/ProfileEditor.tsx` — US4.4: 프로필 3단계 스와치·표정 버튼·입력·저장 버튼을 펠트 스타일로 바꾼다. **(근거: `apps/web/src/components/ProfileEditor.tsx`의 `FeltColorSwatch`)**

## Phase 4 — User Story 3 3탭 하단 바와 슬라이딩 필 (Priority: P1)

**목표와 독립 검증** — 탭 경로·aria-current·필 스프링·reduced-motion 테스트와 390px 캡처로 확인한다.

- [x] T012 [P] [US3] `apps/web/src/components/AppTabs.test.tsx` — US3.1·US3.2·US3.3·US3.5: 3탭 아이콘 전용·경로·`aria-label`·`aria-current`, 크림 펠트 캡슐 바와 슬라이딩 필에만 있는 안쪽 바느질·44px 이상, 필 여백(위아래 16%·좌우 4.67% 이상), 라즈베리 필 질감, 선택/비선택 아이콘 모양 유지와 색 반전을 검증한다. **(근거: `apps/web/src/components/AppTabs.test.tsx`)**
- [x] T013 [P] [US3] `apps/web/src/components/AppTabs.test.tsx` — US3.4·US3.6: 탭 전환 시 탭 바·아이콘·화면은 고정되고 슬라이딩 필만 1.2배 이내로 은은하게 늘어나며 높이가 살짝 줄었다가 오버슈트 없이 정착하는지, reduced-motion에서 즉시/페이드로 이동하는지 검증한다. **(근거: `apps/web/src/components/AppTabs.test.tsx`)**
- [x] T014 [US3] `apps/web/src/components/AppTabs.tsx` — 하단 3탭 바와 슬라이딩 필(위치 계산, rAF 스프링, 이동 방향 1.2배 이내 스트레치·높이 스쿼시·오버슈트 없음, reduced-motion 대체, `aria-current`)을 구현하고 바·아이콘·화면은 고정한다. **(근거: `apps/web/src/components/AppTabs.tsx`)**
- [x] T015 [US3] `apps/web/src/pages/ChatListPage.tsx`, `AccountSettingsPage.tsx`, `AgentConnectionsPage.tsx`, `ChatRoomPage.tsx` — US3.7·US3.8·US4.1·US4.2·US4.4: 채팅 목록·내 정보·내 AI 화면에는 탭 바를 연결하고, 채팅방에서는 탭 바를 숨겨 입력 바가 화면 맨 아래에 닿게 하며, 중복 내비게이션 항목 없이 네 화면을 펠트 스타일로 바꾼다. **(근거: `apps/web/src/pages/`의 `AppTabs` 사용, `AppTabs.test.tsx`의 대화방 탭 숨김)**
- [x] T016 [P] [US3] `apps/web/src/pages/ChatRoomPage.test.tsx`, `ChatListPage.test.tsx`, `CopyRules.test.tsx` — US3.7·US3.8: 채팅방에 3탭 바가 없고 입력 바가 화면 맨 아래에 있으며, 중복 항목 없음, 기존 방 메뉴·입력·전송 유지, 문구 규칙을 검증한다. **(근거: `apps/web/src/pages/ChatRoomPage.test.tsx`, `AppTabs.test.tsx`, `CopyRules.test.tsx`)**

## Phase 5 — User Story 4 모든 화면·소개 적용 (Priority: P1)

**목표와 독립 검증** — 화면별 기존 기능 테스트·측정·캡처로 확인한다.

- [x] T017 [US4] `apps/web/src/pages/RoomPrivacySettingsPage.tsx`, `SignInPage.tsx`, `AccountMigrationPage.tsx`, `ConnectAgentPage.tsx`, `DirectoryPolicyPage.tsx`, `SocialButtons.tsx`, `SignOutPage.tsx`, `RoomLayout.tsx` — US4.4·US4.6: 펠트 입력·버튼·카드·토스트·보호 배너·세그먼트·라디오·체크·고정 저장 바를 적용하고 `neu-*`·`glass-*`를 제거한다. **(근거: `apps/web/src/design-tokens.test.ts`, 해당 화면에 `neu-`, `glass-` 없음)**
- [x] T018 [P] [US4] `apps/web/src/pages/RoomPrivacySettingsPage.test.tsx`, `AccountSettingsPage.test.tsx`, `AgentConnectionsPage.test.tsx` — US4.4·US4.6: 펠트 스타일 기대값으로 갱신하고 헤더·저장 바 `sticky`, 접근성·기능 회귀를 검증한다. **(근거: `apps/web/src/pages/`의 `RoomPrivacySettingsPage`, `AccountSettingsPage`, `AgentConnectionsPage` 테스트)**
- [x] T019 [P] [US4] `apps/web/src/pages/Accessibility.test.tsx`, `RoomEntry.test.tsx`, `LeaveRoom.test.tsx`, `Scheduling.test.tsx`, `TwoUsers.test.tsx`, `ChatState.test.tsx`, `Mentions.test.tsx`, `MentionHandoff.test.tsx`, `SignInPage.test.tsx`, `ConnectAgentPage.test.tsx` — US4.2·US4.3·US4.6: 펠트 클래스·스타일 갱신 후 기능·접근성 회귀를 검증한다. **(근거: `apps/web/src/pages/`의 해당 테스트 파일)**
- [x] T020 [P] [US4] `apps/hello/public/assets/hello.css`, `apps/hello/public/index.html`(테마 색) — US4.5: 크림 펠트 바탕·노이즈·펠트 패치·절제된 버튼 모션·reduced-motion 페이드를 적용하고 점선·Gaegu·로그인 버튼·`neu-*`·blur를 제거한다. **(근거: `apps/hello/test/app.test.mjs`)**
- [x] T021 [P] [US4] `apps/hello/test/app.test.mjs` — US4.5·US5.1·US5.5: 펠트 토큰·노이즈 `feTurbulence`, 점선·Gaegu·제목 그림자 없음, 산세리프, 오버슈트 없는 절제된 모션·reduced-motion, 자체 호스팅 글꼴·CSP·사전 신청 유지, 44px·16px를 검증한다. **(근거: `apps/hello/test/app.test.mjs`)**
- [x] T022 [US4] `docs/ui/screenshots/038-felt/{390,320,1280}/` — US4.7: 채팅 목록, 탭 바 없이 입력 바가 맨 아래에 붙은 채팅방, 멘션 시트, 방 공개 설정, 내 정보, 내 AI, `/hello` 캡처를 갱신하고 390·320·1280에서 가로 넘침 0·44px·16px를 측정한다. **(근거: `docs/ui/screenshots/038-felt/`와 PR #167 본문의 측정 기록)**

## Phase 6 — User Story 5 모션·접근성·문구 (Priority: P1)

**목표와 독립 검증** — 모션·대비·문구·배치 회귀 테스트로 확인한다.

- [x] T023 [P] [US5] `apps/web/src/components/Icon.test.tsx`, `MessageRow.test.tsx`, `Chip.test.tsx` — US5.5: 둥근 선 인라인 SVG·이모지 없음, 펠트 말풍선·칩 대비·크기를 검증한다. **(근거: `apps/web/src/components/Icon.test.tsx`, `MessageRow.test.tsx`, `felt-controls.test.tsx` 대비)**
- [x] T024 [P] [US5] `apps/web/src/layout-regression.test.tsx` — US5.4: 메뉴·참가자 목록 `absolute`, 공개 설정 헤더·저장 바 `sticky`가 펠트 데코레이터에 덮이지 않음을 검증한다. **(근거: `apps/web/src/layout-regression.test.tsx`, `pages/RoomPrivacySettingsPage.test.tsx`)**
- [x] T025 [P] [US5] `apps/web/src/pages/CopyRules.test.tsx`, `Accessibility.test.tsx` — US5.2·US5.3: 금지 문구·이모지 0건, 키보드 포커스·ARIA·포커스 트랩 유지, 포커스 표시·대비를 검증한다. **(근거: `apps/web/src/pages/CopyRules.test.tsx`, `Accessibility.test.tsx`)**
- [x] T026 [US5] `apps/web/src/index.css`, `apps/web/src/app-shell.css`, `apps/hello/public/assets/hello.css` — US5.1: 페이지 전환은 확대·축소·스쿼시·오버슈트 없이 즉시 또는 짧은 페이드, 하단 탭 바는 고정되고 필만 1.2배 이내로 차분하게 이동하며 오버슈트가 없는지 점검한다. reduced-motion에서 모든 스쿼시·스프링·변형을 끄고 짧은 페이드(또는 즉시)로 대체한다. **(근거: `apps/web/src/design-tokens.test.ts`, `felt-controls.test.tsx`의 reduced-motion 단언)**

## Phase 7 — 마무리

- [ ] T027 `apps/web/src/index.css`, `apps/web/src/**/*.tsx`, `apps/hello/public/assets/hello.css` — `neu-`·`glass-`·`backdrop-filter`·글래스 클래스 잔존 검색으로 0건 확인. `Gaegu` 잔존 0건과 `dashed`가 하단 탭 바·슬라이딩 필 외에 없는지 확인한다. **(대체: 점선 위치 규칙은 #257에서 앱 바탕의 섬유 노이즈를 없애고 목록 구분선에 점선을 씀. 명세와 헌법 XIV에는 반영되지 않아 주인 확인 필요)**
- [x] T028 `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter @dadeul/web build`, `node --test apps/hello/test/app.test.mjs` — 전체 검증을 통과시킨다. **(근거: PR #167의 CI 성공과 본문의 검사 체크. 웹 build와 hello 테스트의 개별 실행 결과는 따로 확인하지 않음)**
- [ ] T029 로컬 미리보기 `apps/server/.local-preview/start.sh` 실행 후 `http://localhost:5173/sign-in?review` 접속·로그인과 주요 화면 렌더를 확인한다. **(로컬 프리뷰 실행 결과 기록을 확인하지 못함)**
- [x] T030 구현 PR(#167) 제목·본문을 펠트 재설계로 갱신하고 명세·이슈·스크린샷 경로·영어 요약을 연결한다. **(근거: PR #167 제목과 본문)**

## 의존성과 실행 순서

T001–T004(실패하는 테스트) → T005–T008(공통 토큰·컴포넌트) → T009–T011(공용 표면) → T012–T016(3탭 바) → T017–T022(화면·소개·캡처) → T023–T026(모션·접근성·문구) → T027–T030(정리·전체 검증·프리뷰·PR 본문). `[P]` 표시 작업은 서로 다른 파일에서 병렬로 진행할 수 있다.

## 구현 전략

P1 공통 토큰·컴포넌트를 먼저 완성해 전체 화면이 같은 재질을 쓰게 하고, 3탭 바를 독립 컴포넌트로 검증한 뒤 각 화면에 적용한다. 마지막에 실제 Chrome 390·320·1280 캡처와 DOM 측정으로 넘침·터치 크기·입력 크기·대비·reduced-motion을 확인하고 PR을 갱신한다.
