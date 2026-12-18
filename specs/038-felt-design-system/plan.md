# 구현 계획 — 손바느질 펠트 패치워크 디자인 시스템과 3탭 하단 바

**Branch**: `038-felt-design-system` | **Date**: 2026-12-18 | **Spec**: [명세](./spec.md)

**Input**: `/specs/038-felt-design-system/spec.md`

## 요약

기존 034 시각 시스템(종이 톤·뉴모피즘·글래스 보조)을 전면 제거하고, CSS 인라인 SVG 노이즈 질감·하단 탭 바에만 남기는 점선 바느질·절제된 모션을 가진 손바느질 펠트 패치워크 시스템으로 교체한다. 색은 주인 결정대로 크림/아이보리 펠트 바탕과 라즈베리 강조만 쓰고, Noto Sans KR 산세리프만 사용하며(Gaegu 제거) 손그림 SVG 아이콘, 기존 레이아웃·기능·접근성·문구 규칙을 유지한다. 하단 3탭 바(채팅·내 AI·내 정보)와 차분한 슬라이딩 필을 추가하고 대화방에서는 탭 바를 숨겨 입력 바가 화면 맨 아래에 닿게 한다. 새 의존성 없이 Tailwind v4 토큰, CSS, React 컴포넌트, `requestAnimationFrame` 스프링으로 구현한다.

## 기술 환경 (Technical Context)

**Language/Version**: TypeScript ~6.0.3, React 19.3.1, CSS (Tailwind CSS v4.3.5)
**Primary Dependencies**: 기존 의존성만 사용(새 패키지 없음). `apps/hello`는 정적 HTML/CSS/JS(Node 22).
**Storage**: N/A (UI만 변경, 서버 저장 없음)
**Testing**: Vitest + Testing Library(`apps/web`), `node:test`(`apps/hello`), Biome(`pnpm lint`), `tsc -b`(`pnpm typecheck`), Vite build
**Target Platform**: 모바일 우선 웹(Expo WebView 포함), `apps/web`과 `apps/hello`
**Project Type**: 모노레포 웹 앱
**Performance Goals**: 질감은 작은 CSS SVG 데이터 URI와 CSS 페인트만 사용하고 이미지 요청·큰 자산 없음. 페이지 로드/상호작용에 무거운 런타임 추가 없음.
**Constraints**: 라이트 모드 단일, 4.5:1 대비, 44px 터치, 16px 입력, reduced-motion 페이드, 이모지·개발 용어·`대리인` 금지, 새 의존성 금지.
**Scale/Scope**: `apps/web` 전체 화면·공용 컴포넌트·테스트, `apps/hello` 스타일·테스트, 문서 스크린샷.

## 헌법 점검 (Constitution Check)

| 원칙                                                        | 결과 | 근거                                                                                                                                                               |
| ----------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| I. 서버에서 개인정보 보호 강제(예외 불가)                   | Pass | UI 스타일만 바꾸며 서버·privacy-guard를 건드리지 않는다.                                                                                                           |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)              | Pass | 데이터 흐름과 기본값 변경 없음.                                                                                                                                    |
| III. 외부 행동 승인(예외 불가)                              | Pass | 외부 행동·승인 흐름 변경 없음.                                                                                                                                     |
| IV. 카드 범위와 답변자 표시                                 | Pass | 기존 답변자 표시·근거 칩 의미를 유지한다.                                                                                                                          |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용        | Pass | 메시지 종류·도구 권한 변경 없음.                                                                                                                                   |
| VI. 대화 질서                                               | Pass | 대화 순서·전송 동작 변경 없음.                                                                                                                                     |
| VII. 주인의 에이전트 입출력 열람·삭제                       | Pass | 열람·삭제 동작 변경 없음.                                                                                                                                          |
| VIII. 데이터 최소화와 보관                                  | Pass | 새 저장·로그 없음.                                                                                                                                                 |
| IX. 제3자 텔레메트리 금지(예외 불가)                        | Pass | 새 외부 요청·텔레메트리 없음. 노이즈·폰트는 인라인/자체 호스팅.                                                                                                    |
| X. 허용 목록 기반 구조화 로그                               | Pass | 로그 변경 없음.                                                                                                                                                    |
| XI. 보안 기준                                               | Pass | 인증·세션·privacy-guard 변경 없음.                                                                                                                                 |
| XII. 개인정보 규칙 테스트(예외 불가)                        | Pass | 개인정보 규칙 변경 없음.                                                                                                                                           |
| XIII. 오픈 소스와 에이전트 독립성                           | Pass | 새 의존성 없음, 기존 라이선스 유지.                                                                                                                                |
| XIV. 접근성과 일관성을 갖춘 UI                              | Pass | 이 명세 PR에서 헌법 XIV를 펠트 시스템·3탭 바 규칙으로 개정한다. WCAG 2.2 AA, 4.5:1, 44px, 16px, reduced-motion, 이모지·개발 용어 금지, 파랑/초록 칩 의미를 지킨다. |
| 기술 제약                                                   | Pass | React/TypeScript/Vite/Tailwind v4 범위 안에서 구현하고 제품 UI는 `apps/web`, 소개는 `apps/hello`에 둔다. 새 라이브러리 없음.                                       |
| 명세 규칙(개인정보 영향과 수용 시나리오별 자동 테스트 작업) | Pass | 개인정보 영향 절과 US1–US9 수용 시나리오별 자동 테스트 작업을 tasks.md에 둔다.                                                                                     |

## 프로젝트 구조

