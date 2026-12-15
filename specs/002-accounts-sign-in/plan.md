# 구현 계획 — 계정과 로그인

**기능** — `002-accounts-sign-in` | **날짜** — 2026-12-15 | **명세** — [spec.md](./spec.md)
**상태** — [PR #23](https://github.com/JetProc/dadeul/pull/23)의 `b26790b` 기준 소급 작성 초안

## 요약

`apps/server/src/auth`에 이메일 일회용 코드 로그인, 해시로 보관하는 불투명 세션, HTTP·소켓 핸드셰이크 전역 가드, 향후 시스템 브라우저 공급자용 PKCE 인계를 추가한다. `apps/web/src/api`와 두 페이지에 클라이언트를 구현한다.

## 기술 환경

**언어와 버전** — TypeScript ~6.0, Node.js 22
**주요 의존성** — NestJS 12, Prisma 7, socket.io와 추가 승인한 `nodemailer`(타입 포함)
**저장소** — PostgreSQL, 마이그레이션 `20261216000000_accounts`
**테스트** — Vitest 단위 테스트와 `DATABASE_URL` 설정 시 PostgreSQL e2e(CI 데이터베이스 작업에서 실행)
**제약** — 로그에 코드, 토큰과 주소를 남기지 않는다. 운영에서는 `DEV_AUTH`를 무시한다.

**범위** — HTTP, socket.io, 브라우저와 네이티브 인계. 지연 목표는 없다. 발송 제한은 주소별로 적용한다.

**보관** — FR-001–005/009는 개인정보 영향 표의 행 ID와 시각, null 허용 표시 이름을 포함한다. 만료 시 인증 정보가 무효가 된다. 만료 행의 정기 삭제는 확인되지 않았다. [필드 목록](./spec.md#privacy-impact) 참조.

## 헌법 점검

[PR #23](https://github.com/JetProc/dadeul/pull/23)의 `b26790b`를 이전 기준 `c00bd1c`와 비교한 소급 검토다. Fail은 미충족 항목이며 승인된 예외가 아니다. 작업 목록은 근거와 남은 일을 기록하며 구현 권한을 부여하지 않는다.

| 원칙                                                   | 결과 | 근거                                                                                      |
| ------------------------------------------------------ | ---- | ----------------------------------------------------------------------------------------- |
| I. 서버의 개인정보 보호 강제(예외 불가)                | Pass | 신원 정보는 인증 영역에 두고 이메일은 본인만 받는다.                                      |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)         | N/A  | 카드가 없다.                                                                              |
| III. 외부 행동 승인(예외 불가)                         | Pass | 이메일마다 사용자가 요청한다. SMTP가 개발 발신함보다 우선한다.                            |
| IV. 카드 범위와 답변자 표시                            | N/A  | 에이전트 메시지를 표시하거나 보내지 않는다.                                               |
| V. 방 메시지의 데이터 처리와 방별 도구 권한            | N/A  | 도구 호출과 모델 프롬프트가 없다.                                                         |
| VI. 대화 질서                                          | N/A  | 자동 대화 반복이 없다.                                                                    |
| VII. 주인의 에이전트 입출력 확인                       | N/A  | 실제 모델 입력과 에이전트 게시가 없다. 통합 전에 감사 기록이 필요하다.                    |
| VIII. 데이터 최소화와 보관                             | Fail | 만료는 확인하지만 만료 행을 물리적으로 삭제할 시점은 정해지지 않았다.                     |
| IX. 제3자 텔레메트리 금지(예외 불가)                   | Pass | 텔레메트리 서비스를 추가하지 않았다.                                                      |
| X. 민감 정보를 가린 구조화 로그                        | Fail | 메일 발송 경고가 자유 형식이다. 오류의 민감 정보 가림은 검증하지 않았다.                  |
| XI. 보안 기준                                          | Fail | 검토 당시 PR 본문에 #27에서 요구하는 보안 검토 절이 없었다. 구현 검토 전에 작성해야 한다. |
| XII. 개인정보 규칙 테스트(예외 불가)                   | Pass | auth.guard.spec.ts와 DB e2e로 접근과 거부를 검증한다.                                     |
| XIII. 오픈 소스와 에이전트 독립성                      | Pass | 디렉터리별 라이선스와 공급자에 독립적인 인터페이스를 유지한다.                            |
| XIV. 접근성과 일관성을 갖춘 UI                         | Fail | 한국어 UI가 있다. WCAG AA 전체 검증이 남았다.                                             |
| 기술 제약                                              | Pass | 위에서 정한 기술 스택을 사용한다.                                                         |
| 명세 규칙(개인정보 영향과 수용 시나리오별 테스트 작업) | Pass | 개인정보 표와 시나리오 작업이 있다. 기존 구현은 명세 검토 도입 전 작업이다.               |

모든 네트워크 구간에 TLS가 필요하다. 단일 기기 로컬 개발만 예외다. 휴대전화에서 LAN으로 개발 기기에 접속할 때도 TLS가 필요하다. 배포 검증 여부는 이 기록으로 판단할 수 없다.

기능이나 동작을 변경하려면 명세를 먼저 검토·병합하고 별도 구현 PR에서 연결해야 한다. 소급 작성으로 예외를 허용하지 않는다.

## 프로젝트 구조

```text
apps/server/src/auth/
  auth.controller.ts          /auth/email/{start,verify}, /auth/me, /auth/sign-out,
                              /auth/native/{handoff,exchange}
  auth.guard.ts               전역 가드, @Public 제외, 쿠키 쓰기 Origin 검사
  auth.decorators.ts          @Public(), @CurrentUser()
  socket-auth.ts              핸드셰이크 확인(auth.token 또는 쿠키)
  email-sign-in.service.ts    코드 유효 시간 10분, 시도 5회, 시간당 5건
  session.service.ts          32바이트 토큰, 해시 저장, 유효 기간 30일
  identity.service.ts         findOrCreateUser(provider, subject)
  native-handoff.service.ts   PKCE S256 인계와 교환
  mailer.ts                   Mailer 인터페이스, SMTP 또는 개발 발신함
  cookies.ts, credentials.ts, crypto.ts, auth.schemas.ts
apps/server/prisma/           users.display_name은 null 허용, auth_identities, sessions,
                              email_challenges, native_handoffs
apps/web/src/api/             http.ts (apiFetch, ApiError), auth.ts (훅), native-handoff.ts
apps/web/src/pages/           SignInPage.tsx, SignOutPage.tsx; components/RequireAuth.tsx
```

변경한 공용 파일은 `biome.json`(매개변수 데코레이터), `turbo.json`(`test` 환경 변수 `DATABASE_URL`), `ci.yml`(데이터베이스 작업에서 서버 테스트 실행)이다.

## 주요 설계

- 가입과 로그인을 통합하고 처음으로 검증에 성공하면 사용자 행을 만든다.
- `POST /auth/email/start`는 계정 존재와 무관하게 발송 요청에 성공하면 204를 반환한다.
- 쿠키 인증 쓰기는 `WEB_ORIGINS`에서 와야 한다. bearer 토큰은 브라우저가 자동 첨부하지 않으므로 이 검사를 생략한다. 출처 정보가 없는 요청의 정책은 T002에서 결정한다.
- 로그아웃하면 세션 행을 삭제하고 해당 세션의 소켓 연결을 끊는다.

## 복잡성 기록

- **VIII** — 만료는 확인하지만 만료 행의 물리적 삭제 시점이 정해지지 않았다. 예외를 요청하지 않았다.
- **X** — 메일 발송 경고는 자유 형식이며 오류 가림이 미검증 상태다. 예외를 요청하지 않았다.
- **XI** — 검토 당시 PR 본문에 #27이 요구한 보안 검토 절이 없었다. 구현 검토 전에 채워야 한다. 예외를 요청하지 않았다.
- **XIV** — 한국어 UI가 있다. WCAG AA 전체 검증이 남았다. 예외를 요청하지 않았다.
