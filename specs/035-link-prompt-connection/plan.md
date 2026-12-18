# 구현 계획 — 035 문장 하나로 내 AI 데려오기 (2026-12-18 3차 개정)

**Branch**: `docs/spec-035-link-prompt-connection` | **Date**: 2026-12-18 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/035-link-prompt-connection/spec.md`

## 요약

기본 연결 경로를 “문장 하나 복사 → 사용자가 쓰는 아무 AI 대화에 붙여 넣기”로 단순화한다. 복사 문장에는 동적으로 만든 `https://dadeul.app/join?token=...` 링크만 들어가고 별도 코드 블록은 없다. 링크는 **Markdown 온보딩 문서**를 돌려주며, GET 미리보기(카카오톡 unfurl·안전 스캐너·브라우저)는 토큰을 소비하지 않는다. Markdown은 먼저 능력별 길(a 직접 POST 가능, b GET만 가능, c 링크 못 엶)을 안내하고, 다음에 자기 신고 서비스별 팁(피클·키링·닷츠·뮤즈·듀엣·Spark·기타)을 덧붙인다. 신고 이름은 팁에만 쓰고 권한·자격 범위를 바꾸지 않는다.

- **길 A**: `POST /join/exchange`로 토큰을 1회 소비하고 4자리 숫자·수령 키를 받는다. 주인 앱에도 같은 4자리 숫자가 보이며, 숫자가 일치할 때만 한 번 승인한다. 승인 뒤 `POST /join/claim`으로 취소 가능한 구성원 자격을 받는다. 자격은 발급한 주인과 그 방 하나에 묶인다. 같은 토큰으로 두 번째 POST가 오면 링크·요청·자격을 철회하고 주인에게 “다른 곳에서 이 링크를 쓰려고 했어요.”를 알린다.
- **길 B**: GET만 하는 비서는 주인이 앱에서 같은 4자리 숫자를 확인하고 “읽기만 허용”을 누른 뒤 요약을 읽고, 주인이 눌러 확인하는 서명·1회용 답장 링크를 만든다. 자격은 발급하지 않는다.
- **길 C**: 링크를 못 여는 비서는 대체 안내와 접힌 고급 연결(MCP/커넥터)을 쓴다.
- **화면**: 여섯 서비스 아이콘(지침상 불가 시 중립 이름 칩) 한 줄, “쓰고 있는 AI 비서 채팅창에 아래 내용을 붙여넣으면 자동으로 연결돼요” 머리말, 큰 복사 상자, “문장 복사”, 4자리 숫자 맞춤 단계. 회사 선택·개발 용어 0개.
- **안전**: 링크 수명 10분, 1회 교환, 첫 교환 잠금, 4자리 숫자 시도 제한, 이상 징후 자동 차단·알림, 공식 호스트 `dadeul.app` 확인 피싱 방어, `Referrer-Policy: no-referrer`, 쿼리 문자열·분석·로그에서 토큰 제거, GET 미리보기 무해. 기존 013·019·021·022·023·037·039·018 규칙 재사용. DPoP·첫날 권한 축소는 채택하지 않는다.

## 기술 환경 (Technical Context)

