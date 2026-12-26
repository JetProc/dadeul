# 구현 계획 — 057 백업 복구 뒤 로그인과 AI 연결 끊기

**Branch**: `fix/restore-sign-out` | **Date**: 2026-12-25 | **Spec**: [명세](./spec.md)

**Input**: `/specs/057-restore-sign-out/spec.md`

## 요약

`deploy/restore.sh`가 탈퇴와 사진을 다시 적용하는 기존 트랜잭션의 끝에 삭제문과 승인 만료를 더한다. 새 테이블, 마이그레이션, API, 화면은 없다.

## 기술 환경 (Technical Context)

**Language/Version**: Bash, PostgreSQL 17 SQL(`deploy/compose.yaml`)
**Primary Dependencies**: 새 의존성 없음
**Storage**: 기존 테이블에서 삭제만 한다
**Testing**: Vitest e2e. 실제 `restore.sh`와 실제 PostgreSQL을 쓰고 docker 명령만 가짜로 둔다
**Target Platform**: `deploy/`의 Docker Compose 서버 한 대
**Constraints**: 서비스를 열기 전에 끝난다. 실패하면 열지 않는다

## 실패한 복구 사본 정리

유지보수 잠금을 유지한 채 생성한 DB 이름과 OID를 기록한다. 교체 시도 전 실패에만 해당 사본을 확인해 제거한다. 이름 재사용이나 교체 결과가 불명확할 때는 자동 삭제하지 않는다. 정리 오류는 고정 문구로만 알리고 원래 종료 코드를 유지한다.

## 삭제 대상

`apps/server/prisma/schema.prisma`(7dcf870)와 대조했다.

| 요구사항 | 테이블                                                                                 | 함께 없어지는 것(외래 키 CASCADE)                    |
| -------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| FR-001   | `sessions`                                                                             | 없음                                                 |
| FR-002   | `agent_grants`                                                                         | `oauth_tokens`, `oauth_codes`, `agent_room_bindings` |
| FR-003   | `pairing_codes`, `connection_links`, `reply_prepares`, `pending_oauth_codes`           | 없음                                                 |
| FR-003   | `social_auth_flows`, `email_challenges`, `account_migration_proofs`, `native_handoffs` | 없음                                                 |

그대로 두는 것과 이유:

- `oauth_clients`: 앱의 공개 등록 정보다. 연결과 토큰이 없으면 접근할 수 없고, 남아 있어야 같은 앱이 다시 연결하기 쉽다.
- `oauth_assertions`, `reply_consumptions`: 이미 쓴 값의 재사용을 막는 기록이다. 지우면 보호가 약해진다.
- `invite_intents`: 로그인이나 AI 연결이 아니다. 방에 들어가려면 로그인, AI 연결, 참여 확인이 다시 필요하다.
- `vote_delegations`: 주인이 로그인한 상태에서 직접 눌러야 실행된다.
- `one_time_shares`: 주인이 "이번만 보내기"를 눌러야 나간다. 만든 뒤 최대 1시간이면 만료된다.
- `held_messages`: 주인이 승인해야 나간다. 원래 만료 시각을 따른다.

승인(FR-008): `approvals`에서 `pending`과 `approved`를 `expired`로 바꾼다. 서버가 기한이 지난 승인에 쓰는 상태와 같아 이력이 남고 일정 승인은 다시 요청할 수 있다. `approved`가 남으면 `askApprovalForAgent`가 같은 내용에 그 승인을 다시 쓴다.

## 구현 방식

- `restore.sh`가 만드는 `reconcile.sql`에서 사진 재적용 뒤, `COMMIT` 앞에 위 삭제문을 둔다. 지금도 이 파일이 실패하면 데이터베이스를 교체하지 않고 멈추므로 FR-004의 실패 순서를 그대로 따른다.
- 마이그레이션이 먼저 끝나므로 이전 버전의 백업에도 모든 테이블이 있다.
- 조건 없는 삭제와 만료라 다시 실행해도 결과가 같다(FR-005).
- 서버 프로세스의 메모리에 있던 실시간 접속은 서비스를 멈출 때 끊긴다.
- `deploy/README.md` 6절에 "복구 뒤 이용자에게 알릴 것"을 더한다(FR-006).

