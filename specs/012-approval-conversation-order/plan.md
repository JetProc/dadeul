# 구현 계획 — 외부 행동 주인 승인과 대화 질서

**Branch**: `docs/spec-012-approval-conversation-order` | **Date**: 2026-12-16 | **Spec**: [명세](./spec.md)

**Input**: `/specs/012-approval-conversation-order/spec.md`

**상태** — D-21, D-23~D-26, D-28~D-31 확정(2026-12-16). D-22 만료 1시간, D-27 AI마다 10분에 3건으로 확정. 끝난 승인 기록은 최대 30일 보관.

## 요약

privacy-guard에 세 순수 모듈을 추가한다. (1) `approval.ts` — 승인 상태 전이와 실행 가능 판정. (2) `conversation-order.ts` — 최근 메시지 메타데이터와 후보 발언, 현재 시각을 받아 allow·deny(rule)를 반환. (3) 대표 선택 `pickRepresentative`. 서버는 승인 레코드 테이블과 주인 전용 승인 API를 두고, `MessagesService.post`에서 봇 발언에 대해 대화 질서 → 출력 검사(011) 순서로 게이트를 적용한다.

## 기술 환경 (Technical Context)

**Language/Version**: TypeScript 6, Node.js 22
**Primary Dependencies**: NestJS 12, Prisma 7, Zod(기존). 새 의존성 없음
**Storage**: PostgreSQL 새 테이블 `external_action_approvals`. 대화 질서는 기존 `messages` 조회만
**Testing**: Vitest — `packages/privacy-guard/src/approval.test.ts`, `conversation-order.test.ts`, 서버 e2e `apps/server/test/approvals.e2e-spec.ts`, `conversation-order.e2e-spec.ts`
**Target Platform**: 서버, privacy-guard 패키지
**Project Type**: 모노레포 웹 서비스와 라이브러리
**Performance Goals**: 판정 1회에 최근 메시지 조회 1회(상한 N건, 빈도 창과 연속 규칙에 필요한 만큼)
**Constraints**: 순수 함수는 시계를 인자로 받음. 판정은 결정론적
**Scale/Scope**: M1

## 순수 함수 계약(초안)

```ts
// approval.ts
type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'consumed';
type ApprovalActor =
  | { kind: 'owner_button'; userId: string }
  | { kind: 'agent' | 'member' | 'vote' | 'standing_rule'; id: string };
function transitionApproval(
  a: Approval,
  event: 'approve' | 'reject' | 'consume',
  actor: ApprovalActor,
  now: Date,
):
  | { ok: true; approval: Approval }
  | {
      ok: false;
      reason:
        | 'not_owner'
        | 'not_button'
        | 'expired'
        | 'not_pending'
        | 'not_approved'
        | 'action_mismatch';
    };

// conversation-order.ts
interface OrderMessage {
  authorKind: 'human' | 'proxy' | 'agent' | 'system';
  ownerId: string | null;
  mentions: readonly string[];
  at: string;
  replyTo?: string;
  roomWideCall?: boolean; // 예외 ①: 서버가 고정 표식 목록으로 판정
}
// 후보 발언의 멘션 없는 예외 사유. 서버가 데이터로 확인한 것만 넣는다.
type UnmentionedReason =
  | { kind: 'room_wide_call'; questionId: string } // ①
  | { kind: 'pending_card_answer'; cardId: string } // ② 주인 답 없음 확인됨
  | { kind: 'watch_conflict' }; // ③ 지켜보기 켜짐 확인됨
function evaluateConversationOrder(
  recent: readonly OrderMessage[],
  candidate: OrderMessage,
  limits: OrderLimits,
  now: Date,
):
  | { action: 'allow' }
  | { action: 'notify_owner' } // 예외 ③: 방 게시 없이 주인에게만
  | {
      action: 'deny';
      rule: 'bot_streak' | 'unmentioned_silent' | 'rate_limit' | 'not_representative';
      retryAfter?: string;
    };
function pickRepresentative(
  candidates: readonly { ownerId: string }[],
  question: { mentions: readonly string[] },
): string | null;
```