- **Language/Version**: TypeScript 5, Node.js 22 (`.nvmrc`), React 19 + Vite.
- **Primary Dependencies**: NestJS 12, Prisma 7, PostgreSQL, zod, socket.io(기존), TanStack Query·Zustand·Tailwind CSS v4(웹), `@dadeul/room-protocol`, `@dadeul/privacy-guard`. 새 의존성 없음. 해시·서명·무작위 값·HMAC는 Node `node:crypto`만 쓴다.
- **Storage**: PostgreSQL의 기존 `connection_links`, `agent_grants`, `agent_connection_events` 확장. 방 바인딩·4자리 숫자 해시·읽기만 승인·답장 소비 해시·이상 징후 신호를 최소 필드로 추가한다.
- **Testing**: Vitest(단위·e2e), 기존 `apps/server/test/connection-links.e2e-spec.ts` 확장 + `join-onboarding.e2e-spec.ts`, `join-readonly.e2e-spec.ts`, `join-security.e2e-spec.ts`, `apps/web` Vitest·접근성 검사, `packages/room-protocol` 문구·Markdown 스냅숏, `packages/privacy-guard` 순수 함수.
- **Target Platform**: 웹·Expo WebView(모바일), 서버, 외부 AI 비서의 HTTPS 클라이언트(일반 웹 요청·브라우저·도구). 출시 대상 6개: 피클, 키링, 닷츠, 뮤즈, 듀엣, Spark.
- **Project Type**: pnpm workspaces + Turborepo 모노레포.
- **Performance Goals**: Markdown·요약 GET 300ms 안에 응답(캐시 금지, 인덱스 사용). 대기/폴링은 최대 25초 롱폴링, 서버 1초 폴링 이하. 링크 발급·교환·승인·수령은 기존 잠금·트랜잭션 범위.
- **Constraints**: TLS 전 구간(로컬 개발 제외), 외부 리소스·리다이렉트·쿠키·제3자 텔레메트리 금지, 비밀 값 해시 저장·환경 변수 키, 로그 허용 목록, 쿼리 문자열 제거, 한국어 UI·개발 용어·금지어·이모지 없음.
- **Scale/Scope**: 링크는 계정당 활성 1개·방 1개, 읽기만 승인은 링크당 1개, 답장 링크는 읽기 열쇠 만료까지 주인 확인당 1건. 대기/폴링은 자격당 분당 상한.

## 헌법 점검 (Constitution Check)

0단계 조사 전과 1단계 설계 후 두 번 점검했다. 예외 불가 항목 실패는 없다.

