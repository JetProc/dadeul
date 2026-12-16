# 구현 계획 — 주인의 에이전트 감사 기록

**Branch**: `docs/spec-018-agent-audit-log` | **Date**: 2026-12-16 | **Spec**: [명세](./spec.md)

**Input**: `/specs/018-agent-audit-log/spec.md`

**상태** — 초안. A-01·A-02·A-04는 확정됐다. A-03 등 남은 결정이 정해지기 전에는 구현하지 않는다.

## 요약

`AuditService.record(entry)` 하나를 두고 010 `AgentRoomReader`, #5 대리인 입력 조립, 011 출력 게이트, 012 대화 질서 게이트가 같은 트랜잭션 안에서 호출한다. 주인 전용 조회·삭제 API를 둔다. 다른 방 구간은 저장 전에 `other_room` 탐지 구간을 기준으로 제거한다.

## 기술 환경 (Technical Context)

**Language/Version**: TypeScript 6, Node.js 22
**Primary Dependencies**: NestJS 12, Prisma 7(기존). 새 의존성 없음
**Storage**: PostgreSQL 새 테이블 `agent_audit_entries`(roomId, ownerId, kind, answerer, refs Json, snapshot Json?, createdAt). 방 삭제 cascade
**Testing**: Vitest 서버 e2e `apps/server/test/audit.e2e-spec.ts`, 단위 `apps/server/src/audit/audit-redaction.spec.ts`
**Target Platform**: 서버
**Project Type**: 웹 서비스
**Performance Goals**: 수치 목표 없음
**Constraints**: 실패 시 닫힘(A-08), 운영 로그 허용 목록
**Scale/Scope**: M1

## 헌법 점검 (Constitution Check)

| 원칙                                                 | 결과 | 근거                                                                                                          |
| ---------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------- |
| I. 서버에서 개인정보 보호 강제(예외 불가)            | Pass | 기록과 열람 권한을 서버에서 강제                                                                              |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)       | Pass | 주인 본인 클라이언트만 열람. 에이전트 열람은 A-06 권장안(불가) 전제, 다른 주인의 비공개 값 저장 안 함(FR-004) |
| III. 외부 행동 승인(예외 불가)                       | N/A  | 외부 행동 없음                                                                                                |
| IV. 카드 범위와 답변자 표시                          | Pass | 항목에 답변자 저장                                                                                            |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용 | Pass | 항목은 방 단위, 다른 방 원문 제외                                                                             |
| VI. 대화 질서                                        | N/A  | 거부 사실만 기록                                                                                              |
| VII. 주인의 에이전트 입출력 열람·삭제                | Pass | 이 명세의 목적. 모든 경로 호출을 회귀 테스트(SC-001)                                                          |
| VIII. 데이터 최소화와 보관                           | 보류 | 참조 위주·원문 사본 없음(A-01), 보관 상한 30일(A-04) 확정. 퇴장 처리(A-03)만 미정                             |
| IX. 제3자 텔레메트리 금지(예외 불가)                 | Pass | 추가 없음                                                                                                     |
| X. 허용 목록 기반 구조화 로그                        | Pass | 항목 ID·종류·방·주인 ID만(US3.3)                                                                              |
| XI. 보안 기준                                        | Pass | 인증된 사람 세션만, 구현 PR 보안 검토                                                                         |
| XII. 개인정보 규칙 테스트(예외 불가)                 | Pass | 열람 허용·차단, 다른 방 원문 차단 테스트                                                                      |
| XIII. 오픈 소스와 에이전트 독립성                    | Pass | 공급자 무관                                                                                                   |
| XIV. 접근성과 일관성을 갖춘 UI                       | N/A  | 화면은 후속                                                                                                   |
| 기술 제약                                            | Pass | 고정 스택                                                                                                     |
| 명세 규칙                                            | 보류 | 미결정 표식 남음                                                                                              |

## 프로젝트 구조

- `apps/server/src/audit/audit.service.ts`, `audit.controller.ts`, `audit-redaction.ts`
- `apps/server/prisma/schema.prisma`, 마이그레이션
- `apps/server/test/audit.e2e-spec.ts`
- 호출 지점: 010 `agent-room-reader.ts`, 011 `output-gate.ts`, 012 대화 질서 게이트, #5 대리인 런타임

## 복잡성 기록 (Complexity Tracking)

없음.
