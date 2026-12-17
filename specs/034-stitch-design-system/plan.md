# 구현 계획 — Stitch 디자인 시스템과 주요 화면 시안 적용

**Branch**: `034-stitch-design-system` | **Date**: 2026-12-18 | **Spec**: [명세](./spec.md)

## 요약

`apps/web`의 Tailwind v4 `@theme` 토큰을 새 디자인 시스템(종이 톤, 라즈베리, Gaegu·Noto Sans KR, 4/8px 간격, 반경·모션)으로 교체하고, 자체 호스팅 웹폰트와 손그림 인라인 SVG 아이콘 세트를 추가한다. 공용 말풍선·아바타·바텀시트 스타일을 새 토큰에 맞춘 뒤 7개 화면(채팅 목록, 채팅방, 멘션 시트·답 대기, 방 공개 설정, 내 정보, `/hello` 소개, 나의 AI)을 시안 배치와 문구 규칙에 맞춘다. 서버 API·저장소·권한·멘션·메시지 전송 로직은 그대로 두고, 화면 문구에서 개발 용어와 금지 표현을 정리한다. 소개 페이지(`apps/hello`)는 같은 토큰·폰트·아이콘 감각으로 히어로·카드·버튼을 개편하되 기존 사전 신청·동의·CSP·예시 대화 기능을 유지한다.

시안에만 있고 서버 계약이 없는 요소(안읽음 배지, 목록 AI 수 추정, 대화 검색, 파일 첨부, 알림 토글, 기본 공개 범위/메모 저장, AI 소개 문구, 활동 시각 추정, AI 수 추정 배지, 새 설정 팝오버, 축소된 색/표정 선택지)는 표시하지 않고 구현 PR에 목록으로 남긴다. 시안과 기존 확정 사항의 충돌(시스템 글꼴 → Gaegu/Noto Sans KR 교체, 헤더 제목 16px → Gaegu 28px 등)은 시안을 따르되 PR에 표로 기록한다.

## 기술 환경 (Technical Context)

**Language/Version**: TypeScript 6, React 19, Vite 8, Tailwind CSS v4, Node 22
**Primary Dependencies**: 기존 `react-router`, `@tanstack/react-query`, `@dadeul/room-protocol`만 사용. 폰트는 정적 woff2 자체 호스팅(런타임 의존성 없음). 아이콘은 로컬 인라인 SVG 컴포넌트.
**Storage**: N/A (서버·DB·저장소 변경 없음)
**Testing**: Vitest + Testing Library (`apps/web/src/**/*.test.tsx`, `apps/hello/test/app.test.mjs`), `node --test`, Chrome headless 390·320·1280 캡처·DOM 치수 비교
**Target Platform**: 모바일 웹(Expo WebView, iOS/Android 브라우저)과 데스크톱 웹, 소개 페이지 정적 서버
**Project Type**: 웹 프런트엔드 + 정적 소개 페이지
**Performance Goals**: 새 네트워크 요청 없음(폰트 자체 호스팅), 시트 모션은 transform만 사용, reduced-motion에서 모션 제거
**Constraints**: 라이트 모드 단일, 이모지·외부 아이콘 폰트 금지, 44px 터치, 입력 16px 이상, 320px 가로 넘침 0, WCAG 2.2 AA, 소개 페이지 CSP 외부 호스트 금지
**Scale/Scope**: `apps/web` 토큰·공용 컴포넌트·7개 화면 및 테스트, `apps/hello` 스타일·마크업·자산, 비교 캡처, PR 문서

## 헌법 점검 (Constitution Check)

| 원칙                                                        | 결과 | 근거                                                                     |
| ----------------------------------------------------------- | ---- | ------------------------------------------------------------------------ |
| I. 서버에서 개인정보 보호 강제(예외 불가)                   | N/A  | 서버·privacy-guard 변경 없음                                             |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)              | N/A  | 공개 설정 API·저장·만료 로직 변경 없음                                   |
| III. 외부 행동 승인(예외 불가)                              | N/A  | 외부 행동 추가 없음                                                      |
| IV. 카드 범위와 답변자 표시                                 | Pass | 기존 카드·답변자·근거 표시 유지, AI 말풍선 구분 강화                     |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용        | N/A  | 서버·에이전트 경로 변경 없음                                             |
| VI. 대화 질서                                               | N/A  | 서버 로직 변경 없음                                                      |
| VII. 주인의 에이전트 입출력 열람·삭제                       | N/A  | 변경 없음                                                                |
| VIII. 데이터 최소화와 보관                                  | Pass | 새 저장 필드·추정 데이터 없음, 서버 기능 없는 시안 요소 미표시           |
| IX. 제3자 텔레메트리 금지(예외 불가)                        | Pass | 폰트 자체 호스팅, 새 외부 요청·의존성 없음                               |
| X. 허용 목록 기반 구조화 로그                               | Pass | 새 로그 없음                                                             |
| XI. 보안 기준                                               | Pass | 인증·세션·권한 흐름 변경 없음, 소개 페이지 CSP 유지                      |
| XII. 개인정보 규칙 테스트(예외 불가)                        | N/A  | privacy-guard 변경 없음                                                  |
| XIII. 오픈 소스와 에이전트 독립성                           | Pass | 폰트 OFL 라이선스 고지, 기존 라이선스 유지                               |
| XIV. 접근성과 일관성을 갖춘 UI                              | Pass | 44px, 16px 입력, 대비, 한국어, 손그림 SVG, reduced-motion, WAI-ARIA 유지 |
| 기술 제약                                                   | Pass | 기존 React/Vite/Tailwind/React Query만 사용                              |
| 명세 규칙(개인정보 영향과 수용 시나리오별 자동 테스트 작업) | Pass | 개인정보 영향 표와 US1–7 자동 테스트 작업을 tasks.md에 둠                |