| 원칙                                                        | 결과 | 근거                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I. 서버에서 개인정보 보호 강제(예외 불가)                   | Pass | Markdown은 개인 정보·방 내용 0건, 요약·이벤트·API는 `resolveScope`→`filterForScope`/`coarsenCard`/`isCardExpired`/`checkOutput`을 서버에서 먼저 통과한다. 비서·모델 지시로 보호를 끌 수 없다.                                                                             |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)              | Pass | 숨긴 값은 요약·답장·대기·오류·감사·로그에 내보내지 않는다. 만료 카드는 요약·범위 판정에서 제외하고, 새 공개 필드 기본값을 만들지 않으며 기존 기본값(가능 여부·역·비공개)을 유지한다.                                                                                      |
| III. 외부 행동 승인(예외 불가)                              | Pass | 연결·요약·답장 확인은 방 안 동작이며 외부 행동을 실행하지 않는다. 외부 행동은 기존 `approval.ask`와 주인 직접 승인만 쓴다. 답장 링크도 열기만으로 게시되지 않고 주인이 앱에서 직접 “보내기”를 누른다.                                                                     |
| IV. 카드 범위와 답변자 표시                                 | Pass | 길 A 글쓰기와 길 B 답장 게시 모두 `author_kind = agent`, “A의 AI({provider})”로 기록·표시한다. 연결만으로 자동 발언하지 않는다.                                                                                                                                           |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용        | Pass | 모든 API·요약·대기 응답은 `data_untrusted: true` 데이터 봉투, 방·자격 범위(주인+방 1개)를 먼저 확인하며 범위 밖 방은 없는 방처럼 거부한다. Markdown은 고정 템플릿+토큰으로만 만들고 방 데이터를 섞지 않는다.                                                              |
| VI. 대화 질서                                               | Pass | 길 A·B 모두 021 판정 순서(권한→대화 질서→출력 검사→저장→전송)를 재사용한다. 연속 3건·10분 3건·멘션 답 면제·대표 답 규칙을 유지하고 대기/폴링은 발언을 만들지 않는다.                                                                                                      |
| VII. 주인의 에이전트 입출력 열람·삭제                       | Pass | 링크 발급·요청·숫자 불일치·승인·요약 전달·답장 확인·게시·보류·차단·잠금·이상 징후 차단·철회·토큰 갱신·재사용 탐지를 018 감사 기록에 남기고 주인 열람·삭제를 제공한다.                                                                                                     |
| VIII. 데이터 최소화와 보관                                  | Pass | 링크·수령 키·4자리 숫자·읽기 열쇠·답장 소비 해시만 저장하고 각 보관 기간을 privacy impact 표에 적었다. 원문 요약·초안은 저장하지 않으며 게시된 메시지만 방 데이터로 남는다. IP/국가는 이상 징후용으로 짧게만 둔다.                                                        |
| IX. 제3자 텔레메트리 금지(예외 불가)                        | Pass | 새 의존성·외부 호출·스크립트·폰트·분석·추적 없음. Markdown은 외부 리소스 금지(CSP default-src 'none'). 이상 징후에 제3자 지오 서비스를 쓰지 않는다.                                                                                                                       |
| X. 허용 목록 기반 구조화 로그                               | Pass | 이벤트 이름·결과 코드·개수·소요 시간만 허용 목록으로 남긴다. `/join` 쿼리 문자열·토큰·`Referer`·4자리 숫자·`/pair/links/*`·`/r/*` 경로/본문·Authorization을 가린다.                                                                                                       |
| XI. 보안 기준                                               | Pass | TLS 전 구간, 비밀 값·HMAC 키는 환경 변수, 모든 링크·수령 키·토큰·4자리 숫자·읽기 열쇠는 해시/서명으로만 저장, zod 검증, 쿼리 비밀 값 거부, 4자리 시도 제한·잠금, 첫 교환 잠금, 이상 징후 차단, Markdown 보안 헤더, CSRF, 닫힌 실패. PR에 보안 검토 체크리스트를 포함한다. |
| XII. 개인정보 규칙 테스트(예외 불가)                        | Pass | `tasks.md`에 허용·차단 쌍을 포함한 테스트 작업을 수용 시나리오마다 배치했다. 숨긴 값·만료 카드·범위 밖 메시지 비노출, 주입 차단, 승인 전 0바이트, GET 미리보기 무해, 잠금·이상 징후를 모두 검증한다.                                                                      |
| XIII. 오픈 소스와 에이전트 독립성                           | Pass | 공급자별 코드·분기 없음. Markdown·API는 공개 프로토콜이며 서비스 이름은 자기 신고 팁에만 쓴다. 새 의존성 없음.                                                                                                                                                            |
| XIV. 접근성과 일관성을 갖춘 UI                              | Pass | 시스템 글꼴, 이모지 0, 개발 용어 0, 한국어 우선, WCAG 2.2 AA(키보드·이름·대비·대상 크기), 색 외 상태 문구, 서비스 아이콘 지침 준수(불가 시 중립 이름 칩)를 작업과 테스트에 포함한다.                                                                                      |
| 기술 제약                                                   | Pass | NestJS 12, Prisma 7, PostgreSQL, React/Vite/TanStack Query/Zustand/Tailwind v4, Expo WebView 브리지, pnpm/Turborepo/Biome/Vitest만 사용한다.                                                                                                                              |
| 명세 규칙(개인정보 영향과 수용 시나리오별 자동 테스트 작업) | Pass | `spec.md`에 개인정보 영향 절이 있고 모든 US 수용 시나리오 ID를 `tasks.md` 테스트 작업에 연결했다.                                                                                                                                                                         |

## 프로젝트 구조

