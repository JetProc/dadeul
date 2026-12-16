# 구현 계획 — 위임 카드 수신과 공개 단계별 저장

**Branch**: `docs/spec-014-delegation-card-ingest` | **Date**: 2026-12-16 | **Spec**: [명세](./spec.md)

**Input**: `/specs/014-delegation-card-ingest/spec.md`, [조사](./research.md)

## 요약

- **무엇** — `card.update` MCP 도구, 공개 단계 저장, 만료 정리, 공개 부분만 주는 읽기.
- **대상** — 에이전트를 연결한 구성원과 그 방의 다른 구성원.
- **핵심 경험** — 에이전트가 보낸 카드 중 주인이 허락한 만큼만 방에 드러나고 나머지는 서버 계산에만 쓰인다.
- **참고** — 제품 명세 §3, `coarsenCard`와 테스트, [013 계획](../013-mcp-server-oauth/plan.md)의 도구 실행 순서.
- **기존 기능** — `DelegationCard` 테이블, `RoomPrivacySettings`·`parseRoomPrivacySettings`, 003의 구성원 검사.
- **실행 환경** — 로컬과 CI의 PostgreSQL. 외부 접속은 [검증 계획](./quickstart.md) C단계에서만.

## 기술 환경 (Technical Context)

- Node.js 22, TypeScript 6, NestJS 12, Prisma 7, PostgreSQL, zod 4, Vitest. 새 의존성 없음.
- 정리 작업은 서버 시작 시 등록하는 `setInterval`과 시작 직후 1회 실행으로 처리한다(E1 주기). 별도 스케줄러 패키지를 추가하지 않는다.
- 읽기 쿼리는 항상 `validUntil > now` 조건을 포함한다.

## 헌법 점검 (Constitution Check)

| 원칙                           | 결과 | 근거                                                                                                                                           |
| ------------------------------ | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| I. 서버가 개인정보 보호를 강제 | Pass | 저장 전에 `coarsenCard`를 거치고 비공개 부분은 응답 직렬화 경로에서 접근할 수 없는 별도 서비스로만 읽는다.                                     |
| II. 공개 기본값·숨긴 값·만료   | Pass | 단계가 없거나 잘못되면 `parseRoomPrivacySettings`의 기본값. 모든 읽기에서 만료 제외, 정리 작업 삭제. 상시 규칙은 E4 전까지 모델에 주지 않는다. |
| III. 외부 행동 승인            | N/A  | 외부 행동이 없다.                                                                                                                              |
| IV. 답변자                     | N/A  | 방에 말하지 않는다.                                                                                                                            |
| V. 방 메시지와 권한            | Pass | 013의 방 범위 검사를 쓴다. 대리인 모델 입력 구성은 #5에서 공개 부분만으로 정한다.                                                              |
| VI. 대화 질서                  | N/A  | 자동 발화가 없다.                                                                                                                              |
| VII. 감사 기록                 | 조건 | `card.update` 입력과 응답의 기록 형식은 013 D7과 함께 정한다. 결정 전 구현 PR을 병합하지 않는다.                                               |
| VIII. 최소화·보관              | Pass | 원본 없이 두 부분만 저장한다(E3 (a)). 만료·퇴장·방 삭제·계정 삭제 시 삭제. 공개 단계는 퇴장·방 삭제 시 삭제.                                   |
| IX. 텔레메트리 금지            | Pass | 외부 호출이 없다.                                                                                                                              |
| X. 로그                        | Pass | 항목 이름과 결과 코드만 기록한다.                                                                                                              |
| XI. 보안                       | Pass | 013의 인증을 그대로 쓴다. privacy-guard를 바꾸면 보안 점검표를 넣는다. 저장 암호화는 E5.                                                       |
| XII. 개인정보 규칙 테스트      | Pass | 단계별 공개·차단과 기본값, 만료 양쪽을 Vitest로 검증한다(T005–T013).                                                                           |
| XIII. 라이선스·독립성          | Pass | 공급자별 코드가 없다. 응답 스키마를 추가하면 room-protocol(Apache-2.0)에 둔다.                                                                 |
| XIV. 접근성·일관성             | N/A  | 화면이 없다. 설정 화면은 #8.                                                                                                                   |
| 기술 제약                      | Pass | 목록 안의 스택만 쓴다.                                                                                                                         |
| 명세 규칙                      | Pass | 개인정보 영향과 시나리오별 자동 테스트를 정의했다.                                                                                             |

## 설계

### 데이터 모델

- `RoomPrivacySetting(roomId, userId)` 신설(E2 (a)): `levels` Json, `scope`, `fullRoomConsentAt`, `updatedAt`. 읽을 때 항상 `parseRoomPrivacySettings`를 거친다. `RoomMember` 삭제와 방 삭제 시 함께 삭제.
- `DelegationCard`에 사용자 관계(`onDelete: Cascade`)를 추가해 계정 삭제 시 지운다. 퇴장 시 삭제는 003의 퇴장 처리에서 같은 트랜잭션으로 한다.
- 원본 카드, 받은 시각 외의 메타데이터, 에이전트 식별자는 저장하지 않는다(E7 (a)).

### `card.update` 실행 순서

1. 013의 토큰·대상·범위 확인.
2. `CardUpdateInput` 파싱 → `input.room_id === input.card.room_id` 확인.
3. `valid_until`이 지금 이후이고 E1 최대 기간 안인지 확인.
4. 구성원 자격과 D3 방 범위 확인. 실패는 `not_found`.
5. 주인·방의 설정을 읽어 `parseRoomPrivacySettings` → `coarsenCard(card, levels)`.
6. 한 트랜잭션에서 `DelegationCard` upsert(통째로 대체).
7. 응답: `{ room_id, valid_until, public_fields: [...], private_fields: [...] }`.

### 단계 변경 시 재계산 (E3 (a))

설정 변경 트랜잭션 안에서 저장된 카드가 있으면 두 부분을 합쳐 원래 카드를 복원하고 새 단계로 다시 자른다.
복원 규칙: 각 항목은 공개·비공개 중 있는 쪽을 쓴다. 바쁜 구간은 비공개의 `busy_reasons`가 있으면 그것을, 없으면 공개의 `busy_reasons`를 쓰고 공개의 `busy`는 버린다.
복원 함수는 `packages/privacy-guard`에 `restoreCard(coarsened)`로 추가하고 `coarsenCard(restoreCard(x), levels)`가 모든 단계 조합에서 직접 자른 결과와 같음을 테스트한다.

### 읽기 경로

- `GET /rooms/:roomId/cards` — 구성원에게 만료되지 않은 카드의 공개 부분 목록 `{ cards: [{ user_id, public, valid_until }] }`(E6 (a)).
- `CardPrivateReader` — 서버 내부 서비스. 컨트롤러·게이트웨이·MCP 도구에서 주입하지 않도록 모듈 경계를 두고 테스트로 확인한다. #6의 후보 계산과 예산 범위 검사만 사용한다.

## 프로젝트 구조

- `apps/server/src/cards/` — 도구 처리, 설정 저장, 정리 작업, 공개 읽기 컨트롤러, 내부 읽기 서비스.
- `packages/privacy-guard/src/coarsen.ts` — `restoreCard` 추가와 테스트.
- `packages/room-protocol/src/tools.ts` — `card.update` 응답 스키마.
- `apps/server/prisma/` — 모델 변경과 마이그레이션.
- `apps/server/test/cards.e2e-spec.ts`.

## 복잡성 기록 (Complexity Tracking)

헌법 예외 요청 없음. VII은 013 D7 결정에 따라 Pass가 된다.
