# 구현 계획 — 대리인·에이전트 발언의 서버 출력 검사와 주인 보류

**Branch**: `docs/spec-011-output-filter-server` | **Date**: 2026-12-16 | **Spec**: [명세](./spec.md)

**Input**: `/specs/011-output-filter-server/spec.md`

**상태** — 초안. D-11은 (a)로 확정되어 헌법 II 충돌이 해소됐다. 남은 미결정(D-12, D-14 수치 등)이 정해지기 전에는 구현하지 않는다.

## 요약

`MessagesService.post`를 유일한 봇 게시 경로로 유지하고, author_kind가 proxy·agent이면 저장 전에 `OutputGate.check(outgoing)`를 호출한다. 게이트는 `OutputContextBuilder`로 권한 확인된 맥락(해당 방·주인·미만료 카드 비공개 부분, D-15 범위의 다른 방 문구, 방 공개 문구)을 만들고 `checkOutput`을 실행한다. allow·redact는 기존 경로로 저장·전송하고, needs_approval은 `HeldMessage` 행만 만들고 주인에게만 알린다. 승인·수정 게시는 같은 게이트를 다시 통과한다.

## 기술 환경 (Technical Context)

**Language/Version**: TypeScript 6, Node.js 22
**Primary Dependencies**: NestJS 12, Prisma 7, socket.io(기존). 새 의존성 없음
**Storage**: PostgreSQL. 새 테이블 `held_messages`, `messages.protection_labels String[]`
**Testing**: Vitest 서버 e2e(`apps/server/test/output-gate.e2e-spec.ts`), 단위(`apps/server/src/privacy/output-context.spec.ts`)
**Target Platform**: 서버
**Project Type**: 웹 서비스
**Performance Goals**: 수치 목표 없음. 맥락 조립의 다른 방 조회 건수 상한은 D-15에서 결정
**Constraints**: 실패 시 닫힘. 원문·일치 값 로그 금지
**Scale/Scope**: M1

## 헌법 점검 (Constitution Check)

| 원칙                                                 | 결과 | 근거                                                                                                      |
| ---------------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------------- |
| I. 서버에서 개인정보 보호 강제(예외 불가)            | Pass | 단일 게시 경로에서 저장 전 검사. US1.4 회귀                                                               |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)       | Pass | 숨긴 값 탐지가 남은 보류는 그대로 승인 불가, 수정·범위 변경 후 재검사만 게시(D-11). 만료 카드 처리는 D-16 |
| III. 외부 행동 승인(예외 불가)                       | N/A  | 게시 보류 승인은 외부 행동이 아니다. 승인 버튼은 012와 다른 개체로 둔다                                   |
| IV. 카드 범위와 답변자 표시                          | Pass | author_kind 보존. 보류 후 게시도 원래 답변자를 유지                                                       |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용 | 보류 | 다른 방 문구 비교는 서버 내부 비교만 한다. 승인 허용 여부는 D-12                                          |
| VI. 대화 질서                                        | N/A  | 012에서 다룸. 게이트 순서는 012 계획과 맞춘다(대화 질서 → 출력 검사)                                      |
| VII. 주인의 에이전트 입출력 열람·삭제                | 보류 | 감사 기록 명세 미존재. US4 미완료                                                                         |
| VIII. 데이터 최소화와 보관                           | Pass | 보류 원문은 처리·만료 즉시 삭제(D-13). 만료 기한 수치만 D-14                                              |
| IX. 제3자 텔레메트리 금지(예외 불가)                 | Pass | 추가 없음                                                                                                 |
| X. 허용 목록 기반 구조화 로그                        | Pass | ID, 판정, 개수만                                                                                          |
| XI. 보안 기준                                        | Pass | 구현 PR 보안 검토 체크리스트                                                                              |
| XII. 개인정보 규칙 테스트(예외 불가)                 | Pass | 판정별 허용·차단 e2e 작업                                                                                 |
| XIII. 오픈 소스와 에이전트 독립성                    | Pass | 공급자 무관                                                                                               |
| XIV. 접근성과 일관성을 갖춘 UI                       | N/A  | UI는 별도 명세. 칩 레이블은 초록 의미 유지                                                                |
| 기술 제약                                            | Pass | 고정 스택                                                                                                 |
| 명세 규칙                                            | 보류 | 미결정 표식 남음                                                                                          |

## 설계 메모

- 게이트 위치: `MessagesService.post` 시작부. 사람 글(author_kind=human)과 system은 통과.
- 판정 순서(012와 공통): 권한 → 대화 질서(012) → 출력 검사 → 저장 → 전송. 대화 질서에서 거부된 발언은 출력 검사를 하지 않으며 보류 항목도 만들지 않는다.
- 보류 승인 API: `POST /rooms/:roomId/held/:id/approve`, `/reject`, `/revise`. 발화자 주인만. 상태 전이는 `pending → approved|rejected|expired` 단방향, 조건부 update로 이중 승인 방지.
- 재검사: 승인 시점의 최신 맥락으로 다시 `checkOutput`. disclosure 탐지가 남는 한 승인 불가(D-11 확정). 승인·거절·수정·만료 전이와 같은 트랜잭션에서 보류 원문을 삭제한다.

## 프로젝트 구조

- `apps/server/src/chat/messages.service.ts`(게이트 호출 추가)
- `apps/server/src/privacy/output-gate.ts`, `output-context.ts`, `held-messages.controller.ts`
- `apps/server/prisma/schema.prisma`, 마이그레이션
- `apps/server/test/output-gate.e2e-spec.ts`
- `packages/privacy-guard`는 변경하지 않는다(005 T005, T009는 005의 범위로 남김).

## 복잡성 기록 (Complexity Tracking)

| 위반 항목 | 필요한 이유                                | 더 단순한 대안이 어려운 이유                          |
| --------- | ------------------------------------------ | ----------------------------------------------------- |
| II(해소)  | 기존 이슈 코멘트의 승인 의미가 헌법과 충돌 | D-11 (a) 확정으로 헌법 개정 없이 해소. 예외 요청 없음 |