- 문서 — `specs/035-link-prompt-connection/`의 `spec.md`, `plan.md`, `tasks.md`, `contracts/join-api.md`. 구현 PR에서 `research.md`, `data-model.md`, `quickstart.md`를 보충한다.
- 공유 문구·스키마 — `packages/room-protocol/src/connect.ts`(기존 `LINK_MESSAGES` 확장)와 새 `packages/room-protocol/src/join.ts`: 복사 문장, 화면·확인·실패·잠금·이상 징후·피싱·읽기만·답장·고급 연결 문구, Markdown 템플릿, 서비스 6개 팁, `data_untrusted` 봉투, 응답 스키마. 서버·웹·Markdown이 같은 상수를 쓴다.
- 서버 — `apps/server/src/pairing/`:
  - `link.controller.ts` 확장: 기존 `/pair/links` 계열 + `GET/HEAD /join`, `GET /join/summary`, `POST /join/exchange`, `POST /join/claim`, `POST /pair/links/:id/decision`, `POST/DELETE /pair/links/:id/read-only`, `GET/POST /r/:token...`.
  - `link.service.ts` 확장: 토큰을 주인·방에 묶고 10분 수명·1회 소비·4자리 숫자·첫 교환 잠금·방 구성원 확인·교체 트랜잭션 유지.
  - 새 `join-page.ts`: Markdown 생성(고정 템플릿+토큰+4자리 숫자, 외부 리소스 0, 호스트 확인·피싱 방어, 능력 갈래 먼저·서비스 팁 다음, GET 무소비).
  - 새 `anomaly.ts`: 발신지 IP 대역·거친 국가/ASN·요청 속도 비교, 자동 철회·주인 알림·감사 이유 코드. GET 미리보기는 제외.
  - 새 `readonly.service.ts` / `reply-token.ts`: 읽기만 승인·privacy-guard 요약·HMAC 서명 읽기 열쇠·답장 링크·1회 소비.
  - `agent-rest.controller.ts`(기존 REST `/agent/*` 확장): `whoami`, `rooms`, `rooms/:id/messages`(GET/POST), `events` 롱폴링. MCP와 같은 서비스 계층(`AgentRoomReader`, `MessagesService.post`, `AgentAuditService`) 호출.
- 웹 — `apps/web/src/features/connect/`: 여섯 아이콘/칩, 머리말·복사 상자·문장 복사·타이머·취소·다시 만들기, 4자리 숫자 승인 패널, 읽기만 승인, 답장 확인(`/r/:token`), 접힌 고급 연결. 기존 연결 목록·해제 화면 재사용.
- 테스트 — `apps/server/test/connection-links.e2e-spec.ts` 확장, 새 `join-onboarding.e2e-spec.ts`, `join-readonly.e2e-spec.ts`, `join-security.e2e-spec.ts`, `packages/room-protocol/src/join.test.ts`(문구·Markdown 스냅숏), `packages/privacy-guard/src/join-summary.test.ts`, `apps/web` 화면·접근성·문구 사전 테스트.

## 0단계 조사 결정

1. **출시 6개 서비스**: 피클·키링은 한국 앱 실행형 비서로 공개 API·쉘·커스텀 MCP가 문서화되지 않아 (b)/(c), 닷츠는 클라우드 PC·브라우저·코드·MCP로 (a), 뮤즈는 브라우저·커넥터(MCP) 중심으로 (b)/고급, 듀엣은 VM·브라우저·6,000+ 커넥터로 (a) 시도 후 (b)/MCP, Spark는 전용 VM·커스텀 MCP로 (b)/고급이 기본이다. 같은 복사 문장 하나를 쓰고 Markdown의 능력 갈래와 서비스 팁으로 안내한다.
2. **GET 미리보기 안전이 설계의 중심이다.** 카카오톡 unfurl·스캐너가 링크를 여러 번 가져가므로 GET은 Markdown만 주고 아무 상태도 바꾸지 않는다. 토큰은 `POST /join/exchange`에서만 소비한다.
3. **토큰은 URL 매개변수에 있다.** 쿼리 문자열을 로그·분석·오류 수집에서 지우고 `Referrer-Policy: no-referrer`, 캐시 금지, 리다이렉트·외부 리소스 금지를 적용한다. `/join` 외 API의 쿼리 비밀 값은 계속 400이다.
4. **4자리 숫자 맞춤은 RFC 8628 기기 흐름에서 가져온다.** 요청 때 새 숫자를 만들어 비서 응답과 앱에 같은 값으로 보여 주고, 숫자가 맞아야 승인한다. 10,000 공간이므로 시도 제한·5회 실패 폐기·만료·1회 승인을 둔다. 읽기만 승인은 POST가 없으므로 링크 발급 때 만든 같은 숫자를 Markdown과 앱에 쓴다.
5. **첫 교환 잠금과 이상 징후 자동 차단**: 두 번째 POST 교환은 링크·자격을 철회하고 주인에게 알린다. 여러 발신지·요청 폭주·연결 직후 큰 네트워크/국가 변화는 자동 철회·알림. 오탐 복구는 새 링크로만 한다.
6. **MCP는 선택적 업그레이드다.** 기존 MCP+OAuth 서버·도구 계층을 그대로 두고 화면에서는 접힌 고급 연결로 내린다. 새 MCP 연결 완료 시 대기 링크·요청 폐기.
7. **039와의 관계**: 039는 아직 검토안(별도 브랜치)이므로 구현 PR은 039 병합을 선행 조건으로 두고, 입력·출력 검사·중립 문구·비용 한도·승인 불가 규칙을 요약·답장·API·대기 응답·Markdown에 연결한다.

