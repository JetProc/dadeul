# 작업 — 057 백업 복구 뒤 로그인과 AI 연결 끊기

**Input**: `/specs/057-restore-sign-out/`의 spec.md, plan.md

이 명세와 #315가 병합된 뒤 최신 `main`에서 시작한다. 시험 데이터는 모두 지어낸 것을 쓴다. 운영 서버와 운영 백업에는 접속하지 않는다.

## Phase 1 — User Story 1 끊은 접근은 돌아오지 않는다 (Priority: P1)

자동 시험은 실제 `deploy/restore.sh`와 실제 PostgreSQL로 실행하고 docker 명령만 가짜로 둔다. 구현 전에 T001이 실패하는 것을 먼저 확인한다.

- [x] T001 [US1] US1.1, US1.2, US1.3: `apps/server/test/account-deletion-restore.e2e-spec.ts`에서 plan.md의 삭제 대상과 CASCADE 대상 테이블마다 한 줄 이상 든 백업을 복구하고, 서비스를 시작하는 시점에 모두 0건인지 확인한다. 테이블은 실제 마이그레이션 SQL로 만든다(FR-001~FR-004)
- [x] T002 [US1] US1.4, US1.7: 같은 파일에서 계정, 로그인 수단, 방과 참여, 메시지, 카드, 기억이 남고 탈퇴와 사진 재적용의 기존 시험이 그대로 통과하는지 확인한다(FR-004)
- [x] T003 [US1] US1.5: 같은 파일에서 삭제문이 실패하는 백업을 복구하면 종료 코드가 1이고, 현재 데이터베이스가 그대로이며, 교체와 서비스 시작이 없고, 출력에 지어낸 해시가 없는지 확인한다(FR-004, FR-007)
- [x] T009 [US1] US1.5: `apps/server/test/account-deletion-restore.e2e-spec.ts`에서 실패한 사본 부재, 원본 보존, 이름 재사용과 교체 오류 시 삭제 차단, 정리 오류 비공개를 확인하고 `deploy/restore.sh`와 복구 안내에 반영한다(FR-004, FR-007)
- [x] T004 [US1] US1.6: 같은 파일에서 복구한 데이터베이스에 새 로그인과 AI 연결을 넣고 같은 백업을 다시 복구해 결과가 같은지 확인한다(FR-005)
- [x] T005 [US1] `deploy/restore.sh`의 재적용 트랜잭션 끝에 plan.md의 삭제문을 더한다(FR-001~FR-005, FR-007)
- [x] T008 [US1] US1.8: 같은 파일에서 상태가 다섯 가지인 승인이 든 백업을 복구하면 `pending`과 `approved`만 `expired`가 되는지 확인하고, `deploy/restore.sh`에 반영한다(FR-008)

## Phase 2 — User Story 2 이용자 안내 (Priority: P2)

- [x] T006 [US2] US2.1: `deploy/README.md` 6절에 로그인과 AI 연결이 모두 끊긴다는 것과 FR-006의 알릴 항목을 적고, 항목이 모두 있는지 명세와 대조한다. 자동 시험은 없고 읽어서 확인한다

## Phase 3 — 마무리

- [x] T007 임시 데이터베이스에 전체 마이그레이션을 적용하고 실제 `deploy/backup.sh`(`pg_dump`)와 `deploy/restore.sh`를 이어서 실행한다. 복구한 데이터베이스로 서버를 켜 백업 전의 로그인과 AI 토큰이 401로 거부되는지 손으로 확인한다. docker 명령을 로컬 명령으로 대신했다면 PR에 적는다(SC-001)

## 의존성과 실행 순서

T001~T004와 T008의 시험을 먼저 쓰고 T005로 통과시킨다. T006은 따로 할 수 있다. T007은 T005 뒤에 한다. 구현 PR 하나에 모두 담는다.
