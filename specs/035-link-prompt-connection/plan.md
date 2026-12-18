# 구현 계획 — 035 문장 하나로 내 AI 데려오기 (2026-12-18 개정)

**Branch**: `docs/spec-035-link-prompt-connection` | **Date**: 2026-12-18 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/035-link-prompt-connection/spec.md`

## 요약

기본 연결 경로를 “문장 하나 복사 → 사용자가 쓰는 아무 AI 대화에 붙여 넣기”로 단순화한다. `/j/{비밀값}` 링크는 사람에게는 안내 페이지, AI에게는 작업 안내서다. AI는 페이지에서 자기 능력을 판단해 (a) 직접 HTTPS POST 가능 → 기존 `connection_links` 흐름으로 링크 소비·주인 승인·수령 키 교환 뒤 취소 가능한 구성원 자격을 받고, (b) GET만 가능 → 주인이 앱에서 방 하나를 읽기 전용으로 승인한 뒤 요약과 서명된 답장 링크를 쓰고, (c) 링크 못 엶 → 화면의 대체 안내와 접힌 고급 연결(MCP/커넥터)을 쓴다. 회사별 선택 UI는 없앤다.

기존 013·019·021·022·023·037·039·018의 권한, privacy-guard, 대화 질서, 출력 검사, 주입 방어, 감사, 토큰 수명·교체 규칙을 그대로 재사용한다. 새 프레임워크·저장소·외부 서비스는 추가하지 않는다.

## 기술 환경 (Technical Context)

- **Language/Version**: TypeScript 5, Node.js 22 (`.nvmrc`), React 19 + Vite.
- **Primary Dependencies**: NestJS 12, Prisma 7, PostgreSQL, zod (입력 검증), socket.io(기존), TanStack Query·Zustand·Tailwind CSS v4(웹), `@dadeul/room-protocol`, `@dadeul/privacy-guard`. 새 의존성 없음. 서명·해시·무작위 값은 Node `node:crypto`만 쓴다.
- **Storage**: PostgreSQL의 기존 `connection_links`, `agent_grants`, `agent_connection_events` 확장. 새 표는 읽기만 승인·답장 링크 소비 해시 정도로 최소화한다.
- **Testing**: Vitest(단위·e2e), 기존 `apps/server/test/connection-links.e2e-spec.ts` 확장 + `join-onboarding.e2e-spec.ts`, `join-readonly.e2e-spec.ts`, `apps/web` Vitest·접근성 검사, `packages/room-protocol` 문구 스냅숏, `packages/privacy-guard` 순수 함수.
- **Target Platform**: 웹·Expo WebView(모바일), 서버, 외부 AI 비서의 HTTPS 클라이언트(일반 웹 요청·브라우저·도구).
- **Project Type**: pnpm workspaces + Turborepo 모노레포(서버·웹·공유 패키지).
- **Performance Goals**: 안내 페이지·요약 GET은 300ms 안에 응답(캐시 금지, DB 인덱스 사용). 대기/폴링은 최대 25초 롱폴링, 호출당 1초 폴링 이하로 DB 부하 제한. 링크 발급·요청·확인은 기존 잠금·트랜잭션 범위 안에서 처리.
- **Constraints**: TLS 전 구간(로컬 개발 제외), 외부 리소스·리다이렉트·쿠키·제3자 텔레메트리 금지, 비밀 값 해시 저장·환경 변수 키, 로그 허용 목록, 이모지·개발 용어·금지어 없는 한국어 UI.
- **Scale/Scope**: 링크는 계정당 활성 1개, 읽기만 승인은 링크당 1개·방 1개, 답장 링크는 읽기 열쇠 만료까지 주인 확인당 1건. 대기/폴링은 자격당 분당 상한.

## 헌법 점검 (Constitution Check)

0단계 조사 전과 1단계 설계 후 두 번 점검했다. 예외 불가 항목 실패는 없다.

| 원칙                                                        | 결과 | 근거                                                                                                                                                                                                                                          |
| ----------------------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I. 서버에서 개인정보 보호 강제(예외 불가)                   | Pass | 안내 페이지는 개인 정보 0건, 요약·이벤트·API는 `resolveScope`→`filterForScope`/`coarsenCard`/`isCardExpired`/`checkOutput`을 서버에서 먼저 통과한다. 비서·모델 지시로 보호를 끌 수 없다.                                                      |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)              | Pass | 숨긴 값은 요약·답장·대기·오류·감사·로그에 내보내지 않는다. 만료 카드는 요약·범위 판정에서 제외하고, 새 필드·기본값을 만들지 않으며 기존 기본값(가능 여부·역·비공개)을 유지한다.                                                               |
| III. 외부 행동 승인(예외 불가)                              | Pass | 연결·요약·답장 확인은 방 안 동작이며 외부 행동을 실행하지 않는다. 외부 행동은 기존 `approval.ask`와 주인 직접 승인만 쓴다. 답장 링크도 열기만으로 게시되지 않고 주인이 앱에서 직접 “보내기”를 누른다.                                         |
| IV. 카드 범위와 답변자 표시                                 | Pass | 길 A 글쓰기와 길 B 답장 게시 모두 `author_kind = agent`, “A의 AI({provider})”로 기록·표시한다. 연결만으로 자동 발언하지 않는다.                                                                                                               |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용        | Pass | 모든 API·요약·대기 응답은 `data_untrusted: true` 데이터 봉투에 담고, 방·자격 범위를 먼저 확인하며 범위 밖 방은 없는 방처럼 거부한다. 안내 페이지·시스템 문구와 방 데이터를 섞지 않는다.                                                       |
| VI. 대화 질서                                               | Pass | 길 A·B 모두 021 판정 순서(권한→대화 질서→출력 검사→저장→전송)를 재사용한다. 연속 3건·10분 3건·멘션 답 면제·대표 답 규칙을 유지하고 대기/폴링은 발언을 만들지 않는다.                                                                          |
| VII. 주인의 에이전트 입출력 열람·삭제                       | Pass | 링크 발급·요청·승인·요약 전달·답장 확인·게시·보류·차단·철회·토큰 갱신·재사용 탐지를 018 감사 기록에 남기고 주인 열람·삭제를 제공한다. 요약·답장 경로도 빠짐없이 남긴다.                                                                       |
| VIII. 데이터 최소화와 보관                                  | Pass | 링크·수령 키·읽기 열쇠·답장 소비 해시만 저장하고 각 보관 기간을 privacy impact 표에 적었다. 원문 요약·초안은 저장하지 않으며 게시된 메시지만 방 데이터로 남는다.                                                                              |
| IX. 제3자 텔레메트리 금지(예외 불가)                        | Pass | 새 의존성·외부 호출·스크립트·폰트·분석·추적 없음. 안내 페이지는 외부 리소스를 금지한다(CSP default-src 'none').                                                                                                                               |
| X. 허용 목록 기반 구조화 로그                               | Pass | 이벤트 이름·결과 코드·개수·소요 시간만 허용 목록으로 남긴다. `/j/*`, `/pair/links/*`, `/r/*` 경로·쿼리·본문·Authorization 헤더·비밀 값·문구·방 내용을 가린다.                                                                                 |
| XI. 보안 기준                                               | Pass | TLS 전 구간, 비밀 값은 환경 변수(HMAC 키 포함), 모든 링크·수령 키·토큰·읽기 열쇠는 해시 또는 서명으로만 저장, zod 검증, 쿼리 비밀 값 거부, 시도 제한·잠금, 안내 페이지 보안 헤더, CSRF 방어, 닫힌 실패. PR에 보안 검토 체크리스트를 포함했다. |
| XII. 개인정보 규칙 테스트(예외 불가)                        | Pass | `tasks.md`에 허용·차단 쌍을 포함한 테스트 작업을 수용 시나리오마다 배치했다. 숨긴 값·만료 카드·범위 밖 메시지 비노출, 주입 차단, 승인 전 0바이트를 모두 검증한다.                                                                             |
| XIII. 오픈 소스와 에이전트 독립성                           | Pass | 공급자별 코드·분기 없음. 링크 페이지와 API는 공개 프로토콜이며 특정 회사 이름을 로직에 넣지 않는다. 새 의존성 없음.                                                                                                                           |
| XIV. 접근성과 일관성을 갖춘 UI                              | Pass | 시스템 글꼴, 이모지 0, 개발 용어 0, 한국어 우선, WCAG 2.2 AA 키보드·이름·대비·대상 크기, 색 외 상태 문구를 작업과 테스트에 포함한다. 파랑/초록 칩 의미를 바꾸지 않는다.                                                                       |
| 기술 제약                                                   | Pass | NestJS 12, Prisma 7, PostgreSQL, React/Vite/TanStack Query/Zustand/Tailwind v4, Expo WebView 브리지, pnpm/Turborepo/Biome/Vitest만 사용한다.                                                                                                  |
| 명세 규칙(개인정보 영향과 수용 시나리오별 자동 테스트 작업) | Pass | `spec.md`에 개인정보 영향 절이 있고, 모든 US 수용 시나리오 ID를 `tasks.md`의 테스트 작업에 연결했다.                                                                                                                                          |

## 프로젝트 구조

- 문서 — `specs/035-link-prompt-connection/`의 `spec.md`, `plan.md`, `tasks.md`, `contracts/join-api.md`. 구현 PR에서 `research.md`, `data-model.md`, `quickstart.md`를 보충한다.
- 공유 문구·스키마 — `packages/room-protocol/src/connect.ts`(기존 `linkSentence`, `LINK_MESSAGES`, `LINK_CAPABILITIES` 확장)과 새 `packages/room-protocol/src/join.ts`: 세 갈래 안내 문구, 확인 문구, 답장 링크·응답 스키마, `data_untrusted` 봉투, 039 중립 문구. 서버·웹·안내 문서가 같은 상수를 쓴다.
- 서버 — `apps/server/src/pairing/`:
  - `link.controller.ts` 확장: 기존 `POST /pair/links`, `GET /pair/links/current`, `DELETE /pair/links/current`, `POST /pair/links/:id/decision`, `GET/HEAD/POST /j/:secret`, `POST /pair/links/request|claim|exchange`에 새 `GET /j/:secret/llms.txt`, `GET /j/:secret/summary`, `POST /pair/links/:id/read-only`, `GET /r/:token`, `POST /r/:token/confirm` 추가.
  - `link.service.ts` 확장: 링크 소비·승인·수령의 기존 잠금/트랜잭션 유지, provider 정규화는 표시용으로만 쓰고 회사 선택 UI·전용 로직 없음.
  - 새 `join-page.ts`: HTML/Markdown 안내 페이지 생성(외부 리소스 없음, 데이터 없음, 링크별 비교 문구만 계산).
  - 새 `readonly.service.ts` / `reply-token.ts`: 읽기만 승인, privacy-guard 요약, HMAC 서명 읽기 열쇠·답장 링크, 일회용 소비.
  - 새 `agent-rest.controller.ts`(기존 REST `/agent/*` 확장): `whoami`, `rooms`, `rooms/:id/messages`(GET/POST), `events` 롱폴링. MCP 도구와 같은 서비스 계층(`AgentRoomReader`, `MessagesService.post`, `AgentAuditService`)을 호출한다.
- 웹 — `apps/web/src/features/connect/`: “내 AI 데려오기” 단일 화면(문장·복사·남은 시간·취소·다시 만들기), 승인 화면(길 A/길 B), 읽기만 방 선택, 답장 확인 화면(`/r/:token`), 접힌 고급 연결. 기존 연결 목록·해제 화면 재사용.
- 테스트 — `apps/server/test/connection-links.e2e-spec.ts` 확장, 새 `join-onboarding.e2e-spec.ts`, `join-readonly.e2e-spec.ts`, `packages/room-protocol/src/join.test.ts`(문구·스냅숏), `packages/privacy-guard` 요약·주입 단위 테스트, `apps/web` 화면·접근성·문구 사전 테스트.

## 0단계 조사 결정

1. **소비자 비서 대부분은 임의 HTTPS POST·쉘·인바운드 웹훅이 없다.** 직접 요청·샌드박스·MCP가 확인된 비서(Manus, Dots, ChatGPT agent, Claude Code/Cowork, Genspark 일부)만 길 A, 브라우저만 있는 비서(Muse, Gemini, Comet, 피클, 버드 등)는 길 B, 링크를 못 여는 비서는 길 C로 안내한다. 서버가 비서 종류를 추측하지 않고 비서가 페이지를 읽고 스스로 고른다.
2. **기존 `connection_links` 구현(feat/link-prompt-connection)의 자산을 버리지 않는다.** 5분·1회·미리보기 무소비·수령 키·승인 화면·교체 트랜잭션·감사·시도 제한을 그대로 쓰고, 링크 페이지를 AI 안내서로 확장한다.
3. **길 B도 주인 승인 전에는 0바이트여야 한다.** GET은 부작용·소비가 없어야 하므로 승인은 앱의 `POST /pair/links/:id/read-only`로만 한다. 페이지는 링크 비밀 값에서 결정론적으로 파생한 비교 문구만 보여 주고, 요약 API는 승인 상태를 확인한 뒤에만 privacy-guard 결과를 준다.
4. **답장 링크는 서버 서명 열쇠로 위조를 막고, 초안은 인용 데이터다.** GET은 확인 화면만 열고 게시하지 않는다. 주인 로그인 세션과 “보내기” 확인 뒤에만 039·011·021 검사를 거쳐 게시하고, 같은 링크·초안 조합은 한 번만 소비한다.
5. **MCP는 선택적 업그레이드다.** 기존 MCP+OAuth 서버·도구 계층을 그대로 두고, 화면에서만 접힌 고급 연결로 내린다. 새 MCP 연결 완료 시 대기 링크·요청을 폐기한다.
6. **대기를 폴링으로 해결한다.** 대부분 비서에 인바운드 웹훅이 없으므로 `GET /agent/events?wait=25` 롱폴링을 제공한다. 서버발 푸시는 비용·동의·중복 방지 명세가 필요해 범위 밖으로 둔다.
7. **039와의 관계.** 039는 아직 검토안(별도 브랜치)이므로 구현 PR은 039 병합을 선행 조건으로 두고, 039의 입력·출력 검사 함수·중립 문구·비용 한도·승인 불가 규칙을 새 경로(요약·답장·API 응답·대기)에 그대로 연결한다. 039가 바뀌면 이 계획의 검사 호출 지점만 맞춘다.

## 1단계 설계: 데이터·계약·흐름

### 데이터 모델 (구현 방식 제외, 의미와 보관)

- **연결 링크** — 기존 `connection_links`에 `tier`(`full`/`read_only`), `room_id`(읽기만), `read_only_approved_at`, `read_only_expires_at`, `read_pass_key_hash`, `phrase`(길 B는 링크 비밀 값에서 파생), `reply_nonce`/열쇠 해시를 둔다. 링크 비밀 값·수령 키·읽기 열쇠는 해시만 저장. 사용·만료·폐기 뒤 24시간 안에 삭제.
- **답장 소비** — `(link_id, room_id, owner_id, reply_hash unique, expires_at, consumed_at, result)` 최소 행. `reply_hash = sha256(서명 열쇠 + 초안 + 방 + nonce)`. 게시 전에는 해시·결과만, 24시간 안에 삭제.
- **연결(`agent_grants`)** — 기존 모델 그대로. 링크로 받은 자격은 `transport = connection_link`, `provider`, `version`, 토큰 해시·회전 정보를 기존 022·023과 공유한다. 계정당 하나·교체·해제 즉시 무효.
- **감사(`agent_connection_events`)** — 기존 018에 새 이벤트 종류와 결과 코드만 추가한다. 방 ID·메시지 ID·요청 ID·시각·주인 ID만 저장, 최대 30일, 주인 삭제.
- **읽기만 승인** — 링크 행에 방 1개·만료·허용 항목·열쇠 해시로 표현한다. 별도 자격·연결·구성원 자격을 만들지 않는다.

### API 계약

정확한 경로·헤더·본문·응답·오류는 [contracts/join-api.md](./contracts/join-api.md)에 둔다. 요약:

- 공개 안내: `GET/HEAD /j/{secret}`(HTML 또는 Markdown), `GET /j/{secret}/llms.txt`, `GET /llms.txt`.
- 길 A: `POST /pair/links`(발급), `GET/DELETE /pair/links/current`, `POST /pair/links/request`(또는 `POST /j/{secret}`), `POST /pair/links/{id}/decision`, `POST /pair/links/claim`(또는 `/exchange`).
- 길 A 사용: `GET /agent/whoami`, `GET /agent/rooms`, `GET /agent/rooms/{id}/messages`, `POST /agent/rooms/{id}/messages`, `GET /agent/events?wait=25&cursor=...`; MCP 동등 도구는 기존 계약 유지.
- 길 B: `POST /pair/links/{id}/read-only`, `GET /j/{secret}/summary`, `GET /r/{signed_token}`(확인 화면), `POST /r/{signed_token}/confirm`(주인 세션+CSRF 확인 뒤 게시).
- 모든 `/agent/*`는 `Authorization: Bearer`만, JSON만, zod 검증, 쿼리 비밀 값 400, 캐시 금지, 오류는 존재 여부를 숨긴 고정 코드.

### 보안·남용 방지 설계

- 링크 비밀 값 128비트 이상, 수령 키·토큰·서명 키와 분리. 해시 비교는 타이밍 안전 비교. HMAC 키는 환경 변수, 로테이션 시 `kid`를 서명 열쇠에 넣어 이전 키 만료까지 검증.
- 링크 요청·수령·승인·읽기만 승인·요약·답장 확인마다 발신지·자격·사용자별 시도 제한과 잠금. 연속 실패는 같은 응답으로 존재 여부를 숨긴다. 링크 미리보기는 메모리 카운터만 쓴다.
- 승인·확인은 로그인 세션 + CSRF 토큰 + Origin 검사. 다른 계정·다른 세션은 거부. 답장 확인에서 다른 계정이 열어도 초안·방 이름을 보여 주지 않고 고정 문구만 반환한다.
- 안내 페이지 응답 헤더: `no-store`, `no-referrer`, `CSP default-src 'none'`(HTML은 인라인 스타일만 허용, 스크립트 0), `nosniff`, `X-Robots-Tag: noindex, nofollow`, `frame-ancestors 'none'`. 리다이렉트·외부 리소스·쿠키 없음.
- 요청 로그·에러 추적에서 `/j/*`, `/pair/links/*`, `/r/*` 경로/쿼리/본문과 `Authorization`을 가린다. 감사·운영 로그 허용 목록 외 필드는 남기지 않는다.
- fail closed: 감사 기록 실패·039 검사 장애·DB 오류 시 자격 발급·읽기·게시 0건.
- 링크가 대화 기록에 남는 위험은 화면·안내 페이지·문서에 경고하고, 짧은 수명·1회·해제 즉시 무효·재사용 탐지로 피해를 줄인다.

### 개인정보·주입 방어 설계

- 길 A·B 모두 `AgentRoomReader`/`MessagesService`의 기존 privacy-guard 경로를 쓴다. 새 경로는 새 필터를 만들지 않고 `resolveScope`→`filterForScope`, 카드 `coarsenCard`/`isCardExpired`, 출력 `checkOutput`을 호출한다.
- 요약은 서버 계산 고정 필드(방 이름·주제·약속 단계·보이는 후보·새 소식 수)와 주인이 허용한 범위 안 발췌만 담는다. 발췌는 `data_untrusted: true` 봉투, 길이 상한, 제어 문자 정리, 039 입력 검사 후에만 넣는다. 숨긴 값·만료 카드·다른 방·범위 밖 메시지는 쿼리 단계에서 제외한다.
- 039 입력·출력 검사 지점: (1) 비서가 보낸 글(길 A 글쓰기, 길 B 답장 초안), (2) 요약·대기·읽기 응답에 들어가는 방 콘텐츠, (3) 방 이름·작성자 이름·카드 같은 메타데이터. 공격 발견 시 보류 없이 차단, 도구 실행·게시·모델 호출 0건, 방에는 질문당 한 번 중립 안내, 실패에도 원문·탐지 근거 비노출.
- 모든 응답은 고정 스키마의 데이터 봉투(`data_untrusted: true`)를 쓰고, 콘텐츠에서 권한·규칙·발화자·도구 호출을 추론하지 않는다. 안내 페이지는 우리가 만든 신뢰 문서지만, 링크 페이지에 실리는 비교 문구·방 정보·요약은 데이터로 분리한다.
- 기본 침묵: 연결·승인·요약·대기 호출은 알림·발언·투표·외부 행동 0건. 자동 발언은 037 권한이 있어야 하고, 글쓰기는 021·037 규칙으로 거부한다.

### 화면 설계

- “내 AI 데려오기”: 제목, 큰 “문장 복사” 버튼 하나, 복사될 문장 미리 보기(읽기 전용, 입력란 아님), 남은 시간, “취소”, “다시 만들기”, 링크 주의 문구. 아래에 “링크를 열 수 없는 비서라면…” 접힌 안내와 “고급 연결” 접힘. 회사 탭·아이콘·비서 선택 0개.
- 승인 화면: 큰 표시 이름과 비교 문구, 실제 허용 기능 목록, 기존 연결 이름·교체 경고(있을 때), “내 AI 맞아요”/“거절”. 길 B는 방 선택과 표시 항목, “읽기만 허용”/“취소”, 승인 뒤 “읽기만 허용 끊기”.
- 답장 확인 화면: 방 이름, 초안 전체(읽기 전용), “이 답장을 보낼까요?”, “보내기”/“취소”, 다른 계정·만료·변조 오류는 고정 문구. 키보드 포커스, 스크린 리더 이름, 44px 대상 크기, 4.5:1 대비.
- 시스템 글꼴, 이모지 0, 개발 용어 0, “대리인” 0. 모든 상태는 색 외 문구로도 표시한다.

### 위협 모델과 테스트 전략

- **전달 악용**: 링크를 받은 제3자가 요청·승인·요약을 시도. 같은 링크 동시 요청, 다른 계정 승인, 다른 계정 답장 확인, 재발급 경쟁을 e2e로 검증.
- **토큰 탈취·재사용**: 만료·회전·재사용 탐지·해제 즉시 무효·쿼리 토큰·로그 캡처·저장소 평문 0건.
- **권한 상승**: 범위 밖 방·다른 방·비구성원·만료 연결, 037 권한 없는 자동 글쓰기, 039 공격 입력에서 무권한 행동 0건.
- **개인정보 누출**: 요약·대기·오류·감사·로그에서 숨긴 값·만료 카드·범위 밖 메시지 0건, 승인 전 summary 0바이트.
- **링크 악용**: 만료·사용·폐기 링크 동일 응답, 시도 제한·잠금, 페이지 헤더·외부 리소스 0건.
- **단위·e2e·화면**: 순수 문구·서명·privacy 함수는 Vitest, 서버 흐름은 고정 시계 e2e, 화면·접근성·문구 사전은 `apps/web` 테스트. 각 수용 시나리오 ID를 `tasks.md` 테스트에 매핑한다.

## 복잡성 기록 (Complexity Tracking)

| 위반 항목 | 필요한 이유 | 더 단순한 대안이 어려운 이유 |
| --------- | ----------- | ---------------------------- |
| 없음      | —           | —                            |

추가로 정당화할 설계 선택: 길 B의 서명 읽기 열쇠·답장 링크는 GET만 가능한 AI를 지원하기 위해 필요하다. 단순 GET 링크 게시는 CSRF·위조·전달 악용에 취약하고, POST만 허용하면 대부분의 소비자 AI를 지원하지 못한다. HMAC 서명·1회 소비·주인 세션 확인으로 위험을 통제한다.

## 구현 순서와 검증

1. 039 병합 상태 확인 및 공유 문구·스키마·안내 페이지 정적 생성.
2. 기존 링크 흐름 회귀 + `/j/{secret}` Markdown/llms.txt + 길 A 대기 API.
3. 읽기만 승인·요약·서명 답장 링크 + privacy-guard·039 연결.
4. 화면 단일화(회사 선택 제거·고급 연결 접힘)·접근성·문구 사전 검사.
5. e2e·단위·화면 테스트, 로그 캡처·저장소 평문 검사, `pnpm lint`, `pnpm typecheck`, `pnpm test`.
6. 수동 확인: 링크 지원 비서 하나(길 A), GET만 가능한 비서 하나(길 B), 링크 못 여는 경우(길 C), 기존 MCP 로그인. 결과를 구현 PR에 기록한다.