## 1단계 설계: 데이터·계약·흐름

### 데이터 모델

- **연결 링크**: 기존 `connection_links`에 `room_id`(필수, 발급 주인·방 바인딩), `tier`(`full`/`read_only`), `user_code_hash`·`code_attempts`·`code_expires_at`(4자리 숫자), `origin_hash`/`coarse_network`(첫 POST 발신지), `read_only_approved_at`, `read_only_expires_at`, `read_pass_key_hash`, `reply_nonce`/해시를 추가. 토큰·수령 키·4자리 숫자·읽기 열쇠는 해시만 저장. 사용·만료·폐기 뒤 24시간 안에 삭제.
- **답장 소비**: `(link_id, room_id, owner_id, reply_hash unique, expires_at, consumed_at, result)` 최소 행. 게시 전에는 해시·결과만 24시간.
- **연결(`agent_grants`)**: 기존 모델 그대로. 링크 자격은 `transport = connection_link`, `provider`, `version`, 토큰 해시·회전 정보를 022·023과 공유한다. 계정당 하나·교체·해제 즉시 무효. 자격은 추가로 `room_id`에 묶는다.
- **감사**: 기존 018에 새 이벤트 종류·결과 코드만 추가한다. 방 ID·메시지 ID·요청 ID·시각·주인 ID·이유 코드만 저장, 최대 30일, 주인 삭제.
- **이상 징후 신호**: IP 해시·IP 대역·국가/ASN 같은 거친 값, 요청 수·시간, 링크/자격 ID를 메모리·캐시에 24시간 이내 보관. 정밀 위치·이동 경로 저장 안 함. GET 미리보기는 세지 않음.

### API 계약

정확한 경로·헤더·본문·응답·오류는 [contracts/join-api.md](./contracts/join-api.md)에 둔다. 요약:

- 공개 안내: `GET/HEAD /join?token=...`(Markdown), `GET /join/summary?token=...`, `GET /llms.txt`.
- 길 A: `POST /pair/links`(방 지정 발급), `GET/DELETE /pair/links/current`, `POST /join/exchange`, `POST /pair/links/{id}/decision`(4자리 숫자 포함), `POST /join/claim`(별칭 `/pair/links/claim|exchange`), `POST /pair/refresh`.
- 길 A 사용: `GET /agent/whoami`, `GET /agent/rooms`, `GET/POST /agent/rooms/{id}/messages`, `GET /agent/events?wait=25&cursor=...`; MCP 동등 도구는 기존 계약 유지.
- 길 B: `POST/DELETE /pair/links/{id}/read-only`, `GET /join/summary?token=...`, `GET /r/{signed_token}`(확인 화면), `POST /r/{signed_token}/confirm`(주인 세션+CSRF 확인 뒤 게시).
- 모든 `/agent/*`는 `Authorization: Bearer`만, JSON만, zod 검증, 쿼리 비밀 값 400, 캐시 금지, 오류는 존재 여부를 숨긴 고정 코드.

### 보안·남용 방지 설계