`consumed` 상태는 FR-003(한 번만 사용)을 위해 추가한 것으로 #11의 네 상태에 하나를 더한다. 2026-12-16 확정.

## 헌법 점검 (Constitution Check)

| 원칙                                                 | 결과 | 근거                                                                                                        |
| ---------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------- |
| I. 서버에서 개인정보 보호 강제(예외 불가)            | Pass | 판정은 결정론적 순수 함수, 서버 게시 경로에서 강제                                                          |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)       | Pass | 숨긴 값을 다루지 않는다. 승인 요약은 주인 전용(D-24)                                                        |
| III. 외부 행동 승인(예외 불가)                       | Pass | M1은 서버 통제 경로만 지원, 승인 소비 없이는 실행 불가. 외부 에이전트 직접 실행 미지원(D-21)                |
| IV. 카드 범위와 답변자 표시                          | Pass | 답변자 author_kind 유지. 대표 선택은 답변자를 바꾸지 않음                                                   |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용 | Pass | 승인은 room_id에 묶이고 다른 방 행동에 쓸 수 없음(US1.6)                                                    |
| VI. 대화 질서                                        | Pass | 연속 3건 허용·4번째 거부(D-25 a), 멘션 없는 발언 기본 침묵과 예외 ①②③. 예외 ①② 상한 AI마다 10분에 3건(D-27) |
| VII. 주인의 에이전트 입출력 열람·삭제                | 보류 | 거부된 발언의 감사 기록은 018이 소유한다. 018 구현 전까지 US5.2 미완료                                      |
| VIII. 데이터 최소화와 보관                           | Pass | 만료 1시간, 끝난 기록 최대 30일(D-22)                                                                       |
| IX. 제3자 텔레메트리 금지(예외 불가)                 | Pass | 추가 없음. 푸시는 #14의 자체 경로                                                                           |
| X. 허용 목록 기반 구조화 로그                        | Pass | ID, 종류, 상태, 규칙 이름만                                                                                 |
| XI. 보안 기준                                        | Pass | 승인 API는 주인 세션 인증 필수. 구현 PR 보안 검토                                                           |
| XII. 개인정보 규칙 테스트(예외 불가)                 | Pass | 상태 전이·규칙별 허용·차단 표 기반 테스트                                                                   |
| XIII. 오픈 소스와 에이전트 독립성                    | Pass | 승인 계약은 room-protocol 공개 스키마 사용, 공급자 무관                                                     |
| XIV. 접근성과 일관성을 갖춘 UI                       | N/A  | 승인 버튼 화면은 후속 작업. 계약만 정의                                                                     |
| 기술 제약                                            | Pass | 고정 스택                                                                                                   |
| 명세 규칙                                            | Pass | 미결정 표식 없음                                                                                            |

## 프로젝트 구조

- `packages/privacy-guard/src/approval.ts`, `approval.test.ts`, `conversation-order.ts`, `conversation-order.test.ts`, `index.ts` export 추가
- `apps/server/prisma/schema.prisma`(ExternalActionApproval), 마이그레이션
- `apps/server/src/approvals/approvals.service.ts`, `approvals.controller.ts`
- `apps/server/src/chat/messages.service.ts`(대화 질서 게이트, 011과 같은 위치)
- `apps/server/test/approvals.e2e-spec.ts`, `conversation-order.e2e-spec.ts`

## 복잡성 기록 (Complexity Tracking)

| 위반 항목 | 필요한 이유                                                          | 더 단순한 대안이 어려운 이유                                                 |
| --------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| III(해소) | 서버가 외부 에이전트의 캘린더 쓰기를 기술적으로 막을 수 없을 수 있다 | D-21 확정: M1은 외부 에이전트 직접 실행을 지원하지 않으므로 예외가 필요 없다 |
