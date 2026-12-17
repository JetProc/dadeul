# 작업 — 계정과 로그인

**입력** — [spec.md](./spec.md), [plan.md](./plan.md). [PR #23](https://github.com/JetProc/dadeul/pull/23)의 `b26790b`를 기준으로 구현 근거와 남은 작업을 기록한다.

## 후속 작업

- [ ] T001 `POST /auth/email/start`와 `POST /auth/email/verify`에 IP별 요청 제한을 `apps/server/src/auth/`에서 추가한다(현재는 주소별 제한만 적용). `apps/server/test/auth.e2e-spec.ts`에 e2e 테스트를 작성한다.
- [ ] T002 `Origin` 헤더가 없는 쿠키 인증 쓰기를 `apps/server/src/auth/auth.guard.ts`에서 거부할지 결정하고 거부한다면 구현하고 테스트한다.
- [ ] T003 [P] `signInWithSystemBrowser`를 네이티브 셸에 연결한다. 브리지 `auth.openBrowser`(#14)와 OAuth 공급자(#20)가 준비된 뒤 진행하고 bearer 토큰은 브리지 `secureStorage`에 저장한다.
- [ ] T004 [P] `SignInPage`와 `SignOutPage`의 스타일은 #12의 모의 화면과 별도로 추적한다.

## 의존성

- T003은 #14와 #20에 의존한다.
- T004는 [008-web-chat-ui](../008-web-chat-ui/tasks.md)의 모의 화면과 별개다.

## 구현 근거

- [x] T005 `apps/server/src/auth/auth.guard.ts`의 구현을 계획 범위와 대조한다. 체크한 항목은 인용한 커밋에만 해당한다.

## 수용 테스트

### 사용자 이야기 1

- [x] T006 [US1] US1.1 — apps/server/test/auth.e2e-spec.ts 및 apps/server/src/auth/crypto.spec.ts — 요청과 여섯 자리 코드를 검증한다.

- [ ] T007 [US1] US1.2 — apps/server/test/auth.e2e-spec.ts 및 apps/server/src/auth/crypto.spec.ts — 최초 사용과 쿠키는 확인했다. 운영 환경 Secure 속성과 시간 경계 테스트를 추가한다.

- [x] T008 [US1] US1.3 — apps/web/src/pages/SignInPage.test.tsx — 최초 검증 후 안내를 확인한다.

- [x] T009 [US1] US1.4 — apps/server/test/auth.e2e-spec.ts — 세션 폐기와 소켓 연결 해제를 확인한다.

### 사용자 이야기 2

- [x] T010 [US2] US2.1 — apps/server/src/auth/auth.guard.spec.ts — 공개 경로 우회와 인증 정보 누락·오류·유효 사례를 확인한다.

- [x] T011 [US2] US2.2 — apps/server/test/app.e2e-spec.ts 및 apps/server/test/auth.e2e-spec.ts — 핸드셰이크 거부와 쿠키·토큰 성공을 확인한다.

- [x] T012 [US2] US2.3 — apps/server/src/auth/auth.guard.spec.ts — 다른 출처를 거부한다.

### 사용자 이야기 3

- [ ] T013 [US3] US3.1 — apps/server/test/auth.e2e-spec.ts — bearer 전달은 확인했다. 실제 네이티브 브리지에서 저장 유지와 삭제를 테스트한다.

- [x] T014 [US3] US3.2 — apps/server/test/auth.e2e-spec.ts 및 apps/web/src/api/native-handoff.test.ts — PKCE 교환과 리디렉션을 확인한다.

## 남은 작업과 의존성

- [ ] T015 apps/server/test/auth.e2e-spec.ts에서 SMTP 오류, 개발 발신함 URL과 인증 실패에 구조화된 허용 목록이 적용되는지 테스트한다. SMTP, 데이터베이스, 클라이언트 연결의 TLS를 확인한다.
- [ ] T016 apps/server/src/auth/에서 시간당 제한을 지키며 만료 인증 정보와 개발 발신함 항목을 물리적으로 삭제하는 방식을 정의하고 테스트한다. 운영 발신함 제외, 만료와 재사용을 검증한다.
- [ ] T017 인증, 세션 또는 privacy-guard 변경에 해당하면 .github/PULL_REQUEST_TEMPLATE.md의 보안 검토를 작성한다. 통합 전에 비밀 값과 TLS, 로그를 검증한다.
- [ ] T018 apps/web/src/pages/의 접근성 검사를 자동화하고 WCAG 2.2 AA 기준으로 키보드 순서, 대상 크기와 대비를 확인한다.

### 사용자 이야기 4 — 미충족 수용 조건

- [x] T019 [US4] US4.1 — apps/server/test/auth.e2e-spec.ts — 정상·실패 로그를 수집한다.

인용한 커밋에서 `pnpm lint`, `pnpm typecheck`, `pnpm test`를 실행한다. 마이그레이션을 적용한 격리 PostgreSQL을 DATABASE_URL로 지정해 서버 테스트를 다시 실행한다. 지정하지 않으면 DB 테스트를 건너뛴다. 새 구현 전에 관련 명세를 병합한다.

## 공개 로그인 정책 #110

- [x] T020 [FR-010/012] 카카오와 Google 가입·로그인, 공개 콜백과 서버 측 공급자 검증을 구현했다. `apps/server/test/social-auth.e2e-spec.ts`에서 최초 가입, 재로그인, 웹 세션, 네이티브 PKCE 교환, 상태 만료·재사용과 공급자 실패를 확인한다.
- [x] T021 [FR-011] 기존 세션과 사용자에게만 새 신원을 연결한다. 같은 테스트에서 다른 세션의 연결과 동시 소유권 변경을 거부하고 공급자 이메일로 병합하지 않는지 확인한다.
- [x] T022 [FR-010/011] 일반 이메일 가입·로그인을 종료하고 기간 제한이 있는 계정 이전을 구현했다. 서버 테스트에서 미가입 주소의 동일 발급 응답, 코드 검증과 연결 제한, 기존 방 보존을 확인한다. `apps/web/src/pages/SignInPage.test.tsx`에서 이전 기간에만 이전 안내가 표시되는지 확인한다.
- [x] T023 [FR-009/010] 네이티브 브리지에 시스템 브라우저와 기기 보안 저장소를 연결했다. 공급자 콘솔과 실제 기기를 사용하는 종단 검증은 남아 있다.
