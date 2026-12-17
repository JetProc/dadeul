# 구현 계획 — 메신저 홈·채팅방·내 정보 화면 구성

**Branch**: `033-messenger-shell` | **Date**: 2026-12-18 | **Spec**: [명세](./spec.md)

## 요약

화면과 내비게이션 구조만 바꾸고 서버 계약·저장소·권한·멘션·메시지 전송 로직은 유지한다. `apps/web`에서 홈 헤더를 모인 마크 + 제목 + 아이콘 동작 두 개로 바꾸고, 방 행을 이름/미리보기/시각/메타 위계로 재배치한다. 채팅방 헤더는 한 줄로 줄이고 기존 동작 행을 메뉴(`<details>` 기반 팝오버)로 옮긴다. 입력창은 멘션 버튼을 입력 필드 안으로 넣는다. 하단 탭의 `계정`을 `내 정보`로 바꾸고 로그아웃을 내 정보 화면 맨 아래(계정 탈퇴 위)로 옮긴다. 탭 루트 화면(내 정보·내 AI 연결)의 뒤로가기 링크를 제거한다.

읽음 상태 데이터가 없으므로 안읽음 배지는 구현하지 않고 점검 목록에 의존성으로 기록한다. 시간 형식은 기존 `formatActivity`를 확장해 어제·이전 해를 구분한다.

## 기술 환경 (Technical Context)

**Language/Version**: TypeScript 6, React 19, Vite 8, Tailwind CSS v4
**Primary Dependencies**: 기존 `react-router`, `@tanstack/react-query`, `@dadeul/room-protocol`
**Storage**: N/A (서버·DB 변경 없음)
**Testing**: Vitest + Testing Library (`apps/web/src/**/*.test.tsx`), Chrome headless 390×844·320×640 치수·스크린샷 확인
**Target Platform**: 모바일 웹(Expo WebView, iOS/Android 브라우저), 320px 이상
**Project Type**: 웹 프런트엔드
**Performance Goals**: 추가 네트워크 요청·애니메이션 없음
**Constraints**: 라즈베리 `#B52462`, 시스템 글꼴, 이모지 미사용, 모인 캐릭터, 파랑/초록 칩 의미, 44px 터치 영역, WCAG 2.2 AA
**Scale/Scope**: `apps/web` 화면 4개(홈, 채팅방, 내 정보, 내 AI 연결)와 관련 컴포넌트·테스트, 점검 목록 문서

## 헌법 점검 (Constitution Check)

| 원칙                                                        | 결과 | 근거                                                              |
| ----------------------------------------------------------- | ---- | ----------------------------------------------------------------- |
| I. 서버에서 개인정보 보호 강제(예외 불가)                   | N/A  | 서버·privacy-guard 변경 없음                                      |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)              | N/A  | 공개 데이터·API 변경 없음                                         |
| III. 외부 행동 승인(예외 불가)                              | N/A  | 외부 행동 추가 없음                                               |
| IV. 카드 범위와 답변자 표시                                 | Pass | 기존 메시지·답변자 표시와 AI 구분 장치 유지                       |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용        | N/A  | 서버·에이전트 경로 변경 없음                                      |
| VI. 대화 질서                                               | N/A  | 서버 로직 변경 없음                                               |
| VII. 주인의 에이전트 입출력 열람·삭제                       | N/A  | 변경 없음                                                         |
| VIII. 데이터 최소화와 보관                                  | Pass | 새 저장 필드 없음, 읽음 상태 추정 없음                            |
| IX. 제3자 텔레메트리 금지(예외 불가)                        | Pass | 의존성·네트워크 추가 없음                                         |
| X. 허용 목록 기반 구조화 로그                               | Pass | 새 로그 없음                                                      |
| XI. 보안 기준                                               | Pass | 인증·세션·권한 흐름 변경 없음, 로그아웃은 기존 `/sign-out` 재사용 |
| XII. 개인정보 규칙 테스트(예외 불가)                        | N/A  | privacy-guard 변경 없음                                           |
| XIII. 오픈 소스와 에이전트 독립성                           | Pass | 라이선스·프로토콜 변경 없음                                       |
| XIV. 접근성과 일관성을 갖춘 UI                              | Pass | 44px, 대비, 한국어, 시스템 글꼴, 이모지 미사용, 칩 의미 유지      |
| 기술 제약                                                   | Pass | 기존 React/Vite/Tailwind/React Query만 사용                       |
| 명세 규칙(개인정보 영향과 수용 시나리오별 자동 테스트 작업) | Pass | 개인정보 영향 표와 US1–3 자동 테스트 작업을 아래 tasks.md에 둠    |

## 프로젝트 구조

- 명세·계획·작업: `specs/033-messenger-shell/{spec.md,plan.md,tasks.md}`
- 웹 화면·컴포넌트: `apps/web/src/pages/{ChatListPage,ChatRoomPage,AccountSettingsPage,AgentConnectionsPage}.tsx`, `apps/web/src/components/{AppTabs,RoomHeader,Composer}.tsx`, `apps/web/src/app-shell.css`, `apps/web/src/index.css`
- 테스트: `apps/web/src/pages/{ChatListPage,ChatRoomPage,LeaveRoom,RoomEntry,Accessibility,ChatListPage,AgentConnectionsPage}.test.tsx`, 새 `AccountSettingsPage.test.tsx`, `apps/web/src/components/Mentions.test.tsx`
- 점검 목록: `docs/ui/mobile-ui-audit.md` (실제 채팅앱 관례 절 추가)
- 로컬 확인: `apps/web` Vite + `apps/server` NestJS + 로컬 PostgreSQL(합성 시드, 개발 로그인), 실행 문서는 보고에 적음. 운영 DB·실계정 사용 금지.

## 복잡성 기록

별도 상태 라이브러리나 새 컴포넌트 의존성 없이 기존 `<details>` 패턴(참가자 목록)을 메뉴에 재사용한다. 메뉴 바깥 클릭·ESC 닫힘과 포커스 복귀는 기존 `LeaveRoom`/시트 패턴을 따른다. 읽음 상태가 없는 `RoomSummary`를 억지로 확장하지 않는다.
