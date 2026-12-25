# 구현 계획 — 내 AI에게 말로 약속과 투표 만들기

**Branch**: `feat/ai-request-create` | **Date**: 2026-12-24 | **Spec**: [명세](./spec.md)

## 요약

`request.create` 도구를 room-protocol에 정의하고 MCP와 REST가 함께 쓰는 `runAgentTool`에 연결한다. 만들기는 `SchedulingService`에 두고 후보 계산, 투표, 확정, 취소를 그대로 쓴다. 확인이 필요하면 기존 `Approval`에 만들 내용을 붙이고, 052 확인 화면에 이 종류의 문구를 더한다. 환경 변수로 켜기 전에는 도구를 등록하지 않는다.

## 기술 환경 (Technical Context)

**Language/Version**: TypeScript, Node.js 22 이상
**Primary Dependencies**: 기존 NestJS, Prisma, MCP SDK, zod. 새 의존성 없음
**Storage**: PostgreSQL. `scheduling_requests.source_message_id`, `approvals.payload`, 감사 종류 `request_create` 추가
**Testing**: Vitest 단위, DB e2e, 웹 컴포넌트 테스트
**Target Platform**: 서버와 웹
**Project Type**: pnpm 모노레포
**Performance Goals**: 기존 도구와 같음
**Constraints**: 끈 상태의 응답이 기존과 같아야 함. 웹은 052 확인 화면의 문구만 바꾸고 만들기 버튼은 두지 않음. ai-guard, 기억 코드는 바꾸지 않음
**Scale/Scope**: 도구 1개, REST 경로 1개, 승인 종류 1개

## 설계

- `packages/room-protocol/src/tools.ts` — 입력과 출력 형식을 정의한다.
- `apps/server/src/common/request-create-flag.ts` — `AI_REQUEST_CREATE_ENABLED=1`일 때만 켠다. 도구 등록, MCP 범위 검사, REST 경로, 연결 안내, 동의 문구가 이 함수 하나를 본다. 꺼진 REST 경로는 없는 경로와 같은 404를 돌려준다.
- `apps/server/src/scheduling/scheduling.service.ts` — 바로 만들기와 확인 요청을 한 진입점에서 판정한다. 방 잠금 안에서 권한, 근거, 중복, 대화 질서를 본다. 출력 검사는 잠금 밖에서 하고, 저장 직전 잠금 안에서 앞의 판정을 되풀이한다. 요청, 후보, 방 메시지, 투표 카드, 감사 기록은 한 트랜잭션으로 저장하고 커밋 뒤 전송한다.
- 대화 질서는 `MessagesService.refuseByOrder`, 제목 검사는 `assessBotOutput`을 쓴다. AI가 쓴 `request` 메시지는 이미 연속 횟수와 10분 횟수에 포함되므로 규칙을 바꾸지 않는다.
- 출력 검사 경로 이름은 `mcp_room_post`를 쓴다. 제목이 방에 남는 AI의 글이므로 검사 단계가 같다.
- 승인을 허용하면 `decide`가 저장한 내용으로 만들고 같은 트랜잭션에서 승인을 `consumed`로 바꾼다.
- 취소 뒤 1시간 판정은 요청의 `closed_at`, 거절 뒤 1시간 판정은 승인의 `decided_at`, 멘션의 나이는 메시지의 `created_at`을 쓴다. 새 열이 필요 없다.
- `apps/web/src/features/review/` — 052 구현(PR #294, 병합됨)의 승인 종류 표에 이 종류의 이름과 안내를 더하고, 승인 409의 `reason`별 문구를 보인다. 활동 기록 문구도 더한다.

새 테이블에 대기 요청을 두는 방식은 012의 만료, 본인 확인, 내용 결속을 다시 만들어야 해서 택하지 않았다. 대기 상태의 요청을 만들어 두는 방식은 다른 구성원의 요청 목록에 보일 수 있어 택하지 않았다. 새 OAuth 범위는 기존 연결을 모두 다시 맺게 하므로 택하지 않고 방 쓰기 범위를 함께 요구한다.

### 052와의 관계

052 개인정보 영향의 "허용은 기존 승인 상태만 바꾼다"는 그때 있던 예약, 결제, 캘린더 승인을 두고 쓴 것이다. `request.create`는 허용하는 순간 방에 요청과 투표가 올라간다. 외부 행동은 아니므로 헌법 III의 범위는 그대로다. #294의 화면은 모르는 종류에 "허용해도 바로 실행되지는 않아요."를 보이므로 새 문구가 배포되기 전에는 `AI_REQUEST_CREATE_ENABLED`를 켜지 않는다.

## 헌법 점검 (Constitution Check)

설계 전후 점검 결과는 같다.

| 원칙                                                        | 결과 | 근거                                                                                                  |
| ----------------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------- |
| I. 서버에서 개인정보 보호 강제(예외 불가)                   | Pass | 제목은 `checkOutput`과 039 검사를 거친다. 걸리면 만들지 않는다.                                       |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)              | Pass | 후보 계산은 017의 공개 시간만 쓴다.                                                                   |
| III. 외부 행동 승인(예외 불가)                              | Pass | 방 안의 투표만 만든다. 캘린더 등록은 구성원별 승인을 거친다.                                          |
| IV. 카드 범위와 답변자 표시                                 | Pass | AI 발언으로 저장하고 누구의 AI인지 문구에 쓴다.                                                       |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용        | Pass | 방별 허용을 검사하고, 다른 사람의 메시지가 근거면 확인을 받는다. 남는 위험은 명세의 보안 검토에 있다. |
| VI. 대화 질서                                               | Pass | 012의 연속 3건, 10분 3건을 AI 발언과 합쳐 적용한다.                                                   |
| VII. 주인의 에이전트 입출력 열람·삭제                       | Pass | 만들기, 확인 요청, 거부를 018에 남긴다.                                                               |
| VIII. 데이터 최소화와 보관                                  | Pass | 새 열 두 개는 FR-003, FR-006에 쓰고 요청과 승인의 기존 기간에 지운다.                                 |
| IX. 제3자 텔레메트리 금지(예외 불가)                        | Pass | 추가하지 않는다.                                                                                      |
| X. 허용 목록 기반 구조화 로그                               | Pass | ID와 판정 이름만 남긴다.                                                                              |
| XI. 보안 기준                                               | Pass | 기존 토큰과 세션, zod 검증을 쓴다. 동의 문구가 바뀌므로 PR에 보안 점검표를 넣는다.                    |
| XII. 개인정보 규칙 테스트(예외 불가)                        | Pass | 허용과 거부, 승인 비노출을 e2e로 검사한다.                                                            |
| XIII. 오픈 소스와 에이전트 독립성                           | Pass | 공급자에 따른 분기가 없다.                                                                            |
| XIV. 접근성과 일관성을 갖춘 UI                              | Pass | 052 화면의 문구만 더한다. 새 화면, 버튼, 색, 이모지를 더하지 않는다.                                  |
| XV. 개인 AI 연결 전용 메신저                                | Pass | 연결과 방 허용을 만들 때와 승인할 때 모두 검사한다.                                                   |
| 기술 제약                                                   | Pass | 기존 스택만 쓴다.                                                                                     |
| 명세 규칙(개인정보 영향과 수용 시나리오별 자동 테스트 작업) | Pass | tasks.md에서 모두 연결한다.                                                                           |

## 복잡성 기록 (Complexity Tracking)

위반 없음.
