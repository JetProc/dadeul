# 구현 계획 — 공개 카드 기반 후보 시간 계산

**Branch**: `docs/spec-016-candidate-times` | **Date**: 2026-12-16 | **Spec**: [명세](./spec.md)

**Input**: `/specs/016-candidate-times/spec.md`

## 요약

`apps/server/src/scheduling/`에 `computeCandidates(request, members, options)` 순수 함수를 둔다. 요청 시간대의 30분 격자로 후보 자리를 만들고 구성원별 공개 시간 구간과 비교해 상태를 정한 뒤 FR-004 순서로 겹치지 않는 상위 3개를 고른다.
입력 타입을 `PublicCard`의 시간 필드로 좁혀 비공개 영역이 들어올 길을 막는다.

## 기술 환경 (Technical Context)

**Language/Version**: Node.js 22, TypeScript 6
**Primary Dependencies**: `@dadeul/privacy-guard`(타입 `PublicCard`), `@dadeul/room-protocol`(타입 `AvailabilitySlot`). 시간대 계산은 Node 내장 `Intl.DateTimeFormat`만 쓴다. 새 의존성 없음.
**Storage**: N/A
**Testing**: Vitest 단위 테스트(`*.spec.ts`)와 `tsc --noEmit` 타입 검사(`@ts-expect-error`)
**Target Platform**: 방 서버(`apps/server`)
**Project Type**: 서버 내부 모듈
**Performance Goals**: SC-003. 20명 × 200구간 × 31일(격자 1,488칸)에서 1초 이내
**Constraints**: 입출력·시계·로그 접근 금지(FR-008). 입력을 변경하지 않는다.
**Scale/Scope**: 함수 하나와 타입, 오류 코드. NestJS 모듈, 컨트롤러, MCP 도구 연결은 #7(017)에서 한다.

## 헌법 점검 (Constitution Check)

[헌법 1.0.0](../../.specify/memory/constitution.md) 기준으로 조사 전과 설계 후 두 번 대조했다. 판정은 같다.

| 원칙                                                        | 결과 | 근거                                                                                                                                                                   |
| ----------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I. 서버에서 개인정보 보호 강제(예외 불가)                   | Pass | 입력 타입이 공개 영역 시간 필드만 받는다(FR-005). 비공개 값은 컴파일 단계에서 막고 테스트로 확인한다(US3.4).                                                           |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)              | Pass | `valid_until <= now` 카드는 `unknown`으로 무시한다(US3.1). 시간 공개 `none` 구성원은 공개 시간 정보가 없어 `unknown`이다(US3.2). 결과에 숨긴 값이 없다(US3.3, SC-002). |
| III. 외부 행동 승인(예외 불가)                              | N/A  | 외부 행동이 없다.                                                                                                                                                      |
| IV. 카드 범위와 답변자 표시                                 | N/A  | 메시지를 만들지 않는다. 결과를 방에 표시하는 답변자 처리는 #7이 맡는다.                                                                                                |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용        | N/A  | 방 메시지와 모델 입력이 없다. 호출자가 한 방의 구성원만 넘긴다는 조건은 #7에서 검증한다.                                                                               |
| VI. 대화 질서                                               | N/A  | 발언이 없다.                                                                                                                                                           |
| VII. 주인의 에이전트 입출력 열람·삭제                       | N/A  | 에이전트 입출력 경로가 없다.                                                                                                                                           |
| VIII. 데이터 최소화와 보관                                  | Pass | 저장 필드가 없다.                                                                                                                                                      |
| IX. 제3자 텔레메트리 금지(예외 불가)                        | Pass | 네트워크 호출과 의존성을 추가하지 않는다.                                                                                                                              |
| X. 허용 목록 기반 구조화 로그                               | Pass | 로그를 추가하지 않는다.                                                                                                                                                |
| XI. 보안 기준                                               | Pass | 인증, 세션, privacy-guard를 변경하지 않는다. 범위 상한(US4.1)으로 과도한 계산을 막는다.                                                                                |
| XII. 개인정보 규칙 테스트(예외 불가)                        | Pass | 구성원별 상태를 정하는 서버 코드이므로 허용(US1, US3.3의 바쁜 시간 반영)과 차단(US3.1–3.4, SC-002)을 모두 Vitest로 검증한다.                                           |
| XIII. 오픈 소스와 에이전트 독립성                           | Pass | `apps/server`(AGPL-3.0) 안에 두며 공급자 코드가 없다.                                                                                                                  |
| XIV. 접근성과 일관성을 갖춘 UI                              | N/A  | UI가 없다.                                                                                                                                                             |
| 기술 제약                                                   | Pass | 기존 스택과 Node 내장 API만 쓴다.                                                                                                                                      |
| 명세 규칙(개인정보 영향과 수용 시나리오별 자동 테스트 작업) | Pass | 개인정보 영향 표가 있고 시나리오마다 tasks.md에 테스트 작업이 있다.                                                                                                    |

