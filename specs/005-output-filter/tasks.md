# 작업 — 대리인·에이전트 메시지 출력 필터

**입력** — [spec.md](./spec.md), [plan.md](./plan.md) 및 [PR #24](https://github.com/JetProc/dadeul/pull/24)의 `4d4357d`.

## 구현 근거

- [x] T001 `packages/privacy-guard/src/output-filter.ts`의 구현을 계획 범위와 대조한다. 체크한 항목은 인용한 커밋에만 해당한다.

## 수용 테스트

### 사용자 이야기 1

- [x] T002 [US1] US1.1 — packages/privacy-guard/src/output-filter.test.ts — 문제없는 문장과 맥락 없는 경우를 확인한다.

- [x] T003 [US1] US1.2 — packages/privacy-guard/src/output-filter.test.ts 및 detectors/{phone,address,account}.test.ts — 탐지와 비탐지 사례를 확인한다.

### 사용자 이야기 2

- [x] T004 [US2] US2.1 — packages/privacy-guard/src/detectors/{card,money}.test.ts 및 output-filter.test.ts — 정확한 금액, 정규화한 용어와 예외를 확인한다.

- [x] T005 [US2] US2.2 — packages/privacy-guard/src/output-filter.test.ts — 공개 단계 혼합 테스트에 더해 다른 방 내용과 전화번호가 함께 있는 사례를 추가한다.

- [x] T006 [US2] US2.3 — packages/privacy-guard/src/detectors/shared-text.test.ts 및 output-filter.test.ts — 길이 설정과 겹치는 구간을 확인한다.

## 남은 작업과 의존성

- [ ] T007 apps/server/src/chat/messages.service.ts와 room.post에서 권한이 있고 만료되지 않은 맥락으로 저장 전에 검사한다. 허용, 초록 표시와 함께 가린 결과만 전달, 보류 시 노출되는 행과 이벤트가 모두 0건인지 테스트한다. → 011 T005~T010·T024에서 구현(room.post 호출 지점은 013 MCP 병합 후).
- [ ] T008 apps/server/에 주인 전용 감사·삭제·검토를 명시한다. 승인만으로 여전히 숨겨진 값이나 다른 방의 값을 공개할 수 없음을 테스트한다. 게시 가능한 수정본도 재검사한다. → 011 T012~T017·T022·T023에서 구현.
- [ ] T009 packages/privacy-guard/src/output-filter.test.ts에서 선호 음식 등 탐지기 밖의 비공개 필드와 겹치는 가림 구간을 검증한 뒤에만 전체 보호 수단으로 사용한다.
- [ ] T010 인증, 세션 또는 privacy-guard 변경에 해당하면 .github/PULL_REQUEST_TEMPLATE.md의 보안 검토를 작성한다. 통합 전에 비밀 값과 TLS, 로그를 검증한다.

### 사용자 이야기 3 — 미충족 수용 조건

- [ ] T011 [US3] US3.1 — apps/server/test/chat.e2e-spec.ts — 거부와 감사 기록 삭제를 포함해 채팅과 room.post를 검증한다. → 채팅 경로는 011 output-gate.e2e-spec.ts, room.post는 013 MCP 병합 후.

인용한 커밋에서 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 실행한다. 새 구현에 앞서 관련 명세를 병합한다.
