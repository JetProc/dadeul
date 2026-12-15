# 구현 계획 — [FEATURE]

**Branch**: `[###-feature-name]` | **Date**: [DATE] | **Spec**: [명세](./spec.md)

**Input**: `/specs/[###-feature-name]/spec.md`

<!-- /speckit-plan으로 제목과 본문을 한국어로 작성한다. 코드, 식별자, 도구 표식은 유지한다. -->

## 요약

[핵심 요구사항과 조사에서 선택한 구현 방법]

## 기술 환경 (Technical Context)

<!-- 미정인 값은 NEEDS CLARIFICATION으로 표시한다. -->

**Language/Version**: [언어와 버전]
**Primary Dependencies**: [주요 의존성]
**Storage**: [저장소 또는 N/A]
**Testing**: [테스트 도구와 범위]
**Target Platform**: [대상 환경]
**Project Type**: [프로젝트 유형]
**Performance Goals**: [성능 목표]
**Constraints**: [제약 조건]
**Scale/Scope**: [규모와 범위]

## 헌법 점검 (Constitution Check)

0단계 조사 전 통과하고 1단계 설계 후 재점검한다. 각 행에 Pass, N/A(이유 필수), Fail과 근거를 적는다.
예외 불가 항목이 실패하면 중단한다. 그 외 실패는 복잡성 기록에 사유를 적고 프로젝트 소유자의 수락을 받는다.
점검을 통과해야 tasks.md를 생성할 수 있다.

| 원칙 | 결과 | 근거 |
| --- | --- | --- |
| I. 서버에서 개인정보 보호 강제(예외 불가) | | |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가) | | |
| III. 외부 행동 승인(예외 불가) | | |
| IV. 카드 범위와 답변자 표시 | | |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용 | | |
| VI. 대화 질서 | | |
| VII. 주인의 에이전트 입출력 열람·삭제 | | |
| VIII. 데이터 최소화와 보관 | | |
| IX. 제3자 텔레메트리 금지(예외 불가) | | |
| X. 허용 목록 기반 구조화 로그 | | |
| XI. 보안 기준 | | |
| XII. 개인정보 규칙 테스트(예외 불가) | | |
| XIII. 오픈 소스와 에이전트 독립성 | | |
| XIV. 접근성과 일관성을 갖춘 UI | | |
| 기술 제약 | | |
| 명세 규칙(개인정보 영향과 수용 시나리오별 자동 테스트 작업) | | |

## 프로젝트 구조

- 문서 — `specs/[###-feature]/` 아래에 명세와 계획, 0단계 research.md, 1단계 data-model.md, quickstart.md, contracts/를 둔다. 2단계 tasks.md는 /speckit-tasks에서 생성한다.
- 소스 — [저장소 루트 기준으로 실제 변경 경로와 테스트 위치, 구조 선택 이유를 적는다.]

## 복잡성 기록 (Complexity Tracking)

<!-- 헌법 점검에서 정당화가 필요한 위반이 있을 때만 작성한다. -->

| 위반 항목 | 필요한 이유 | 더 단순한 대안이 어려운 이유 |
| --- | --- | --- |
| [원칙] | [필요성] | [대안과 제약] |