- 문서 — `specs/038-felt-design-system/`에 `spec.md`, `plan.md`, `tasks.md`. 기존 `specs/034-stitch-design-system/spec.md`의 US8/FR-013–017/SC-006과 탭 규칙을 038로 대체 표시한다. `.specify/memory/constitution{,.en}.md` XIV를 개정한다.
- 소스 — `apps/web/src/index.css`, `app-shell.css`, `components/FeltControls.tsx`(GlassControls 대체), `components/AppTabs.tsx`(슬라이딩 필), 모든 `components/*.tsx`·`pages/*.tsx`의 스타일 클래스와 `ChatRoomPage` 입력 바(탭 바 숨김), `apps/web/src/test/app-styles.ts`. 테스트는 `design-tokens.test.ts`, `felt-controls.test.tsx`, `layout-regression.test.tsx`, `Icon.test.tsx`, 각 화면 테스트, `apps/hello/test/app.test.mjs`.
- 소개 — `apps/hello/public/assets/hello.css`, `apps/hello/public/index.html`(테마 색만 필요 시), `apps/hello/test/app.test.mjs`.
- 캡처 — `docs/ui/screenshots/038-felt/{390,320,1280}/`(채팅 목록, 탭 바 없이 입력 바가 맨 아래에 붙은 채팅방, 멘션 시트, 방 공개 설정, 내 정보, 내 AI, `/hello`).

## 설계 메모

- **토큰**: `--color-bg:#f2e7d3`, `--color-surface:#fbf3e2`, `--color-fill:#e9dcc4`, `--color-ink:#2b2320`, `--color-sub:#5b4c44`, `--color-sub-chip:#6a5a50`, `--color-stitch:#8a7560`, `--color-brand:#b52462`, `--color-brand-ink:#8f194c`, `--color-brand-soft:#f7dee8`, `--color-on-brand:#fbf3e2`. 기존 라즈베리 `#B52462` 유지. 반경은 넉넉하게(card 22, bubble 20, input 20, sheet 30, pill 9999). 모션은 `--ease-spring: cubic-bezier(0.22, 1, 0.36, 1)` 같은 차분한 곡선을 쓰고 오버슈트 곡선은 쓰지 않는다.
- **질감**: `--felt-texture` 데이터 URI SVG(`feTurbulence`+`feColorMatrix`/투명도)와 작은 점 반점을 바탕·패치·필·버튼·입력의 `background-image`에 겹친다. 위쪽 빛은 옅은 `linear-gradient(180deg, rgb(255 255 255 / .28), transparent 42%)`만 쓰고 바탕 비네트는 `radial-gradient`로 옅게 둔다. 화면 가장자리 점선 틀은 두지 않는다.
- **바느질**: 점선 실밥은 하단 탭 바 윤곽(`.felt-tabbar::before`)과 슬라이딩 필(`.felt-tab-pill::before`)에만 둔다. 화면 가장자리 틀, 카드, 입력, 버튼, 구분선, 배지, 칩, 말풍선, 아바타, 토스트, 아코디언, 메뉴, 시트, 소개 페이지에는 점선을 두르지 않고 부드러운 실선 테두리·옅은 실선 구분선·섬유 질감으로 구분한다. 포커스는 라즈베리 실선 링으로 표시한다.
- **컴포넌트**: `GlassControls.tsx`를 `FeltControls.tsx`로 바꾸고 `Glass*` 이름을 `Felt*`로 바꾼다. 클래스는 `felt-*`로 통일한다. 뉴모피즘 `neu-*`, 글래스 `glass-*`, `@supports not (backdrop-filter...)`, `prefers-reduced-transparency`를 전부 제거한다. 글꼴은 Noto Sans KR 산세리프만 쓰고 Gaegu와 제목 그림자를 쓰지 않는다.
- **슬라이딩 필**: `AppTabs`가 `useLocation`으로 활성 인덱스를 정하고, 트랙 너비와 필 위치를 계산해 `requestAnimationFrame` 스프링으로 `translateX`와 제한된 `scaleX/scaleY`(이동 방향 스트레치 1.2배 이내, 높이 살짝 스쿼시 후 작게 정착, 오버슈트 없음)를 갱신한다. reduced-motion이면 즉시 이동한다. CSS 기본 위치는 `--tab-index`로 계산해 스크립트 없이도 올바르게 표시한다. 바 높이 68px 안에서 필 높이 약 68%, 위아래 16%·좌우 4.67% 이상 여백이며 바·아이콘·화면은 고정한다.
- **모션**: `.felt-press` 활성 `transform: scale(1.02, 0.97)` 같은 아주 작은 눌림과 차분한 복귀를 쓰고 오버슈트 없는 곡선으로 돌아온다. 페이지 전환은 화면 확대·축소·스쿼시·오버슈트 없이 즉시 전환하거나 짧은 페이드만 쓰며 하단 탭 바는 고정한다. 멘션 시트는 오버슈트 없는 차분한 곡선으로 열고, reduced-motion에서는 모든 변형·스프링을 끄고 짧은 페이드(또는 즉시)로 대체한다.
- **레이아웃**: 기존 `max-w-[640px]` 셸·고정 헤더/저장 바·포커스 트랩·ARIA를 유지한다. 공용 데코레이터에 `position`을 넣지 않아 `absolute`/`sticky` 유틸리티를 덮지 않는다.
- **채팅방 입력 바**: `ChatRoomPage`의 RoomView 하단에는 `Composer`만 두고 `AppTabs`를 두지 않아 하단 탭 바를 숨기며 입력 바가 화면 맨 아래에 닿게 한다. 로딩/오류 래퍼에도 두지 않는다.
- **문구/접근성**: `CopyRules.test.tsx`, `Accessibility.test.tsx`, `RoomPrivacySettingsPage.test.tsx` 회귀를 유지하고, 테스트를 펠트 기대값으로 갱신한다.

## 복잡성 기록 (Complexity Tracking)

해당 없음. 헌법 점검에서 정당화가 필요한 위반이 없다.
