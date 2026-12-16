# 구현 계획 — 방별 공개 설정 저장과 room.read 열람 범위 적용

**Branch**: `docs/spec-010-privacy-settings-server` | **Date**: 2026-12-16 | **Spec**: [명세](./spec.md)

**Input**: `/specs/010-privacy-settings-server/spec.md`

**상태** — D-01~D-07 확정(2026-12-16). 방장 퇴장 시 지정 승계, 미지정이면 방장 없음(구성원 누구나 금지).

## 요약

privacy-guard의 기존 순수 함수는 바꾸지 않는다. 서버에 (방, 구성원)별 설정 테이블과 방별 정책 열을 추가하고, 에이전트 읽기 서비스 하나(`AgentRoomReader`)에서만 `resolveScope` → `filterForScope`를 적용한다. 범위 변경은 `PrivacySettingsService.changeScope`가 privacy-guard `changeScope`를 호출하고, `notifyMembers`일 때 같은 트랜잭션에서 시스템 메시지를 저장한 뒤 003의 단일 전송 경로로 브로드캐스트한다. 웹은 `apps/web`에 방 설정 화면을 추가한다.

## 기술 환경 (Technical Context)

**Language/Version**: TypeScript 6, Node.js 22
**Primary Dependencies**: NestJS 12, Prisma 7, socket.io, Zod, React, TanStack Query(모두 기존). 새 의존성 없음
**Storage**: PostgreSQL. 새 테이블 `room_privacy_settings`, `rooms.full_room_forbidden` 열와 방장 열(생성자로 시작, 퇴장 전 지정 승계, 미지정 퇴장 시 null)
**Testing**: Vitest. 서버 e2e(`apps/server/test/`), 웹 컴포넌트 테스트(`apps/web/src/pages/`)
**Target Platform**: 서버, 웹(브라우저와 Expo WebView)
**Project Type**: pnpm 모노레포 웹 서비스
**Performance Goals**: 수치 목표 없음. 읽기 한 번당 설정·정책 조회 1회
**Constraints**: 필터 전 메시지를 반환하는 경로가 없어야 함. 저장 값은 항상 파싱 후 사용
**Scale/Scope**: M1 친구 모임 규모

## 헌법 점검 (Constitution Check)

| 원칙                                                 | 결과 | 근거                                                                                           |
| ---------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------- |
| I. 서버에서 개인정보 보호 강제(예외 불가)            | Pass | 에이전트 읽기는 `AgentRoomReader` 한 곳에서 `filterForScope`를 거친다. US2.5가 우회를 검사한다 |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)       | Pass | 기본값은 파싱 함수로 강제한다. 단계를 좁히면 카드 공개 부분을 즉시 다시 가공한다(D-06 c)       |
| III. 외부 행동 승인(예외 불가)                       | N/A  | 외부 행동 없음                                                                                 |
| IV. 카드 범위와 답변자 표시                          | N/A  | 대리인 답변 생성 없음. 알림은 author_kind=system으로 표시                                      |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용 | Pass | 읽기 요청의 방 ID와 인증 주인의 구성원 자격을 먼저 확인한다(US2.4). 프롬프트 조립은 범위 밖    |
| VI. 대화 질서                                        | N/A  | 발언 생성 없음                                                                                 |
| VII. 주인의 에이전트 입출력 열람·삭제                | 보류 | 감사 기록은 018이 소유한다. 018 구현 전까지 US2.6을 미완료로 둔다                              |
| VIII. 데이터 최소화와 보관                           | Pass | 설정 행은 퇴장·방 삭제 시 cascade 삭제. 동의 시각은 범위 축소 시 삭제                          |
| IX. 제3자 텔레메트리 금지(예외 불가)                 | Pass | 추가 없음                                                                                      |
| X. 허용 목록 기반 구조화 로그                        | Pass | 방 ID, 구성원 ID, 범위 이름, 결과 코드만                                                       |
| XI. 보안 기준                                        | Pass | 구현 PR에 보안 검토 체크리스트 포함(설정 API는 인증 필요)                                      |
| XII. 개인정보 규칙 테스트(예외 불가)                 | Pass | 모든 범위의 허용·차단과 기본값을 e2e로 검증하는 작업을 tasks.md에 둔다                         |
| XIII. 오픈 소스와 에이전트 독립성                    | Pass | 공급자별 코드 없음                                                                             |
| XIV. 접근성과 일관성을 갖춘 UI                       | Pass | 한국어 문구, 키보드 조작 테스트(US5.4). 초록 칩 의미 유지                                      |
| 기술 제약                                            | Pass | 고정 스택만 사용                                                                               |
| 명세 규칙                                            | Pass | 미결정 표식 없음                                                                               |

## 설계 메모

- **저장**: `RoomPrivacySetting { roomId, userId, levels Json, scope, fullRoomConsentAt? }`, PK (roomId, userId), `RoomMember`에 대한 FK cascade로 퇴장 시 삭제. 행이 없으면 `DEFAULT_ROOM_PRIVACY_SETTINGS`.
- **읽기 경로**: `AgentRoomReader.read(ownerId, agentId, roomId, page)` → 구성원 확인 → 설정·정책 조회 → 기존 `MessagesService.history` → `filterForScope`. 페이지 크기는 필터 후 결과가 아닌 원본 기준이므로 빈 페이지가 생길 수 있다. 계약에 `has_more`를 원본 기준으로 유지한다.
- **알림**: `changeScope` 결과가 `notifyMembers`이면 설정 갱신과 시스템 메시지 삽입을 한 트랜잭션에서 하고(D-03 a), 커밋 후 브로드캐스트. 중복 요청은 `changeScope`가 이미 켜진 상태에서 false를 내므로 자연히 0건이다. 동시 요청은 행 잠금(`SELECT … FOR UPDATE`)으로 직렬화.
- **금지**: `rooms.full_room_forbidden` boolean. 변경 권한은 방 생성자(D-01 a). D-04 (a)에 따라 금지 시 같은 트랜잭션에서 해당 방 모든 설정의 full_room을 schedule_signals로, 동의를 null로 갱신.

## 프로젝트 구조

- 문서 — `specs/010-privacy-settings-server/`
- 소스(예정)
  - `apps/server/prisma/schema.prisma`, 새 마이그레이션
  - `apps/server/src/privacy/privacy-settings.service.ts`, `privacy-settings.controller.ts`, `agent-room-reader.ts`
  - `apps/server/test/privacy-settings.e2e-spec.ts`, `apps/server/test/room-read-scope.e2e-spec.ts`
  - `apps/web/src/pages/RoomPrivacySettingsPage.tsx`와 `.test.tsx`
- `packages/privacy-guard`는 변경하지 않는다. 바꿔야 한다면 별도 명세로 분리한다.

## 복잡성 기록 (Complexity Tracking)

없음.
