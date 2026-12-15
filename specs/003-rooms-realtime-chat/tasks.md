# 작업 — 방과 실시간 채팅

**입력** — [spec.md](./spec.md), [plan.md](./plan.md) 및 [PR #26](https://github.com/JetProc/dadeul/pull/26)의 `cf2b1af`.

## 구현 근거

- [x] T001 `apps/server/src/chat/{rooms.service,messages.service,chat.gateway,realtime.service}.ts`의 구현을 계획 범위와 대조한다. 체크한 항목은 인용한 커밋에만 해당한다.

## 수용 테스트

### 사용자 이야기 1

- [x] T002 [US1] US1.1 — apps/server/test/chat.e2e-spec.ts — 생성, 참여, 목록을 확인한다. 중복 참여해도 인원수는 같다.

- [x] T003 [US1] US1.2 — apps/server/test/chat.e2e-spec.ts — 퇴장과 비구성원의 HTTP·소켓 접근 거부를 확인한다.

### 사용자 이야기 2

- [x] T004 [US2] US2.1 — apps/server/test/chat.e2e-spec.ts — 방별 전송 격리와 구성원 멘션을 확인한다.

- [x] T005 [US2] US2.2 — packages/room-protocol/src/chat.test.ts 및 apps/server/test/chat.e2e-spec.ts — 경곗값과 잘못된 입력을 검증한다.

### 사용자 이야기 3

- [x] T006 [US3] US3.1 — apps/server/test/chat.e2e-spec.ts — 재시작과 커서 페이지 처리를 확인한다.

- [x] T007 [US3] US3.2 — apps/web/src/api/room-server.test.ts — REST, 응답 오류와 구독 격리를 검증한다.

## 남은 작업과 의존성

- [ ] T008 apps/server/src/chat/chat.gateway.ts의 자유 형식 오류를 허용한 필드만 담은 구조화 이벤트로 바꾸고 본문, 토큰과 초대 코드가 없는지 테스트한다.
- [ ] T009 에이전트 게시 전에 apps/server/src/chat/messages.service.ts와 room.post에서 저장·전송 전 차단을 테스트한다. #8의 읽기를 실제 열람 범위와 주인 감사 기록에 연결한다.
- [ ] T010 008에서 apps/web/src/components/MessageRow.tsx로 여러 기기 동시 사용, 참여자 제거, 사람·대리인·에이전트·시스템 표시를 검증한다.
- [ ] T011 인증, 세션 또는 privacy-guard 변경에 해당하면 .github/PULL_REQUEST_TEMPLATE.md의 보안 검토를 작성한다. 통합 전에 비밀 값과 TLS, 로그를 검증한다.

### 사용자 이야기 4 — 미충족 수용 조건

- [ ] T012 [US4] US4.1 — apps/server/test/chat.e2e-spec.ts — 오류에 허용한 필드만 있는지 확인한다.

인용한 커밋에서 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 실행한다. 마이그레이션을 적용한 격리 PostgreSQL을 DATABASE_URL로 지정해 서버 테스트를 다시 실행한다. 지정하지 않으면 DB 테스트를 건너뛴다. 새 구현 전에 관련 명세를 병합한다.