## 프로젝트 구조

- 명세·계획·작업: `specs/034-stitch-design-system/{spec.md,plan.md,tasks.md}`
- 토큰·폰트·전역 스타일: `apps/web/src/index.css`, `apps/web/src/app-shell.css`, `apps/web/index.html`, `apps/web/public/fonts/`, `apps/web/public/fonts/OFL.txt`
- 손그림 아이콘: `apps/web/src/components/Icon.tsx` (인라인 SVG 세트)
- 공용 표현: `apps/web/src/components/{MessageRow,Chip,AiAvatar,Avatar,AppTabs,RoomHeader,Moin,Notice,Composer,MentionPicker,PendingReplies}.tsx`
- 화면: `apps/web/src/pages/{ChatListPage,ChatRoomPage,RoomPrivacySettingsPage,AccountSettingsPage,AgentConnectionsPage}.tsx`, `apps/web/src/components/ProfileEditor.tsx`
- 소개 페이지: `apps/hello/public/{index.html,assets/hello.css,assets/hello.js,assets/fonts/}`
- 테스트: `apps/web/src/**/*.test.tsx`, 새 토큰·아이콘·화면 테스트, `apps/hello/test/app.test.mjs`
- 캡처·비교: `docs/ui/screenshots/034-stitch/` (390·320·1280 시안/구현)
- 로컬 확인: `apps/web` Vite 5173 + `apps/server` NestJS 3000 + 로컬 PostgreSQL(합성 시드, 개발 로그인 `/sign-in?review`). 운영 DB·실계정 금지.

## 뉴모피즘 우선·글래스 보조 확장 (2026-12-18 주인 추가 지시)

- 기본 컨트롤 클래스: `apps/web/src/index.css`의 뉴모피즘 토큰(`--neu-surface`, `--neu-shadow-raised`, `--neu-shadow-pressed`, `--neu-line`)과 `.neu-surface`/`.neu-control`/`.neu-input`/`.neu-chip`/`.neu-segment`/`.neu-check`/`.neu-press` 유틸리티. 표면은 종이 톤 배경과 같은 색 계열, 돌출은 밝은 왼쪽 위 + 어두운 오른쪽 아래 그림자, 눌림·선택은 inset 그림자 + 라즈베리/스케치 테두리/아이콘으로 구분한다.
- 글래스 보조 클래스: 기존 `.glass-menu`/`.glass-sheet`/`.glass-toast`(및 툴팁 계열)만 떠 있는 레이어에 유지하고, 기본 입력·버튼·탭·카드·세그먼트·칩·체크/라디오에서 글래스 배경/blur를 제거한다.
- 공용 컴포넌트: `GlassControls.tsx`의 공개 API(`GlassInput`, `GlassSelect`, `GlassCheckbox`, `GlassRadio`, `GlassSegment`, `GlassMenu`, `GlassToast`, `GlassSpinner`, `GlassColorSwatch` 등)는 유지하되 내부 스타일을 뉴모피즘 기본으로 바꾼다.
- 대체·접근성: 뉴모피즘은 대비가 낮아지지 않도록 글자·아이콘 4.5:1, 선택·포커스·비활성을 색·테두리·아이콘·포커스 링으로 함께 표시한다. `prefers-reduced-motion: reduce`에서 눌림·스케일·전환을 끈다. 글래스 레이어는 `@supports not`·`prefers-reduced-transparency` 대체 유지.

## 글래스 컨트롤 확장 (2026-12-18 주인 추가 지시)

- 공용 스타일 클래스/컴포넌트: `apps/web/src/index.css`의 글래스 토큰(`--glass-*`, blur/highlight/shadow/press)과 `.glass-control` 계열 유틸리티, `apps/web/src/components/GlassControls.tsx`(체크박스·라디오·세그먼트·글래스 입력/검색·메뉴 항목·아코디언·디바이더·뱃지·토스트 등 화면에서 쓰는 컨트롤). 손그림 테두리는 공용 SVG `sketch-border`/기존 `border-ai-line`·`border-line`과 눌림 깊이로 유지한다.
- 대체: `@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))`와 `@media (prefers-reduced-transparency: reduce)`에서 불투명 `--color-surface`/`--color-fill`로 전환한다. `prefers-reduced-motion: reduce`에서는 눌림·스케일·전환을 끈다.
- 적용 화면: 채팅 목록, 채팅방, 멘션 시트, 방 공개 설정, 내 정보, 내 AI 연결, `/hello`. 사용하지 않는 참고 컴포넌트(토글·슬라이더·스테퍼·스켈레톤·프로그레스 바 등)는 서버 기능이 생기기 전까지 추가하지 않는다.
- 검증: `apps/web/src/glass-controls.test.tsx`, 대비·대체 미디어·reduced-motion 테스트와 390·320 전후 캡처.

## 복잡성 기록

없음. 새 상태 라이브러리·외부 아이콘/폰트 CDN·서버 변경 없이 기존 Tailwind v4와 인라인 SVG, 자체 호스팅 정적 자산으로 해결한다. 소개 페이지는 CSP(`default-src 'self'`)를 유지하기 위해 폰트와 이미지를 같은 출처에 둔다. 시안의 HTML은 Tailwind CDN 예제이므로 실제 구현은 기존 Tailwind v4 빌드와 공용 컴포넌트로 옮긴다.