## 0단계 — 조사

- `PublicCard`(`packages/privacy-guard/src/coarsen.ts`)는 시간 공개 단계에 따라 `availability`(free·tentative), `busy`(제목 없음, `availability` 단계), `busy_reasons`(제목 포함, `details` 단계)를 담는다. 세 필드의 시각만 쓴다.
- `Timestamp`(`packages/room-protocol/src/time.ts`)는 오프셋이 필수이므로 `Date.parse`로 실제 시각을 얻는다. 구간은 `[start, end)` 반열림이다.
- IANA 시간대의 현지 날짜·시각과 오프셋은 `Intl.DateTimeFormat(..., { timeZone, hourCycle: 'h23', ... }).formatToParts`로 구한다. 알 수 없는 시간대는 `RangeError`가 나므로 `invalid_time_zone`으로 바꾼다.

## 1단계 — 설계

### 타입

```ts
type CandidateCard = Pick<PublicCard, 'valid_until' | 'availability' | 'busy'> & {
  busy_reasons?: ReadonlyArray<{ start: string; end: string }>;
};
interface CandidateMember { member_id: string; card: CandidateCard | null }
interface CandidateRequest {
  date_from: string; date_to: string;          // YYYY-MM-DD, time_zone 기준, 양 끝 포함
  duration_minutes: number;                    // 30의 배수, 30–1440
  window?: { start: string; end: string };     // HH:mm, end < start면 자정을 넘는다
  time_zone: string;                           // IANA
}
interface Candidate {
  start: string; end: string;                  // time_zone 오프셋 표기
  free: string[]; tentative: string[]; unavailable: string[]; unknown: string[];
}
computeCandidates(request, members, { now: Date; limit?: 1 | 2 | 3 }): Candidate[]
class CandidateRequestError extends Error { code: 'invalid_duration' | ... }
```

`busy_reasons`는 `start`·`end`만 요구하는 구조 타입으로 받아 제목이 있어도 읽지 않는다. 결과 객체는 새로 만들어 입력 값을 참조하지 않는다.
TypeScript는 구조적 타입이라 `PrivateCard` 변수도 `Pick<PublicCard, ...>`에 할당된다. 그래서 `card` 타입에 `standing_rules?: never; origin?: never; food?: never; budget?: never`를 더해 카드 객체 전체를 넘기는 실수를 컴파일 오류로 만든다(US3.4).
공개·비공개 시간 필드는 모양이 같아 호출자가 비공개 영역에서 시간 필드만 골라 넘기는 것은 타입으로 막을 수 없다. 이 경로는 저장된 공개 영역만 읽는다는 017의 테스트로 막는다.
`PublicCard`에 명목 타입(brand)을 붙이는 방법은 privacy-guard 변경이 필요하므로 이 명세에서 다루지 않는다.

### 계산 순서

1. 요청을 검증한다(FR-007). 구성원 ID 중복도 확인한다.
2. 구성원마다 유효 카드 여부와 공개 시간 정보 유무로 `unknown`을 먼저 가린다. 나머지는 `free` 구간, `free ∪ tentative` 구간, 바쁜 구간을 각각 정렬·병합한다.
3. `date_from`–`date_to`의 현지 날짜마다 00:00부터 30분 간격으로 자리를 만든다. 창이 있으면 창 시작부터 창 끝(자정을 넘으면 다음 날)까지 안에 완전히 들어가는 자리만 남긴다. 현지 시각을 실제 시각으로 바꿀 때 해당 날짜 오프셋을 쓰고, 왕복 변환이 같지 않은 시각(일광 절약 공백)은 버린다. `now`보다 이른 자리도 버린다.
4. 자리마다 구성원 상태를 FR-003 순서로 정하고 `free`·`tentative`가 모두 0이면 버린다.
5. FR-004로 정렬하고 앞에서부터 이미 고른 후보와 겹치지 않는 자리를 `limit`개까지 고른다.

병합 구간에 대해 자리마다 이진 탐색을 쓰면 SC-003 규모에서 약 6만 회 비교로 충분하다.

## 프로젝트 구조

- 문서 — `specs/016-candidate-times/`에 spec.md, plan.md, tasks.md를 둔다. 조사와 계약은 이 계획에 포함한다.
- 소스 — `apps/server/src/scheduling/candidates.ts`(함수와 타입), `apps/server/src/scheduling/time-zone.ts`(현지 시각 변환), 같은 위치의 `candidates.spec.ts`, `time-zone.spec.ts`, 타입 검사 전용 `apps/server/test/candidates.type-test.ts`. NestJS 모듈 등록은 017에서 한다.

## 복잡성 기록 (Complexity Tracking)

헌법 예외 없음.