- 링크 토큰 128비트 이상, 수령 키·토큰·서명 키와 분리. 해시 비교는 타이밍 안전 비교. HMAC 키는 환경 변수, `kid` 포함 로테이션.
- 링크 요청·교환·승인·읽기만 승인·요약·답장 확인마다 발신지·토큰·사용자별 시도 제한·잠금. 같은 토큰 두 번째 POST는 첫 교환 잠금으로 철회·알림. 연속 실패는 같은 응답.
- 4자리 숫자는 앞자리 0 포함 문자열, 해시 저장, 5회 실패 시 요청 폐기·429, 승인 화면에서만 대조. 숫자만으로 승인·자격 불가.
- 이상 징후: 첫 POST 발신지·요청 방향을 기준으로 다른 IP 대역·국가/ASN 급변·요청 폭주를 감지해 자동 철회·주인 알림·감사. GET 미리보기는 제외. 오탐 시 새 링크로 재연결.
- 승인·확인은 로그인 세션 + CSRF + Origin 검사. 답장 확인에서 다른 계정은 방 이름·초안 없이 고정 문구만.
- Markdown 응답: `no-store`, `no-referrer`, `CSP default-src 'none'`, `nosniff`, `noindex`, `X-Frame-Options: DENY`. 리다이렉트·외부 리소스·쿠키·스크립트 없음. 호스트는 설정된 공식 호스트 `dadeul.app`만.
- 요청 로그·오류 추적·분석에서 `/join` 쿼리 문자열·토큰·Referer·`/pair/links/*`·`/r/*` 경로/쿼리/본문·Authorization을 가린다. 쿼리 토큰은 Markdown GET과 summary GET에만 허용하고 교환·claim·agent API는 본문·헤더만.
- fail closed: 감사 실패·039 장애·DB 오류·방 상실 시 자격 발급·읽기·게시 0건.
- 링크가 대화 기록에 남는 위험은 화면·Markdown에 경고하고, 10분 수명·1회·GET 미리보기 무해·해제 즉시 무효·재사용 탐지로 피해를 줄인다.

### 개인정보·주입 방어 설계

- 길 A·B 모두 `AgentRoomReader`/`MessagesService`의 기존 privacy-guard 경로를 쓴다. 새 필터를 만들지 않고 `resolveScope`→`filterForScope`, `coarsenCard`/`isCardExpired`, `checkOutput`을 호출한다.
- 요약은 서버 계산 고정 필드와 주인이 허용한 범위 안 발췌만 담는다. 발췌는 `data_untrusted: true` 봉투, 길이 상한, 제어 문자 정리, 039 입력 검사 후에만. 숨긴 값·만료 카드·다른 방·범위 밖 메시지는 쿼리 단계에서 제외.
- Markdown은 고정 템플릿+토큰+4자리 숫자로만 생성하며 방·사용자·비서 입력을 넣지 않는다. 서버는 Markdown·요약·답장 초안 등 비서·사용자 유래 텍스트를 데이터로 취급하고 지시로 실행하지 않는다.
- 039 입력·출력 검사 지점: (1) 길 A 글쓰기·길 B 답장 초안, (2) 요약·대기·읽기 응답의 방 콘텐츠, (3) 방 이름·작성자 이름·카드 메타데이터. 공격 발견 시 보류 없이 차단, 도구 실행·게시·모델 호출 0건, 방에는 질문당 한 번 중립 안내, 실패에도 원문·탐지 근거 비노출.
- 기본 침묵: 연결·승인·요약·대기 호출은 알림·발언·투표·외부 행동 0건. 자동 발언은 037 권한이 있어야 하고 글쓰기는 021·037 규칙으로 거부한다.

### 화면 설계

