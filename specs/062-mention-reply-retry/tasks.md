# 작업 — 개인 지목 답장 재시도

[명세](./spec.md)와 [계획](./plan.md)의 헌법 점검을 바탕으로 작성했다. 코드와 자동 시험은 명세 병합 뒤 별도 구현 PR에서 확인했다. 경로별 기존 회귀 시험은 유지하고 062 전용 서버 시험에서 실제 전송과 판정 횟수를 함께 검증했다. 최초 실패는 준비 경로와 비교 모듈 부재, 061 교차 실행과 메시지 저장 경로 검사에서 확인했다. 보류·거부·만료 시험을 각각 구현 전에 실행하지는 않았다.

## 준비와 공통 기반

- [x] T001 021·028·035·039·046·055·061과 `packages/room-protocol/src/tools.ts`를 대조한다. 격리 PostgreSQL과 합성 계정을 준비하고 `apps/server/test/mention-reply-retry.e2e-spec.ts`에 단일 전송의 게시·방송·보류·감사·남은 발언 횟수·검사 비용을 측정하는 대조군을 둔다.
- [x] T002 `apps/server/src/mcp/mention-reply-retry.spec.ts`에서 준비 요청의 엄격한 입력과 인증, 헤더 부재, 중복·형식 오류, 시간 경계, 대상 외 호출, 같은 입력의 경로별 비교와 비밀값 비노출 시험을 먼저 작성한다.
- [x] T003 T002 실패 확인 뒤 `apps/server/src/mcp/mention-reply-retry.ts`에 준비와 게시를 구분하는 요청 단위 파싱과 입력 비교를 구현한다. 기존 도구 스키마는 유지한다.

## US1 — 한 전송의 중복 방지 (P1)

- [x] T004 [US1] US1.1 — `apps/server/test/mention-reply-retry.e2e-spec.ts`에서 준비 시 게시·방송·승인·유료 검사 0건을 확인한다. 한 번 준비한 뒤 MCP와 REST 각각 및 양방향 교차로 응답 유실 후 순차 재시도를 검증한다. 같은 게시 ID와 원 호출 한 건의 효과만 남아야 한다.
- [x] T005 [US1] US1.2 — `apps/server/test/mention-reply-retry.e2e-spec.ts`에서 두 탭에 해당하는 독립 클라이언트와 같은 DB의 두 서버가 동시에 호출하도록 한다. 선점자는 하나이고 나머지는 완료 결과 또는 기존 unavailable만 받는다. 임의 대기 대신 검사·커밋 경계에서 순서를 제어한다.
- [x] T006 [US1] US1.3 — `apps/server/test/{conversation-order,mention-reply-retry}.e2e-spec.ts`에서 새 식별자의 동일 문구, 대리인의 선행 답, 사람 발언 전후, 연속 3건과 10분 직전·정각·직후를 시험한다. 추가 발언만 기존 상한에 세고 첫 답 면제를 반복하지 않는다.
- [x] T007 [US1] US1.4 — `apps/server/test/mention-reply-retry.e2e-spec.ts`에서 같은 식별자의 문구·공백·방·원문 변경을 순차·동시로 검증한다. 충돌 시 기존 결과 반환과 새 처리가 없어야 한다.
- [x] T008 [US1] T004–T007을 기준으로 `apps/server/prisma/schema.prisma`와 마이그레이션에 유일 제약·만료 인덱스·삭제 규칙을 추가한다. `apps/server/src/mcp/`의 두 컨트롤러와 공통 도구 처리에 서버 발급과 기존 행만 조건부로 선점하는 게시·권한 검사를 연결하고 `apps/server/src/chat/messages.service.ts`에서 게시·감사·완료를 함께 확정한다.

## US2 — 보류와 실패 처리 (P1)

- [x] T009 [US2] US2.1 — `apps/server/test/{output-gate,mention-reply-retry}.e2e-spec.ts`에서 보류 재시도와 두 탭의 승인·수정·거절·만료를 경합시킨다. 보류 한 건, 최종 게시 최대 한 건, 거절·만료 후 게시 0건과 유효 기간 내 최초 held 반환을 확인한다. 전송 기한이 지나도 남은 보류 기한 내 주인 승인은 가능하며 승인 자체의 검사 비용은 재시도 비용과 분리한다.
- [x] T010 [US2] US2.2 — `apps/server/test/mention-reply-retry.e2e-spec.ts`에서 거부·가림·발언 제한·감사 삭제 뒤 최초 결과를 확인한다. 검사 예약과 호출, 중립 안내, 감사, 발언 차감이 대조군보다 늘지 않아야 한다.
- [x] T011 [US2] US2.3 — `apps/server/test/mention-reply-retry.e2e-spec.ts`에서 효과 발생 전 실패, 감사 실패, 검사 시작 뒤 중단, 불명확한 커밋, 확정 뒤 방송 전 종료를 분리한다. 안전한 실패만 재선점하고 나머지는 결과 확인 또는 중단한다.
- [x] T012 [US2] US2.4 — `apps/server/test/mention-reply-retry.e2e-spec.ts`에서 제어한 시계로 서버 발급 후 한 시간 직전·정각·직후, 잠금 대기 중 만료, 정리 후 재도착을 시험한다. 만료된 실행과 재전송은 모두 변경 0건이다.
- [x] T013 [US2] T009–T012를 기준으로 `apps/server/src/chat/messages.service.ts`와 `apps/server/src/mcp/mention-reply.service.ts`의 보류·거부·안내·감사 처리와 완료를 묶고, 만료 정리와 안전한 실패만 다시 처리하는 조건을 구현한다. 기존 `apps/server/src/privacy/held-messages.service.ts`의 본인 승인 경계를 검증한다.

