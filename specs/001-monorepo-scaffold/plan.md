# 구현 계획 — 모노레포 기반 구축

**기능** — `001-monorepo-scaffold` | **날짜** — 2026-12-15 | **명세** — [spec.md](./spec.md)
**상태** — [PR #18](https://github.com/JetProc/dadeul/pull/18)의 `c00bd1c` 기준 소급 작성 초안

## 요약

pnpm과 Turborepo 기반 모노레포에 NestJS 12 서버, Vite React 19 웹 앱, Expo SDK 58 WebView 셸과 공용 TypeScript 패키지 4개를 둔다. 패키지 5개의 Vitest 테스트를 GitHub Actions에서 검사한다.

## 기술 환경

**언어와 버전** — TypeScript ~6.0, Node.js 22 (`.nvmrc`)
**주요 의존성** — NestJS 12(ESM, Express), Prisma 7과 `@prisma/adapter-pg`, socket.io, React 19, React Router(데이터 라우터), TanStack Query, Zustand, Tailwind CSS v4, Expo SDK 58, `react-native-webview`, zod
**저장소** — PostgreSQL 17(로컬은 `docker-compose.yml` 사용)
**테스트** — 패키지 5개의 Vitest, 웹은 Testing Library, 서버 e2e는 Nest 테스트 모듈 사용
**대상 환경** — 브라우저, iOS·Android 셸, Linux 서버
**프로젝트 유형** — 모노레포(웹 서비스, 웹 앱, 모바일 셸, 라이브러리)
**제약** — 제3자 텔레메트리 금지, 생성된 Prisma 클라이언트 커밋 금지, `process.env`와 Node 내장 `.env` 로더로 설정

**범위** — 서버, 브라우저, Expo와 패키지 4개. 처리량 목표는 없다. CI에서 새로 설치해 검증한다.

**보관** — FR-003은 개인정보 영향 표의 테이블 5개를 모두 포함한다. 방 삭제 시 연쇄 삭제한다. 만료 정리는 #4에서 다룬다. [필드 목록](./spec.md#privacy-impact) 참조.

## 헌법 점검

[PR #18](https://github.com/JetProc/dadeul/pull/18)의 `c00bd1c`를 이전 기준 `b8b0c19`와 비교한 소급 검토다. Fail은 미충족 항목이며 승인된 예외가 아니다. 작업 목록은 근거와 남은 일을 기록하며 구현 권한을 부여하지 않는다.

| 원칙                                                   | 결과 | 근거                                                                                                         |
| ------------------------------------------------------ | ---- | ------------------------------------------------------------------------------------------------------------ |
| I. 서버의 개인정보 보호 강제(예외 불가)                | Pass | coarsenCard가 사용 전에 카드 데이터를 분리한다.                                                              |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)         | Pass | 기본값과 만료 판정을 검증했다. 카드 수신은 아직 없다.                                                        |
| III. 외부 행동 승인(예외 불가)                         | Pass | 사용자가 직접 공유할 때만 시스템 공유 창을 연다. 자동 실행은 없다.                                           |
| IV. 카드 범위와 답변자 표시                            | N/A  | 에이전트 메시지를 표시하거나 보내지 않는다.                                                                  |
| V. 방 메시지의 데이터 처리와 방별 도구 권한            | N/A  | 도구 호출과 모델 프롬프트가 없다.                                                                            |
| VI. 대화 질서                                          | N/A  | 자동 대화 반복이 없다.                                                                                       |
| VII. 주인의 에이전트 입출력 확인                       | N/A  | 실제 모델 입력과 에이전트 게시가 없다. 통합 전에 감사 기록이 필요하다.                                       |
| VIII. 데이터 최소화와 보관                             | Pass | FR-003은 개인정보 영향 표의 테이블 5개를 모두 포함한다. 방 삭제 시 연쇄 삭제한다. 만료 정리는 #4에서 다룬다. |
| IX. 제3자 텔레메트리 금지(예외 불가)                   | Pass | 텔레메트리 서비스를 추가하지 않았다.                                                                         |
| X. 민감 정보를 가린 구조화 로그                        | Fail | Nest 초기화에 구조화된 허용 목록이 없다.                                                                     |
| XI. 보안 기준                                          | Fail | 검토 당시 PR 본문에 #27에서 요구하는 보안 검토 절이 없었다. 구현 검토 전에 작성해야 한다.                    |
| XII. 개인정보 규칙 테스트(예외 불가)                   | Pass | coarsen.test.ts에서 공개·비공개 결과를 검증한다.                                                             |
| XIII. 오픈 소스와 에이전트 독립성                      | Pass | 디렉터리별 라이선스와 공급자에 독립적인 인터페이스를 유지한다.                                               |
| XIV. 접근성과 일관성을 갖춘 UI                         | Fail | 한국어 UI가 있다. WCAG AA 전체 검증이 남았다.                                                                |
| 기술 제약                                              | Pass | 위에서 정한 기술 스택을 사용한다.                                                                            |
| 명세 규칙(개인정보 영향과 수용 시나리오별 테스트 작업) | Pass | 개인정보 표와 시나리오 작업이 있다. 기존 구현은 명세 검토 도입 전 작업이다.                                  |

모든 네트워크 구간에 TLS가 필요하다. 단일 기기 로컬 개발만 예외다. 휴대전화에서 LAN으로 개발 기기에 접속할 때도 TLS가 필요하다. 배포 검증 여부는 이 기록으로 판단할 수 없다.

기능이나 동작을 변경하려면 명세를 먼저 검토·병합하고 별도 구현 PR에서 연결해야 한다. 소급 작성으로 예외를 허용하지 않는다.

## 프로젝트 구조

```text
apps/
  server/   NestJS 상태 확인, 채팅 게이트웨이 스텁, ZodValidationPipe, prisma/ (스키마와 마이그레이션)
  web/      Vite React 앱의 라우터, 쿼리 클라이언트, Zustand 저장소, ChatListPage
  mobile/   Expo 셸, Shell.tsx (WebView), native-handlers.ts, config.ts (WEB_URL, 출처)
packages/
  room-protocol/   delegation-card.ts, tools.ts, events.ts, time.ts      (Apache-2.0)
  privacy-guard/   policy.ts (단계, 범위, 기본값), coarsen.ts (AGPL-3.0)
  native-bridge/   protocol.ts, web.ts (클라이언트와 대체 동작), native.ts (Apache-2.0)
  agent-sdk/       스텁 (Apache-2.0)
.github/         ci.yml (검사와 마이그레이션 차이 확인), dependabot, 이슈 양식, PR 템플릿
```

**구조 선택** — 웹 중심 UI와 최소한의 React Native 셸로 구성한다. 에이전트의 모든 입출력은 `room-protocol`에 먼저 정의한다.

## 주요 설계

- **브리지 전송 형식** — `v`가 포함된 JSON 문자열을 쓴다. 웹에서 네이티브로 `window.ReactNativeWebView.postMessage`를 호출하고 반대 방향은 주입한 `window.__dadeulBridge.receive(json)`를 이용한다. 네이티브가 zod로 검증하고 출처 허용 목록을 강제한다.
- **카드 분리** — 방 ID와 만료 시각은 양쪽에 두고 각 데이터 필드는 한쪽에 둔다. 시간 단계가 `availability`이면 바쁜 시간대는 공개하고 제목은 숨긴다. 상시 규칙은 늘 숨긴다.
- **CI** — 한 작업에서 린트, 타입 검사와 테스트를 실행한다. 다른 작업에서 PostgreSQL 17에 마이그레이션을 적용하고 `db:check`로 차이를 확인한다.

## 복잡성 기록

- **X** — Nest 초기화에 구조화된 허용 목록이 없다. 예외를 요청하지 않았다.
- **XI** — 검토 당시 PR 본문에 #27이 요구한 보안 검토 절이 없었다. 구현 검토 전에 채워야 한다. 예외를 요청하지 않았다.
- **XIV** — 한국어 UI가 있다. WCAG AA 전체 검증이 남았다. 예외를 요청하지 않았다.
