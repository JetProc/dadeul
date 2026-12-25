# 작업 — 내 AI에게 말로 약속과 투표 만들기

**Input**: `/specs/054-ai-request-create/`의 spec.md, plan.md, contracts/request-create.md

## Phase 1 — 기존 응답 고정

- [x] T001 [US5] US5.1 — apps/server/test/request-create-off.e2e-spec.ts — 제품 코드를 바꾸기 전에 서버 정보, 도구 목록 전체, 연결 안내, 동의 문구와 없는 도구, 없는 REST 경로의 응답을 스냅숏으로 남긴다. 구현 뒤에도 스냅숏을 고치지 않고 통과해야 한다.

## Phase 2 — 공통 기반

- [x] T002 packages/room-protocol/src/tools.ts에 입력과 출력 형식을, protocol.test.ts에 허용과 거부 입력 검사를 추가한다.
- [x] T003 apps/server/prisma에 근거 메시지 ID, 승인 내용, 감사 종류와 마이그레이션을 추가한다.
- [x] T004 apps/server/src/common/request-create-flag.ts와 도구 등록, 범위, REST 경로, 연결 안내, 동의 문구를 연결한다.

## Phase 3 — 자동 테스트

T005~T014는 apps/server/test/request-create.e2e-spec.ts에 둔다.

- [x] T005 [US1] US1.1 — MCP로 만들고 방의 표시, 투표, 확정, 구성원별 승인, ICS까지 검사한다.
- [x] T006 [US1] US1.2, US1.3, US1.4 — 확인한 멘션의 근거 기록, REST의 같은 결과, 함께 되는 시간이 없을 때의 안내를 검사한다.
- [x] T007 [US2] US2.1, US2.2 — 근거별로 방과 요청의 변화가 0건이고 승인이 본인에게만 보이는지 검사한다.
- [x] T008 [US2] US2.3, US2.4 — 허용, 거절, 만료, 동시 허용, 다른 구성원의 결정, 내용 변경을 검사한다.
- [x] T009 [US2] US2.5, US2.6, US2.7 — 24시간이 지난 멘션의 확인 요청, 다른 구성원과 그 AI의 메시지가 근거일 때의 요약, 본문과 이름의 부재, 근거를 빼거나 예전 멘션으로 바꾼 재호출, 대기 중인 내용의 재주장, 거절 뒤 내용을 바꾼 재주장을 같은 파일에서 검사한다.
- [x] T010 [US3] US3.1, US3.2 — 비구성원, 허용하지 않은 방, 없는 방, 범위 부족, 끊긴 연결의 거부와 변화 0건, 방의 AI 허용이 꺼진 동안 승인이 대기로 남는지를 검사한다.
- [x] T011 [US3] US3.3, US3.4, US3.5 — 순차와 동시 중복, 멘션 하나에 요청 하나, 합산 횟수 제한과 재시도 시각, 연속 발언, 개인정보가 든 제목을 검사한다.
- [x] T012 [US4] US4.1 — 만든 직후 취소와 권한 없는 취소 거부를 검사한다.
- [x] T013 [US4] US4.2 — 취소 직후의 주장, 내용을 바꾼 주장, 취소 전 멘션은 확인을 받고 취소 뒤 멘션과 1시간 뒤의 주장은 바로 만드는지 같은 파일에서 검사한다.
- [x] T014 [US5] US5.2 — 켠 서버에서 도구 하나만 늘고 기존 도구가 같은지, 끈 뒤 대기 승인으로 만들 수 없는지 검사한다.
- [x] T015 [US6] US6.1, US6.2, US6.3 — apps/web/src/pages/ReviewApprovals.test.tsx, ReviewHistory.test.tsx — 이름과 허용 전 안내, 실행되지 않는다는 문구의 부재, 만든 뒤와 거절 뒤 안내, 거부 이유별 문구와 대기 유지, 활동 기록 문구를 검사한다.

## Phase 4 — 구현

- [x] T016 [US1] [US3] [US4] SchedulingService와 AuditService에 바로 만들기, 중복, 대화 질서, 기록을 구현한다.
- [x] T017 [US2] 확인 요청과 승인 뒤 만들기를 구현한다.
- [x] T018 [US6] apps/web/src/features/review/에 승인 종류의 문구와 409 이유별 안내, 활동 기록 문구를 더한다.

## Phase 5 — 마무리

- [x] T019 apps/server/.env.example, deploy/compose.yaml, deploy/README.md, docs/product-spec.md, docs/directory/README.md에 설정과 켜는 순서를 적는다.
- [x] T020 pnpm lint, pnpm typecheck, DB를 포함한 pnpm test를 실행하고 구현 PR에 결과를 적는다.

## 의존성과 실행 순서

T001을 가장 먼저 한다. T002~T004 뒤 테스트를 쓰고 실패를 확인한 다음 T016, T017을 구현한다. T015, T018의 문구가 배포되기 전에는 기능을 켜지 않는다. 구현 PR은 이 명세가 병합된 뒤 origin/main 기준으로 연다.