## US3 — 권한과 호환성 (P1)

- [x] T014 [US3] US3.1 — `apps/server/test/mention-reply-retry.e2e-spec.ts`에서 정상 갱신은 허용하고 다른 계정, 같은 공급자 재연결, 허용 철회 후 재허용, 퇴장 후 재참여에는 기존 결과 노출·재게시 0건을 검증한다.
- [x] T015 [US3] US3.2 — `apps/server/test/mention-reply-retry.e2e-spec.ts`에서 검사·잠금·결과 반환 중 권한 축소, 원문 변경·삭제, 주인 확인 문장 제외, 계정·방 삭제를 검증한다. 유효 대상만 허용하고 삭제된 참조와 민감한 로그가 남지 않아야 한다.
- [x] T016 [US3] US3.3 — `apps/server/test/{mcp,owner-context-off,request-create-off,mention-all}.e2e-spec.ts`와 `apps/server/test/mention-reply-retry.e2e-spec.ts`에서 기존 호출, 의도적인 추가 발언, 전체 지목, 도구 목록·스키마·응답·오류·플래그를 기존 스냅숏 갱신 없이 대조한다. 061 재요청이 처리 중·보류·완료 확인과 겹쳐도 자동 실행이나 개인 진행·공지 재발행이 없어야 한다. 사람으로만 지목된 주인의 답장이 처리 중이어도 선택된 AI는 한 번 답하고 같은 주인의 중복 실행은 막아야 한다.
- [x] T017 [US3] US3.4 — `packages/agent-sdk/src/personal-reply.test.ts`와 `apps/server/test/mention-reply-retry.e2e-spec.ts`에 합성 호출자 두 개와 미지원 서버·헤더 미보존 경로를 둔다. 공유 실패·계정 전환·혼합 배포·롤백 시 자동 재전송과 무식별자 전환이 0건인지 검증한다. 실제 외부 비서의 동작은 이 시험의 보장 범위에서 제외한다.
- [x] T018 [US3] US3.5 — `apps/server/test/mention-reply-retry.e2e-spec.ts`와 `packages/agent-sdk/src/personal-reply.test.ts`에서 준비 실패·응답 유실과 준비 성공 후 최초 게시 전 유실을 나눠 시험한다. 전자는 자동 재준비·게시 0건이다. 후자는 정상 갱신만 허용하며 철회 후 재허용, 재연결, 계정 전환, 원문 변경 시 두 경로 모두 검사 비용·게시·보류 0건이다. 게시 확정 후 응답 유실은 T014와 대조한다.
- [x] T019 [US3] US3.6 — `apps/server/test/mention-reply-retry.e2e-spec.ts`에서 계정·방·원문 삭제 시 전송 행이 남지 않는지 확인한다. 기한 내 다른 유효한 방·원문을 지정해도 두 경로 모두 새 처리와 결과 노출은 0건이다. 두 주인이 함께 지목된 경우 타인의 값과 미발급 값의 오류 코드·본문·효과가 같고 본인의 새 지시는 허용돼야 한다.
- [x] T020 [US3] T014–T019를 기준으로 `apps/server/src/mcp/`에서 접수·저장·반환 시 원 권한과 현재 권한을 대조한다. `docs/assistant-wakeup.md`에 지원 조건과 결과 불명 시 본인 확인, 자동 재전송 중단, 배포·롤백 순서를 기록한다.

## 통합 검증

- 격리 PostgreSQL 마이그레이션과 스키마 일치, 린트·타입 검사·빌드 및 전체 시험을 확인했다. Vitest 2,030건과 소개 페이지 시험 37건이 통과했다. 기존 기능 조합에 따른 조건부 제외는 2건이다. 응답 보호 회귀 41건도 통과했다.

- 061의 별도 구현 #373(b49b99b)과의 경합은 해당 변경을 합성한 격리 트리에서 확인했다. 재요청 전이나 입력 검사 중에 준비·처리·게시·보류된 답을 선택된 AI와 사람으로만 지목된 주인으로 나눠 열 가지 순서로 시험했다. 선택된 AI의 처리·게시·보류에는 모델을 부르지 않았고 나머지는 한 번 답했다. 개인별 진행 이벤트는 0건이었다. 이 조합 시험은 #373의 소켓 경로가 필요해 저장소에는 넣지 않았다. 062 시험은 재요청의 마지막 확인을 서비스 수준에서 검증한다. 실제 외부 비서 앱과 운영 환경에서는 검증하지 않았다.
- `scripts/staging-rollout.test.mjs`에서 합성 환경으로 최초 준비·재실행·기존 값 보존과 장애 시 중단을 확인했다. 실제 운영 설정과 심사 플래그는 변경하지 않았다.

- [x] T021 준비, US1, US2, US3 순으로 각 단계 시험을 재실행한다. 격리 DB에서 마이그레이션과 스키마 일치, 서버 E2E, `pnpm lint`, `pnpm typecheck`, `pnpm test` 결과를 기록한다. 구현 PR에는 개인정보·보안 점검과 privacy 라벨이 필요하다.
