# 작업 — 모노레포 기반 구축

**입력** — [spec.md](./spec.md), [plan.md](./plan.md) 및 [PR #18](https://github.com/JetProc/dadeul/pull/18)의 `c00bd1c`.

## 구현 근거

- [x] T001 `packages/privacy-guard/src/coarsen.ts`의 구현을 계획 범위와 대조한다. 체크한 항목은 인용한 커밋에만 해당한다.

## 수용 테스트

### 사용자 이야기 1

- [x] T002 [US1] US1.1 — .github/workflows/ci.yml — 잠금 파일을 고정해 설치하고 워크스페이스를 검사한다.

- [x] T003 [US1] US1.2 — .github/workflows/ci.yml — 마이그레이션을 적용하고 스키마를 비교한다.

### 사용자 이야기 2

- [ ] T004 [US2] US2.1 — apps/web/src/pages/ChatListPage.test.tsx — 빈 상태는 검증했다. 계산된 글꼴과 토큰 검사를 추가한다.

- [x] T005 [US2] US2.2 — apps/server/test/app.e2e-spec.ts — 상태 확인과 소켓 ping을 검증한다.

- [ ] T006 [US2] US2.3 — apps/mobile/src/Shell.tsx — WebView 이동, 출처와 전체 화면의 기본 동작을 자동 검증한다. packages/native-bridge/src/bridge.test.ts는 출처 거부만 다룬다.

### 사용자 이야기 3

- [x] T007 [US3] US3.1 — packages/room-protocol/src/protocol.test.ts — 유효하거나 잘못된 카드, 도구와 이벤트를 검증한다.

- [x] T008 [US3] US3.2 — packages/privacy-guard/src/coarsen.test.ts — 기본값, 공개·비공개 필드, 복사와 만료를 검증한다.

- [x] T009 [US3] US3.3 — packages/native-bridge/src/bridge.test.ts — 버전, 왕복 통신, 잘못된 출처와 브라우저 대체 동작을 검증한다.

## 남은 작업과 의존성

- [ ] T010 SC-003의 iOS 내보내기 검사를 반복 가능하게 만들고 apps/mobile/src/Shell.tsx에서 시스템 공유, 생명주기와 딥 링크를 검증한다.
- [ ] T011 카드를 받기 전에 apps/server에서 만료 시 삭제와 답변 거부, 방 삭제를 테스트한다.
- [ ] T012 apps/server/src/main.ts에서 기본 차단 방식의 구조화 로그를 확인하고 배포 시 데이터베이스와 기기 간 WebView를 포함해 TLS를 검증한다.
- [ ] T013 인증, 세션 또는 privacy-guard 변경에 해당하면 .github/PULL_REQUEST_TEMPLATE.md의 보안 검토를 작성한다. 통합 전에 비밀 값과 TLS, 로그를 검증한다.
- [ ] T014 apps/web/src/pages/의 접근성 검사를 자동화하고 WCAG 2.2 AA 기준으로 키보드 순서, 대상 크기와 대비를 확인한다.

인용한 커밋에서 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 실행한다. 새 구현에 앞서 관련 명세를 병합한다.
