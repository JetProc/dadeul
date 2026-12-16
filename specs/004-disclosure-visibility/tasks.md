# 작업 — 공개 설정과 열람 범위

**입력** — [spec.md](./spec.md), [plan.md](./plan.md) 및 [PR #25](https://github.com/JetProc/dadeul/pull/25)의 `51d70ea`.

## 구현 근거

- [x] T001 `packages/privacy-guard/src/scope.ts`의 구현을 계획 범위와 대조한다. 체크한 항목은 인용한 커밋에만 해당한다.

## 수용 테스트

### 사용자 이야기 1

- [x] T002 [US1] US1.1 — packages/privacy-guard/src/scope.test.ts — 주인·에이전트 관련 메시지와 무관한 메시지를 확인한다.

- [x] T003 [US1] US1.2 — packages/privacy-guard/src/scope.test.ts — 범위별 조합, 단조성과 입력 불변성을 확인한다.

### 사용자 이야기 2

- [x] T004 [US2] US2.1 — packages/privacy-guard/src/scope.test.ts — 최초 활성화와 반복을 확인한다.

- [x] T005 [US2] US2.2 — packages/privacy-guard/src/scope.test.ts — 금지 정책이 동의보다 우선하는 경우과 동의 누락을 검증한다.

- [x] T006 [US2] US2.3 — packages/privacy-guard/src/scope.test.ts — 범위 축소를 확인한다.

- [x] T007 [US2] US2.4 — packages/privacy-guard/src/scope.test.ts — 잘못된 입력과 날짜를 검증한다.

## 남은 작업과 의존성

- [x] T008 [010 T002–T008, T026–T030](../010-privacy-settings-server/tasks.md) — apps/server/prisma/schema.prisma에 방별 설정·금지 저장과 삭제 테스트를 추가하고 apps/web/src/pages/에 주인 전용 제어와 명시적 동의를 구현한다.
- [x] T009 [010 T009–T025](../010-privacy-settings-server/tasks.md) — apps/server/src/chat/에서 room.read의 방 간 격리, 즉시 금지, 에이전트 멘션, 주인 감사 기록, 활성화당 구성원 알림이 정확히 한 번 전달되는지 확인한다. 필터 전에 무제한 읽기를 허용하지 않는다.
- [ ] T010 인증, 세션 또는 privacy-guard 변경에 해당하면 .github/PULL_REQUEST_TEMPLATE.md의 보안 검토를 작성한다. 통합 전에 비밀 값과 TLS, 로그를 검증한다.

### 사용자 이야기 3

- [x] T011 [010 T009–T021](../010-privacy-settings-server/tasks.md) — [US3] US3.1 — apps/server/test/room-read-scope.e2e-spec.ts 및 privacy-settings.e2e-spec.ts — room.read, 구성원 확인과 시스템 전달을 통합한다.

인용한 커밋에서 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 실행한다. 새 구현에 앞서 관련 명세를 병합한다.