검토하고 쓰지 않은 방법:

- 해제 기록을 남겨 끊은 것만 다시 끊는 방법은 새 저장이 필요하고 주인이 만들지 않기로 했다.
- 현재 데이터베이스의 로그인과 연결을 복구한 데이터베이스로 옮기는 방법은 이용자가 다시 로그인하지 않아도 되지만, 백업에 없는 계정과 방을 가리킬 수 있고 현재 데이터베이스가 손상된 경우 쓸 수 없다.
- 복구한 뒤 서버가 켜질 때 지우는 방법은 서비스가 열린 뒤 지워질 틈이 생긴다.

## 헌법 점검 (Constitution Check)

| 원칙                              | 결과 | 근거                                                                                        |
| --------------------------------- | ---- | ------------------------------------------------------------------------------------------- |
| I. 서버에서 개인정보 보호 강제    | Pass | 되돌아온 AI 접근을 서버가 열리기 전에 없앤다. 새 전달 경로 없음                             |
| II. 공개 기본값, 숨긴 값, 만료    | N/A  | 공개 단계와 카드를 바꾸지 않는다. 설정이 백업 시점으로 돌아가는 것은 안내한다(FR-006)       |
| III. 외부 행동 승인               | N/A  | 외부 행동 없음                                                                              |
| IV. 카드 범위와 답변자 표시       | N/A  | 답변 경로를 바꾸지 않는다                                                                   |
| V. 방별 도구 권한                 | Pass | 방의 AI 허용을 모두 없애 주인이 다시 허용해야 한다                                          |
| VI. 대화 질서                     | N/A  | 발언 규칙을 바꾸지 않는다                                                                   |
| VII. 주인의 에이전트 입출력 열람  | N/A  | 새 입출력 경로 없음. 백업에 든 감사 기록은 그대로다                                         |
| VIII. 데이터 최소화와 보관        | Pass | 새 저장 없음                                                                                |
| IX. 제3자 텔레메트리 금지         | Pass | 새 통신 없음                                                                                |
| X. 로그                           | Pass | 정해진 문구만 출력한다(FR-007)                                                              |
| XI. 보안 기준                     | Pass | 인증 정보를 삭제만 한다. 구현 PR에 보안 검토 절을 넣는다                                    |
| XII. 개인정보 규칙 테스트         | Pass | 없어지는 것과 남는 것을 모두 시험한다(T001, T002, T008)                                     |
| XIII. 오픈 소스와 에이전트 독립성 | Pass | 연결 방식과 공급자를 가리지 않는다. 새 의존성 없음                                          |
| XIV. UI                           | N/A  | 화면 변경 없음                                                                              |
| XV. 개인 AI 연결 전용             | Pass | 연결이 끊기면 기존 읽기 전용 상태(046)가 적용된다                                           |
| 기술 제약                         | Pass | 기존 도구만 쓴다                                                                            |
| 명세 규칙                         | Pass | 개인정보 영향 절이 있고 US1의 시나리오마다 자동 시험이 있다. US2.1은 문서라 읽어서 확인한다 |

## 프로젝트 구조

- 문서: `specs/057-restore-sign-out/`
- 소스: `deploy/restore.sh`, `deploy/README.md`
- 테스트: `apps/server/test/account-deletion-restore.e2e-spec.ts`

## 되돌리기

삭제문을 빼면 이전 동작으로 돌아간다. 이미 복구하며 끊은 로그인과 연결은 되살릴 수 없고 이용자가 다시 로그인하고 연결한다.
