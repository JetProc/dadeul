# 구현 계획 — 내 사정 카드로 누구나 바로 쓰는 비서

**Branch**: `docs/spec-041-situation-card-assistant` | **Date**: 2026-12-18 | **Spec**: [명세](./spec.md)

**Input**: `specs/041-situation-card-assistant/spec.md`

## 요약

014의 위임 카드 저장·가공·만료 구조를 그대로 확장해 수동 입력 카드를 같은 저장소에 넣는다. 새 항목 `tastes`, `routines`, `remember`와 새 공개 단위를 `room-protocol`과 `privacy-guard`에 추가하고, 기본값은 모두 `none`으로 둔다. 서버의 결정론적 규칙으로 카드에서 바로 답할 수 있는 질문을 먼저 처리하고, 표현과 판단이 필요할 때만 039 보호 경로 안에서 LLM을 부른다. 카드 주인당 하루 무료 LLM 시도 10회를 세고, 카드가 없으면 규칙·모델을 호출하지 않으며, 연결한 AI가 있으면 서버 LLM을 건너뛴다. 마지막으로 035 연결 화면과 네 가지 방 프리셋·업그레이드 문구를 웹 화면에 연결한다.

## 기술 환경 (Technical Context)

**Language/Version**: TypeScript, Node.js 22, React
**Primary Dependencies**: 기존 `apps/server` NestJS 12·Prisma 7, `apps/web` React·Vite·TanStack Query·Zustand·Tailwind CSS v4, `packages/room-protocol` zod, `packages/privacy-guard`, `packages/native-bridge`(변경 없음). 새 의존성 없음.
**Storage**: PostgreSQL의 기존 `DelegationCard`와 방별 공개 설정 행을 확장하고, 카드 주인·날짜별 무료 사용 횟수 행을 추가한다.
**Testing**: Vitest. `packages/room-protocol`, `packages/privacy-guard`, `apps/server/test` e2e, `apps/web` 컴포넌트·문구 검사.
**Target Platform**: 웹 앱과 네이티브 셸의 WebView
**Project Type**: 웹·서버 모노레포
**Performance Goals**: 규칙으로 답할 수 있는 질문에서 모델·외부 검사 호출 0회. 무료 상한 초과 질문에서도 외부 호출 0회.
**Constraints**: 014 카드 원본 비저장, 010 공개 설정, 015 기본 비서, 035 연결 문장, 039 보호 파이프라인을 재사용한다. 공개·차단 규칙은 privacy-guard 결정론 코드와 Vitest로 증명한다. UI 문구는 쉬운 한국어, 시스템 글꼴, 이모지·"대리인"·개발 용어 금지.
**Scale/Scope**: 네 가지 방 종류 프리셋, 카드 항목 세 개 추가, 규칙 여섯 종류, 하루 무료 10회 기록, 화면 네 곳(카드 작성, 방 생성 프리셋, 업그레이드 안내, 오류·상한 안내).

## 헌법 점검 (Constitution Check)

