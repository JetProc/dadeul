# 구현 계획 — 공개 설정 미리보기와 답한 근거

**Branch**: `feat/share-preview-basis` | **Date**: 2026-12-24 | **Spec**: [명세](./spec.md)

## 요약

설정 저장에 쓰는 카드 재분할을 privacy-guard의 순수 함수로 옮기고 미리보기가 같은 함수를 쓴다. 서버는 일곱 항목의 단계별 결과를 한 번에 주고 웹은 고른 칸만 바꿔 보여 준다. 답한 근거는 답을 만든 서버 경로가 항목 이름으로 만들어 메시지와 같은 트랜잭션의 감사 항목에 넣는다. 웹은 주인 전용 API로 따로 조회한다.

## 기술 환경 (Technical Context)

**Language/Version**: TypeScript, Node.js 22 이상
**Primary Dependencies**: 기존 NestJS, Prisma, React, TanStack Query, Tailwind CSS. 새 의존성 없음
**Storage**: PostgreSQL의 기존 `agent_audit_entries.snapshot`. 마이그레이션 없음
**Testing**: Vitest 단위, DB e2e, 웹 컴포넌트 테스트와 실제 화면 확인
**Target Platform**: 웹과 모바일 WebView
**Project Type**: pnpm 모노레포
**Performance Goals**: 단계 선택 뒤 네트워크 요청 0회, 근거는 화면의 메시지를 100개 이하로 묶어 조회
**Constraints**: 공용 메시지 형식을 바꾸지 않음, 숨긴 값 저장 금지
**Scale/Scope**: 방 하나, 주인 한 사람의 카드와 메시지

## 설계

- `packages/privacy-guard/src/reproject.ts` — `CardsService.apply`에 있던 수동 카드와 위임 카드의 재분할 규칙을 옮긴다. 저장과 미리보기가 함께 쓴다.
- `packages/privacy-guard/src/disclosure-preview.ts` — 공개 부분만 받아 항목별 문장을 만든다. 예시 카드도 `coarsenCard`를 거친다.
- `packages/privacy-guard/src/answer-basis.ts` — 실행한 규칙 또는 모델에 준 공개 카드로 사용 항목과 전하지 않은 항목 이름을 만든다. 반환 형식에 값이 들어갈 자리가 없다.
- `apps/server` — `CardsService.preview`, `MessagesService.persistChecked`, `AuditService`, `ProxyRuntime`, 041 직접 답변을 연결한다. 모델 입력으로 읽는 카드와 설정은 방 잠금 안에서 함께 읽어 서로 다른 시점이 섞이지 않게 한다.
- `apps/web` — 공개 항목 이름과 단계를 한 파일로 모아 설정 화면과 시트가 함께 쓴다. 기존 `ActionSheet`, `FeltSegment`를 재사용한다.
- API는 [계약](./contracts/api.md)을 따른다.

단계 선택마다 서버에 묻는 방식은 지연과 순서 역전이 생겨 택하지 않았다. 메시지에 근거를 싣고 화면에서 가리는 방식은 다른 구성원에게 전달되므로 택하지 않았다. 별도 테이블은 018의 삭제와 보관 규칙을 중복하므로 만들지 않는다.

## 헌법 점검 (Constitution Check)

설계 전후 점검 결과는 같다.

| 원칙                                                        | 결과 | 근거                                                                                            |
| ----------------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------- |
| I. 서버에서 개인정보 보호 강제(예외 불가)                   | Pass | 미리보기와 근거를 privacy-guard 함수로 만들고 클라이언트에 규칙을 두지 않는다.                  |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)              | Pass | 기본값은 그대로다. 만료 카드는 미리보기와 답변에 쓰지 않는다. 숨긴 값은 이름만 주인에게 보인다. |
| III. 외부 행동 승인(예외 불가)                              | N/A  | 외부 행동이 없다.                                                                               |
| IV. 카드 범위와 답변자 표시                                 | Pass | 답변자 표시는 유지하고 서버가 아는 근거만 더한다.                                               |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용        | Pass | 메시지에서 근거를 읽지 않고 방별로 조회한다.                                                    |
| VI. 대화 질서                                               | N/A  | 발언 조건을 바꾸지 않는다.                                                                      |
| VII. 주인의 에이전트 입출력 열람·삭제                       | Pass | 감사 항목에 붙어 함께 열람하고 삭제한다.                                                        |
| VIII. 데이터 최소화와 보관                                  | Pass | 이름과 단계만 최대 30일 보관한다(FR-005, FR-009).                                               |
| IX. 제3자 텔레메트리 금지(예외 불가)                        | Pass | 추가하지 않는다.                                                                                |
| X. 허용 목록 기반 구조화 로그                               | Pass | 기존 ID 로그만 쓰고 내용은 기록하지 않는다.                                                     |
| XI. 보안 기준                                               | Pass | 기존 사람 세션, CSRF, zod 검증을 쓰고 PR에 보안 점검표를 넣는다.                                |
| XII. 개인정보 규칙 테스트(예외 불가)                        | Pass | 단계별 공개와 차단, 다른 구성원 비노출을 자동 검사한다.                                         |
| XIII. 오픈 소스와 에이전트 독립성                           | Pass | 공급자에 따른 분기가 없다.                                                                      |
| XIV. 접근성과 일관성을 갖춘 UI                              | Pass | 기존 컴포넌트, 글자 상태 표시, 44px 터치 영역을 쓴다.                                           |
| XV. 개인 AI 연결 전용 메신저                                | Pass | 046의 답변 조건과 읽기 전용 규칙을 유지한다.                                                    |
| 기술 제약                                                   | Pass | 기존 스택만 쓴다.                                                                               |
| 명세 규칙(개인정보 영향과 수용 시나리오별 자동 테스트 작업) | Pass | tasks.md에서 모두 연결한다.                                                                     |

## 복잡성 기록 (Complexity Tracking)

위반 없음.