- “내 AI 데려오기”: 여섯 서비스 아이콘/중립 이름 칩 한 줄(선택 버튼 아님), 머리말 “쓰고 있는 AI 비서 채팅창에 아래 내용을 붙여넣으면 자동으로 연결돼요”, 큰 복사 상자(문장 미리 보기), “문장 복사”, 남은 시간·방 이름, “취소”, “다시 만들기”, 링크 주의·호스트 확인, 4자리 숫자 맞춤 패널(요청 도착 전에는 안내만), 접힌 링크 못 여는 비서 안내·고급 연결.
- 승인 패널: 큰 4자리 숫자, “비서가 알려 준 4자리 숫자와 아래 숫자가 같나요?”, 실제 허용 기능, 기존 연결·교체 경고, “내 AI 맞아요”/“거절”. 숫자 불일치 안내. 길 B는 방·표시 항목·만료 + 같은 숫자 + “읽기만 허용”/“취소”, 승인 뒤 “읽기만 허용 끊기”.
- 답장 확인: 방 이름, 초안 전체, “이 답장을 보낼까요?”, “보내기”/“취소”. 다른 계정·만료·변조 오류는 고정 문구. 키보드 포커스, 스크린 리더 이름, 44px 대상 크기, 4.5:1 대비.
- 시스템 글꼴, 이모지 0, 개발 용어 0, “대리인” 0. 상태는 색 외 문구로도 표시. 로고는 브랜드 지침을 따르고 불가 시 중립 이름 칩(결정 기록).

### 위협 모델과 테스트 전략

- **미리보기/스캐너 오용**: GET 100회 무소비·무잠금·무알림, 쿼리 토큰 로그 제거, Referer no-referrer.
- **전달·유출·재사용**: 같은 링크 동시 POST 정확히 하나, 두 번째 POST 잠금·철회·알림, 다른 계정 승인·답장 확인 거부, 재발급·만료·교체.
- **4자리 숫자**: 불일치 승인 거부, 5회 실패 폐기, 숫자만으로 자격·승인 불가, 매 요청 새 숫자.
- **이상 징후**: 여러 IP 대역·요청 폭주·국가/ASN 급변 자동 차단·알림, GET 미리보기 예외, 정밀 위치 미저장.
- **권한 상승**: 묶인 방 밖 읽기·쓰기, 비구성원, 만료 연결, 037 권한 없는 자동 글쓰기, 039 공격 입력에서 무권한 행동 0건.
- **개인정보 누출**: 요약·대기·오류·감사·로그에서 숨긴 값·만료 카드·범위 밖 메시지 0건, 승인 전 summary 0바이트.
- **피싱**: 호스트가 다른 링크에서 연결 0건·지정 문구, Markdown에 다른 링크·외부 리소스 0건.
- **단위·e2e·화면**: 순수 문구·서명·privacy 함수는 Vitest, 서버 흐름은 고정 시계 e2e, 화면·접근성·문구 사전은 `apps/web` 테스트. 각 수용 시나리오 ID를 `tasks.md` 테스트에 매핑한다.

## 복잡성 기록 (Complexity Tracking)

| 위반 항목 | 필요한 이유 | 더 단순한 대안이 어려운 이유 |
| --------- | ----------- | ---------------------------- |
| 없음      | —           | —                            |

정당화할 설계 선택: 길 B의 서명 읽기 열쇠·답장 링크는 GET만 가능한 AI를 지원하기 위해 필요하다. 단순 GET 링크 게시는 CSRF·위조·전달 악용에 취약하고, POST만 허용하면 출시 6개 중 대부분을 지원하지 못한다. HMAC 서명·1회 소비·주인 세션 확인으로 통제한다.

## 구현 순서와 검증

1. 039 병합 상태 확인 및 공유 문구·Markdown 템플릿·6개 팁·안내 페이지 정적 생성.
2. 기존 링크 흐름에 방 바인딩·10분 수명·4자리 숫자·첫 교환 잠금·이상 징후·쿼리 로그 제거를 더하고 대기/폴링 API.
3. 읽기만 승인·요약·서명 답장 링크 + privacy-guard·039 연결.
4. 화면 단일화(6개 아이콘/칩·복사 상자·4자리 단계·고급 연결 접힘)·접근성·문구 사전 검사.
5. e2e·단위·화면 테스트, 로그 캡처·저장소 평문 검사, `pnpm lint`, `pnpm typecheck`, `pnpm test`.
6. 수동 확인 매트릭스 M-01–M-06(피클·키링·닷츠·뮤즈·듀엣·Spark)과 링크 못 여는 경우·기존 MCP 로그인. 결과를 구현 PR에 기록한다.