| 원칙                                                        | 결과 | 근거                                                                                                                                                                                       |
| ----------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| I. 서버에서 개인정보 보호 강제(예외 불가)                   | Pass | `coarsenCard` 확장으로 공개·비공개를 나누고 서버 규칙·039 검사·출력 필터가 모든 답을 검사한다. 숨긴 값은 모델·다른 AI·클라이언트로 보내지 않는다.                                          |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)              | Pass | 기존 기본값 `time=availability`, `location=station`, `budget=none`, `food=none` 유지. 새 필드 `tastes`, `routines`, `remember`는 모두 `none` 기본. 만료 카드는 규칙·LLM 모두에서 제외한다. |
| III. 외부 행동 승인(예외 불가)                              | Pass | 새 외부 행동 없음. 캘린더·예약 등은 기존 주인 직접 승인 경로만 쓴다.                                                                                                                       |
| IV. 카드 범위와 답변자 표시                                 | Pass | 기본 비서는 방 공개 카드와 규칙 계산 결과만 말한다. 모든 메시지에 기본 비서·연결한 AI·사람·서버 답변자를 기록·표시한다.                                                                    |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용        | Pass | 질문과 카드 문구는 인용 데이터로만 전달하고 039 입력 검사를 거친다. 카드 조회·수정은 방 하나로 제한한다. 모델에 도구를 주지 않는다.                                                        |
| VI. 대화 질서                                               | Pass | 기존 012·036 발언 순서와 빈도 제한을 그대로 적용한다. 상한 초과·실패 고정 문구는 발언 횟수 규칙을 따른다.                                                                                  |
| VII. 주인의 에이전트 입출력 열람·삭제                       | Pass | 규칙 ID·공개 항목·LLM 입출력 참조를 018 주인 전용 감사 기록에 남기고 삭제할 수 있다. 숨긴 값 원문은 기록하지 않는다.                                                                       |
| VIII. 데이터 최소화와 보관                                  | Pass | 카드 원본을 저장하지 않고 014의 카드 행만 확장한다. 무료 사용 기록은 날짜별 횟수만 저장하고 제한 기간 종료 시 삭제한다. 새 필드마다 보관 기간을 명세에 적었다.                             |
| IX. 제3자 텔레메트리 금지(예외 불가)                        | Pass | 새 분석·추적 도구 없음. LLM 경로는 039·015의 기존 공급자 범위만 쓴다.                                                                                                                      |
| X. 허용 목록 기반 구조화 로그                               | Pass | 방·사용자 ID, 카드 버전, 규칙 ID, 결과 코드, 호출 횟수만 허용 목록으로 기록한다. 카드 값·질문·답변 본문은 금지한다.                                                                        |
| XI. 보안 기준                                               | Pass | 기존 세션·방 자격 검사를 확장하고 새 비밀 값·새 통신 구간이 없다. 카드 입력은 zod로 검증한다.                                                                                              |
| XII. 개인정보 규칙 테스트(예외 불가)                        | Pass | 새 항목 기본값 `none`, 공개·차단 양쪽, `restoreCard`, 공개 단위 변경, 모델 입력·로그 0건 테스트를 tasks.md에 넣었다.                                                                       |
| XIII. 오픈 소스와 에이전트 독립성                           | Pass | 공급자 독립적인 규칙·카드 스키마만 확장하고 공급자 코드는 어댑터에 둔다.                                                                                                                   |
| XIV. 접근성과 일관성을 갖춘 UI                              | Pass | 시스템 글꼴, 이모지·"대리인"·개발 용어 미사용, WCAG 2.2 AA 키보드·이름 검사를 tasks.md에 넣었다.                                                                                           |
| XV. 누구나 바로 쓰는 일상 메신저와 내 사정 카드             | Pass | 자기 AI 없이 카드만으로 규칙 답변이 가능하고, 자기 AI 연결은 비용 이동 업그레이드다. 네 가지 방 프리셋, 규칙 먼저·하루 10회 상한·카드 없음 안내·업그레이드 안내·039 경로를 모두 반영했다.  |
| 기술 제약                                                   | Pass | 기존 스택만 쓰고 UI는 `apps/web`에 둔다. 새 의존성·네이티브 기능 없음.                                                                                                                     |
| 명세 규칙(개인정보 영향과 수용 시나리오별 자동 테스트 작업) | Pass | 명세에 개인정보 영향 절이 있고 모든 US 시나리오에 ID·테스트 경로·기대 결과를 tasks.md에 연결했다.                                                                                          |

## 프로젝트 구조

- 문서 — `specs/041-situation-card-assistant/spec.md`, `plan.md`, `tasks.md`. 이 명세 PR은 제품 코드를 바꾸지 않는다.
- 카드 스키마 — `packages/room-protocol/src/delegation-card.ts`와 `delegation-card.test.ts`에 `tastes`, `routines`, `remember`를 선택 항목으로 더한다.
- 개인정보 규칙 — `packages/privacy-guard/src/policy.ts`에 새 공개 단위를 더하고 `coarsen.ts`, `coarsen.test.ts`의 `coarsenCard`·`restoreCard`·`parseRoomPrivacySettings`를 확장한다. 새 `situation-card-rules.ts`와 테스트에서 R1–R6 판정, 공개·차단, 숨긴 값 미노출을 검증한다.
- 서버 — `apps/server`의 기존 카드·공개 설정·기본 비서·039 경로에 수동 카드 API, 규칙 우선 처리, 무료 사용 기록, 연결한 AI 건너뛰기를 연결한다. e2e는 `apps/server/test/situation-card.e2e-spec.ts`에 둔다.
- 웹 — `apps/web`에 카드 작성·공개 단위 확인 화면, 방 프리셋, 업그레이드 문구, 035 연결 문장 진입을 추가하고 컴포넌트·문구 테스트를 둔다.
- 마이그레이션 — 카드 행의 JSON 확장은 기존 열을 쓰고, 무료 사용 기록 테이블을 추가한다. 014·010의 기존 데이터는 새 필드 기본값 `none`으로 읽는다.

## 복잡성 기록 (Complexity Tracking)

| 위반 항목 | 필요한 이유 | 더 단순한 대안이 어려운 이유 |
| --------- | ----------- | ---------------------------- |
| 없음      | —           | —                            |
