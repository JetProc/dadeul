# 구현 계획 — 보류 메시지, 승인 요청, AI 접근 기록 화면

**Branch**: `feat/ai-review-inbox` | **Date**: 2026-12-24 | **Spec**: [명세](./spec.md)

## 요약

기존 본인 전용 API를 부르는 화면 `/settings/agents/review`를 `apps/web`에 추가한다. 서버, 프로토콜, 저장 구조는 바꾸지 않는다.

## 기술 환경 (Technical Context)

**Language/Version**: TypeScript, React 19
**Primary Dependencies**: 기존 React Router, TanStack Query, Tailwind CSS. 추가 의존성 없음
**Storage**: N/A
**Testing**: Vitest, Testing Library, 실제 브라우저 390px과 1280px
**Target Platform**: 모바일·데스크톱 웹과 WebView
**Project Type**: 기존 웹 앱의 화면
**Constraints**: 방별 조회만 가능하다. 승인 변경 실시간 이벤트가 없다

## 사용하는 API

| 용도      | API                                                                                                       |
| --------- | --------------------------------------------------------------------------------------------------------- |
| 방 목록   | `GET /rooms`                                                                                              |
| 보류 글   | `GET /rooms/:roomId/held`, `POST /rooms/:roomId/held/:id/approve`, `revise`, `reject`                       |
| 승인      | `GET /approvals`, `POST /approvals/:id/approve`, `reject`                                                 |
| 방 기록   | `GET`·`DELETE /audit/rooms/:roomId/entries`, `DELETE /audit/entries/:entryId`                             |
| 연결 기록 | `GET`·`DELETE /audit/connection-entries`, `DELETE /audit/connection-entries/:entryId`                     |

## 설계

- 표시 규칙(대기 승인 선별, 결정 거부 뒤 상태 판정, 기록 문구)은 순수 함수로 두고 화면은 그 결과만 그린다.
- 보류 글은 방별로 따로 조회해 한 방의 실패를 나머지와 분리한다. 가장 가까운 기한에 한 번 다시 읽는다. 기기 시계로 만료를 확정하지 않는다.
- 409와 404는 처리되지 않은 결정이다. 다시 읽은 목록에서 같은 방, 종류, 요청 ID의 새 승인이 있으면 내용 변경으로 안내한다. 새 승인에 결정을 자동으로 보내지 않는다.
- 네트워크 오류와 5xx는 결과를 단정하지 않고 목록을 다시 읽는다. 서버가 한 번만 처리하므로 남은 항목은 다시 결정할 수 있다.
- 대화방 안내는 새 메시지, 답변 진행 변화, 창 복귀, 1분 간격으로 다시 읽는다. 방 안내 문구는 서버의 고정 문구와 내 이름이 일치하고 이 방의 대기 승인이 있을 때만 이동 버튼을 붙인다.
- 조회 키에 계정을 넣고 화면을 떠나면 캐시를 버린다.
- RoomPrivacySettingsPage와 MessageRow의 답변 근거 줄은 고치지 않는다(#276).

## 헌법 점검 (Constitution Check)

| 원칙                                   | 결과 | 근거                                                                |
| -------------------------------------- | ---- | ------------------------------------------------------------------- |
| I. 서버에서 개인정보 보호 강제         | Pass | 서버가 거른 본인 응답만 쓴다. 게시 전 재검사도 서버가 한다          |
| II. 공개 기본값, 숨긴 값, 만료         | Pass | 숨긴 값이 남은 글과 만료 항목은 서버가 거부하고 화면은 결과를 보인다 |
| III. 외부 행동 승인                    | Pass | 보이는 승인 ID 하나를 직접 누를 때만 결정한다                       |
| IV. 카드 범위와 답변자 표시            | Pass | 기록마다 답변자를 보인다                                            |
| V. 방 메시지를 데이터로 구분           | Pass | 본문을 일반 글자로만 그리며 AI에 전달하지 않는다                    |
| VI. 대화 질서                          | Pass | 서버의 거부를 그대로 알린다                                         |
| VII. 주인의 열람·삭제                  | Pass | 이 화면이 열람과 삭제를 제공한다                                    |
| VIII. 데이터 최소화와 보관             | Pass | 새 저장이 없다                                                      |
| IX. 제3자 텔레메트리 금지              | Pass | 추가하지 않는다                                                     |
| X. 허용 목록 기반 로그                 | Pass | 로그를 추가하지 않는다                                              |
| XI. 보안 기준                          | Pass | 기존 세션과 CSRF 경로를 쓴다                                        |
| XII. 개인정보 규칙 테스트              | Pass | 규칙 변경은 없다. 알 수 없는 코드 비노출과 다른 사람 비노출을 시험한다 |
| XIII. 에이전트 독립성                  | Pass | 공급자별 분기가 없다                                                |
| XIV. 접근성과 일관성을 갖춘 UI         | Pass | 3탭, 토큰, 버튼 크기, 초점, 상태 문구를 지킨다. 초록은 서버 보호에만 쓴다 |
| XV. 개인 AI 연결 전용                  | Pass | 연결이 끊기면 승인만 막고 거절과 삭제는 허용한다                    |
| 기술 제약                              | Pass | 새 의존성이 없고 UI는 `apps/web`에만 둔다                           |
| 명세 규칙                              | Pass | 수용 시나리오마다 tasks.md에 자동 테스트가 있다                     |

## 프로젝트 구조

- `apps/web/src/api/review.ts`: API 호출과 조회
- `apps/web/src/features/review/`: 표시 규칙, 구역별 화면, 대화방 안내
- `apps/web/src/pages/ReviewPage.tsx`: 화면
- 진입점: `router.tsx`, `MemoryHome.tsx`, `ChatRoomPage.tsx`, `ReplyConfirm.tsx`

## 복잡성 기록 (Complexity Tracking)

예외 없음.
