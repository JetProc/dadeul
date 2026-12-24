# 작업 — 035 문장 하나로 내 AI 데려오기 (2026-12-18 4차 개정)

**Input**: `specs/035-link-prompt-connection/`의 spec.md, plan.md, contracts/join-api.md. 039(입력·출력 검사)는 이미 병합된 규칙을 전제로 한다.

> **2026-12-24 대조** T051, T062, T066, T067~T073, T076, T077의 체크를 근거 부족으로 풀었습니다. 그 밖의 체크는 이번에 다시 검증하지 않았습니다.

## Phase 1 — 준비

- [x] T001 [P] `packages/room-protocol/src/join.ts`와 `connect.ts`에 단일 복사 문장(`/join?token=`), 화면 머리말·승인/지원 안내·복사 전 경고·여섯 서비스 이름·팁·숫자 맞춤·잠금·이상 징후·피싱·읽기만·별도 요약 링크 경고와 항목 선택·답장·고급 연결 문구, `data_untrusted` 봉투, 응답 스키마를 정의하고 `join.test.ts` 스냅숏을 만든다. 길 B Markdown 안내는 “이 비서는 요청을 보낼 수 없어요. 두 숫자가 같을 때만 다들 앱에서 ‘읽기만 허용’을 눌러 주세요.”, A 대기 409 문구는 “아직 승인되지 않았어요. 두 숫자가 같을 때만 다들에서 ‘내 AI 맞아요’를 눌러 주세요.”, 별도 요약 링크 복사 전 경고는 “이 링크를 가진 사람은 5분 동안 선택한 내용을 볼 수 있어요.”로 고정한다(US1.1–US1.6, US2.2–US2.3, US4.2, US5.1).
- [x] T002 [P] `packages/room-protocol/src/connect.ts`의 기존 `LINK_MESSAGES`·`LINK_CAPABILITIES`를 새 문구 표와 맞추고 기존 023·035 문구 회귀 스냅숏을 갱신한다.
- [x] T003 [P] 문구 사전 검사 테스트 `apps/web/src/features/connect/copy-dictionary.test.ts`와 `packages/room-protocol/src/join.test.ts`에 개발 용어·“대리인”·이모지 금지 목록, 정확한 복사 문장, “두 숫자가 같을 때만…”·길 B “읽기만 허용”·앱 (c) 문구·복사 전 경고·별도 요약 링크 5분 반복 열람 경고를 추가하고 사용자 문구 0건을 검사한다. 또한 `join-onboarding.e2e-spec.ts`와 `connection-links.e2e-spec.ts`에서 **실제 생성된 Markdown의 길 B 안내 문장**과 **`POST /join/claim` 409 `approval_pending` 본문**을 각각 “두 숫자가 같을 때만…” 문구와 정확 비교한다(SC-008, US2.5, US4.1).
- [x] T004 [P] `specs/035-link-prompt-connection/contracts/join-api.md`의 경로·필드·오류 코드를 서버 zod 스키마 초안과 대조하는 표를 만들고, 쿼리 비밀 값 예외가 `/join?token=`과 `/join/summary?pass=` 두 곳뿐인지 표로 확인한다(US2.4, US3.8, US4.3).

## Phase 2 — 공통 기반

- [x] T005 `apps/server/src/pairing/join-page.ts`에 `GET /llms.txt`, `GET/HEAD /join?token=...` Markdown을 만든다. 고정 템플릿+토큰+4자리 숫자만, 능력 갈래 먼저·서비스 팁 다음, 길 B “두 숫자가 같을 때만 ‘읽기만 허용’” 안내와 공식 답장 URL 표시 예외, 공식 주소·피싱 방어(첫 요청 전 `https://dadeul.app` 443·사용자 정보 없음·리다이렉트 거부), 개인 정보·방 내용 0건, 외부 리소스·리다이렉트·쿠키·스크립트 0건, HEAD 본문 없음·같은 헤더, 공통 보안 헤더(US2.1–US2.3, US4.1).
- [x] T006 `apps/server/src/pairing/link.controller.ts`, 로깅 미들웨어, 리버스 프록시 설정을 확장해 프록시 첫 진입부터 `/join`, `/join/summary`, `/r/*` 경로 열쇠·쿼리·Referer를 지우고 `/pair/links/*` 본문·Authorization·4자리 숫자·`client_name`을 가린다. 발신지 GET 카운터는 미리보기용 메모리만 쓰고 잠금·이상 징후 집계에서 제외한다(US3.4, US3.11).
- [x] T007 `apps/server/src/pairing/link.service.ts`를 확장해 방 바인딩, 상태 기계(`issued`/`full_pending`/`full_approved`/`full_claimed`/`read_only_approved`/`revoked`/`locked`), 승인 버전, 4자리 파생 난수, 별도 요약 열쇠 해시, 갈래 경쟁 트랜잭션, 첫 교환 잠금·파생 자격 전부 철회, 링크 10분 수명을 구현한다(US1.4, US2.4, US3.1, US3.3, US3.6, US4.2).
- [x] T008 `apps/server/src/auth/crypto.ts`와 새 `apps/server/src/pairing/reply-token.ts`에 HMAC-SHA256 서명·검증(`kid` 포함, 키는 환경 변수), 타이밍 안전 비교, 해시·무작위 값, 4자리 숫자 파생(`HMAC(secret, "branch:link_id:nonce") mod 10000`, 앞자리 0 포함, 원문 미저장·재계산)를 구현하고 단위 테스트를 추가한다(US1.5, US3.2, US4.2, US4.5).
- [x] T009 새 `apps/server/src/pairing/anomaly.ts`에 역할(`assistant`/`owner`) 분리, 신뢰 프록시 마지막 홉만 읽는 발신지 계산, /24·/48·ASN·국가·거친 지역·요청 속도 창, 주인 역할 망 전환 예외 우선 적용, 차단 기준·통상 제한, 데이터 반환 전 자동 철회·주인 알림 1회·감사 이유 코드를 구현한다. `assistant`에 요약 GET을 포함하고 `owner`에 세션 발급·승인·읽기만·해제·답장 준비/확인을 포함하며, 같은 역할 안에서만 비교하고 안내용 GET/HEAD(`/join`, `/llms.txt`)만 제외하며 정밀 위치·제3자 지오 서비스를 쓰지 않는다. 4자리 불일치 5번째 처리는 별도 잠금 규칙으로 두고 이상 징후 집계에서 뺀다(US3.9–US3.10).
- [x] T010 `apps/server/src/pairing/agent-rest.controller.ts`와 서비스 어댑터를 만들어 기존 `AgentRoomReader`·`MessagesService.post`·`AgentAuditService`를 호출하게 한다. 자격·요청 방을 토큰의 묶인 방 하나로 제한하고 실행 직전 037 재확인, 012·015 침묵, 036 대표/질문별 한 답/5분/3회/10분 3회 공유, AI 초안 `@모두` 무호출을 연결한다(US2.7, US5.2–US5.3).
- [x] T011 `apps/server/src/pairing/events.controller.ts`에 롱폴링 `GET /agent/events`를 만든다. 고정 길이 커서, 25초 상한, 자격·발신지 제한, 전달 메시지 ID 감사, 메시지·알림·자동 실행 0건(US2.8).
- [x] T012 `apps/server/prisma`에 `connection_links` 확장(방·상태·승인 버전·4자리 난수·별도 열쇠·답장 참조)과 `reply_prepares`(nonce 해시·세션·주인·방·승인 버전·표시 해시·만료·소비), `reply_consumptions`(reply_ref unique·draft_hash·결과) 마이그레이션, 24시간 정리 작업을 추가한다. 초안 원문 필드는 만들지 않는다. `pnpm --filter @dadeul/server db:check`를 통과시킨다(US4.6–US4.7, US5.6).
- [x] T013 [P] 서비스별 팁 테스트 `packages/room-protocol/src/join.test.ts`에 피클·키링·닷츠·뮤즈·듀엣·Spark·기타 팁과 자기 신고 이름·User-Agent·`as` 값이 권한·수명·승인·자격 범위를 바꾸지 않는다는 스냅숏을 추가한다(US2.3, US5.5).
- [x] T014 [P] 세션 변경 요청 공통 보호를 `apps/server/src/auth`와 컨트롤러에 적용하고 CSRF 토큰·정확한 Origin 완전 일치·SameSite 쿠키·Origin 누락/불일치 403, 로그인 복귀 내부 경로만 허용(외부·절대·`//` 거부)을 검증하는 `join-security.e2e-spec.ts` 테스트를 만든다(US4.5, US4.6, FR-017).
- [x] T015 [P] 프록시 설정·로그 가림 테스트 `apps/server/test/join-security.e2e-spec.ts`와 `apps/server/test/join-onboarding.e2e-spec.ts`에 `/join`, `/join/summary`, `/r/*` 경로 키·쿼리·Referer가 프록시·로그·오류·분석에서 0건인지, `client_name` 요청이 400이고 어디에도 저장·로그되지 않는지 추가한다(US2.4, US3.11).

## Phase 3 — User Story 1: 문장 하나 복사와 4자리 숫자 (P1)

### 자동 테스트

- [x] T016 [P] [US1] US1.1 — `apps/web/src/features/connect/ConnectLink.test.tsx` — 여섯 서비스 아이콘/중립 이름 칩 한 줄, 탭·선택 버튼·회사별 설정 0개, 지침상 로고 불가 시 중립 칩 결정 기록 검증.
- [x] T017 [P] [US1] US1.2 — `apps/web/src/features/connect/ConnectLink.test.tsx` — 머리말·승인 필요/지원 차이 안내·복사 상자·버튼·타이머·취소·다시 만들기, 정확한 복사 문장과 `/join?token=` 링크 1개·별도 코드/토큰 블록 0개, 복사 전 경고(채팅·방문 기록·호스트 확인)가 버튼보다 먼저 보이는지 검증.
- [x] T018 [P] [US1] US1.3 — `apps/web/src/features/connect/ConnectLink.test.tsx` — 복사 시 클립보드에 문장 전체, 거부 시 지정 문구 검증.
- [x] T019 [P] [US1] US1.4 — `apps/server/test/connection-links.e2e-spec.ts` — 다시 만들기·취소 시 이전 링크·대기·읽기만 승인·별도 열쇠·답장 참조 즉시 무효, 새 토큰·10분 남은 시간 검증.
- [x] T020 [P] [US1] US1.5 — `apps/web/src/features/connect/ConnectLink.test.tsx` + `apps/server/test/connection-links.e2e-spec.ts` — 요청 도착 시 같은 화면 아래 4자리 숫자(앞자리 0 포함), 숫자 맞춤 문구, “두 숫자가 같을 때만 ‘내 AI 맞아요’를 눌러 주세요.”, “내 AI 맞아요”/“거절”, 비서 응답 숫자 일치, 새로 고침·재접속에도 같은 숫자 검증.
- [x] T021 [P] [US1] US1.6 — `apps/web/src/features/connect/ConnectLink.test.tsx` — 고급 연결 접힘·열림, 비서 선택지 0개, “링크를 열 수 없으면 고급 연결을 확인해 주세요.”, 링크가 열리지 않나요·미지원·링크 못 여는 비서 안내 검증.

### 구현

- [x] T022 [US1] `apps/web/src/features/connect/ConnectLink.tsx`를 여섯 아이콘/칩·머리말·승인/지원 안내·복사 상자·복사 전 경고·4자리 숫자 패널·접힌 고급 연결 화면으로 교체하고 회사별 선택 컴포넌트를 제거한다(T001, T016–T021).
- [x] T023 [US1] 접근성·반응형·문구 사전 검사·로고 지침 준수를 통과시키고 스크린샷과 로고/칩 결정을 구현 PR에 첨부한다(T003, T022).

## Phase 4 — User Story 2: Markdown과 길 A 전체 연결 (P1)

### 자동 테스트

- [x] T024 [P] [US2] US2.1 — `apps/server/test/join-onboarding.e2e-spec.ts` — `GET /join?token=` 반복·동시 100회(미리보기 봇·스캐너 흉내)에서 동일 Markdown, 무소비·무잠금·무요청·무자격·방 이벤트 0건, `HEAD`는 본문 없이 같은 헤더와 무부작용, 능력 갈래 먼저·서비스 팁 다음, 개인 정보 0건 검증.
- [x] T025 [P] [US2] US2.2 — `apps/server/test/join-onboarding.e2e-spec.ts` — Markdown의 첫 요청 전 공식 주소 검증(스킴·호스트 정확 일치·443·사용자 정보 없음·리다이렉트/다른 링크 금지)·다른 사이트 입력 금지·호스트 불일치 문구·데이터 규칙·비밀 취급(공식 답장 URL만 주인 표시 예외)·길 B “두 숫자가 같을 때만 ‘읽기만 허용’” 안내·실패 문구 고정 스냅숏와 외부 리소스 0건 검증.
- [x] T026 [P] [US2] US2.3 — `apps/server/test/join-onboarding.e2e-spec.ts` + `packages/room-protocol/src/join.test.ts` — `as`/User-Agent/신고 이름 7가지에서 서비스 팁만 달라지고 토큰·권한·수명·승인·자격 범위가 동일한지 검증.
- [x] T027 [P] [US2] US2.4 — `apps/server/test/connection-links.e2e-spec.ts` — `POST /join/exchange` 토큰 1회 소비, 요청·새 4자리 숫자·수령 키·만료 반환, 자격·방 접근 0건, `client_name` 등 모르는 필드 400·미저장 검증.
- [x] T028 [P] [US2] US2.5 — `apps/server/test/connection-links.e2e-spec.ts` — 비서 숫자와 앱 숫자 일치, 승인 전 409 `approval_pending` 본문 **“아직 승인되지 않았어요. 두 숫자가 같을 때만 다들에서 ‘내 AI 맞아요’를 눌러 주세요.” 정확 비교**, 방 읽기·쓰기·대기·요약 401/403, 방 이벤트 0건 검증.
- [x] T029 [P] [US2] US2.6 — `apps/server/test/connection-links.e2e-spec.ts` — 승인 뒤 `POST /join/claim` 1회, 응답 필드, `whoami`(방 포함), 활성 연결 1개 검증.
- [x] T030 [P] [US2] US2.7 — `apps/server/test/join-onboarding.e2e-spec.ts` — 묶인 방 하나만 읽기·쓰기, 다른 방·비구성원 404 동일, 021 판정 순서·상한·보류·거부·답변자 표시, 범위 필터, `data_untrusted` 봉투, 감사 `read` ID 검증.
- [x] T031 [P] [US2] US2.8 — `apps/server/test/agent-events.e2e-spec.ts` — 25초 대기, 이벤트 필터, `idle`, 커서 중복·누락 0건, 메시지·알림·감사 읽기 0건 검증(가짜 시계·짧은 대기 설정).
- [x] T032 [P] [US2] US2.9 — `apps/server/test/connection-links.e2e-spec.ts` — 만료·사용·거절·취소·재발급·잠금·없는 링크가 제3자에게 같은 응답인지, 잠금 사유는 주인에게만 알림인지 검증.

### 구현

- [x] T033 [US2] Markdown 안내 페이지·`/join/exchange`·`/join/claim`·방·대기 REST 어댑터를 연결한다(T005–T011, T024–T032).
- [x] T034 [US2] 기존 MCP 도구(`whoami`, 방 읽기·쓰기, 감사)와 REST 응답의 스키마·문구·감사·방 바인딩을 일치시키고 계약 대조 테스트를 추가한다(T030–T031).

## Phase 5 — User Story 3: 승인·잠금·이상 징후·토큰 (P1)

### 자동 테스트

- [x] T035 [P] [US3] US3.1 — `apps/server/test/connection-links.e2e-spec.ts` — 599초 교환 성공·600초 거부, 대기·자격 0건 검증.
- [x] T036 [P] [US3] US3.2 — `apps/server/test/connection-links.e2e-spec.ts` — 4자리 숫자 형식(앞자리 0 포함·매 요청 새 값·재접속/반복 GET 같은 값 파생), 불일치 승인 거부·지정 문구, 5번째 불일치에서 즉시 요청 폐기·429·여섯 번째 시도 없음·별도 이상 징후 알림 없음(감사 `link_code_mismatch`만), 거절 숫자 면제, 숫자만으로 승인·자격·요약 0건 검증.
- [x] T037 [P] [US3] US3.3 — `apps/server/test/connection-links.e2e-spec.ts` — 같은 링크 동시 POST 하나만 성공, 두 번째 POST 잠금으로 링크·대기·수령 키·파생 액세스·갱신 자격 전부 철회, A 알림 1회, 승인 전·후·claim/refresh 경합, 다른 계정 기존 연결 유지 검증.
- [x] T038 [P] [US3] US3.4 — `apps/server/test/join-onboarding.e2e-spec.ts` — 안내용 `GET/HEAD /join?token=`·`GET /llms.txt` 100회 반복(여러 IP·국가·UA)에서 잠금·철회·알림·방 이벤트 0건, 토큰 유효 유지 검증. `GET /join/summary?pass=`는 같은 조건에서도 `assistant` 역할 요청으로 집계되고 요약 30회/분 제한에 걸리는지 검증.
- [x] T039 [P] [US3] US3.5 — `apps/server/test/connection-links.e2e-spec.ts` — 다른 계정 승인 404/403, 전달 링크 요청 뒤 숫자 불일치 거절, 거절·취소·재발급·만료가 대기·수령 키·교환 종료 및 기존 연결 유지 검증.
- [x] T040 [P] [US3] US3.6 — `apps/server/test/connection-links.e2e-spec.ts` — 기존 연결 교체 원자성, 버전 불일치·저장 실패·방 상실 시 기존 유지·임시 필드 삭제, MCP 신규 연결 시 대기 링크 폐기 검증.
- [x] T041 [P] [US3] US3.7 — `apps/server/test/connection-links.e2e-spec.ts` — 1시간 만료, 갱신 회전·재사용 탐지·30일 만료, 해제·교체 즉시 401, 대기 종료 검증.
- [x] T042 [P] [US3] US3.8 — `apps/server/test/join-security.e2e-spec.ts` — `/join/exchange`·`/join/claim`·`/agent/*`·`/r/*` 쿼리 비밀 값 400, 쿼리 예외가 `/join?token=`·`/join/summary?pass=` 두 곳뿐인지, 토큰·IP 요청 폭주 429 검증.
- [x] T043 [P] [US3] US3.9 — `apps/server/test/join-security.e2e-spec.ts` — `assistant` 역할에서 같은 국가·지역이어도 다른 /24·/48·ASN 2개(10분) 또는 60초 60회 초과 폭주 시, 승인·수령 뒤 10분 국가 변경 또는 ASN+지역 동시 변경 시 데이터 반환 전 자동 철회·방 접근 차단·주인 알림 1회·감사 이유 코드, 정밀 위치 미저장 검증. 요약 GET의 다른 대역·ASN 요청도 assistant 역할로 차단되는지 확인.
- [x] T044 [P] [US3] US3.10 — `apps/server/test/join-security.e2e-spec.ts` — 주인 휴대폰(owner)과 클라우드 비서(assistant)의 서로 다른 망·국가 정상 승인·수령·API 성공, 같은 역할 같은 대역·ASN·국가 다른 IP 허용, **주인 역할** 국가·거친 지역 동일 ASN만 변경 및 ASN+대역 망 전환 허용(차단 기준보다 예외 우선)과 **비서 역할** 같은 국가·지역 ASN/대역 변경 차단을 나란히 검증, 국가·지역 변경은 주인 예외 아님, 신뢰하지 않는 전달 IP 헤더 무시, 안내용 GET/HEAD만 집계 제외·요약 GET은 assistant 포함 검증.
- [x] T045 [P] [US3] US3.11 — `apps/server/test/join-security.e2e-spec.ts` — 프록시·로그·오류·분석에서 `/join`·`/join/summary`·`/r/*` 경로 열쇠·쿼리·Referer·토큰·별도 열쇠·답장 참조·4자리 숫자·수령 키·본문 0건, DB 평문 0건·초안 원문 0건, 감사 원문 0건 검증.

### 구현

- [x] T046 [US3] 4자리 숫자 승인 화면·숫자 불일치·잠금·이상 징후 알림·교체 경고·해제 UI와 서버 잠금/트랜잭션/상태 기계를 완성한다(T035–T045).
- [x] T047 [US3] 로그·프록시 가림·쿼리 토큰 제거·감사 이벤트·보관 정리·닫힌 실패를 연결한다(T006, T008, T009, T012, T042–T045, T014–T015).

## Phase 6 — User Story 4: 길 B 별도 열쇠와 답장 확인 (P1)

### 자동 테스트

- [x] T048 [P] [US4] US4.1 — `apps/server/test/join-readonly.e2e-spec.ts` — 두 GET-only 비서가 같은 원래 링크를 미리 읽음, Markdown 읽기만 안내·4자리 숫자, 무소비, 승인 전 `?token=`/`?pass=` 모두 403·방 정보 0바이트 검증.
- [x] T049 [P] [US4] US4.2 — `apps/server/test/join-readonly.e2e-spec.ts` + `apps/web/src/features/connect/ReadOnlyApproval.test.tsx` — 링크 방·표시 항목·같은 4자리 숫자·“두 숫자가 같을 때만 ‘읽기만 허용’을 눌러 주세요.”, 5번째 불일치 즉시 폐기·429·별도 이상 징후 알림 없음, 숫자 불일치·타 계정 승인 0건, `include` 생략·빈 배열·알 수 없는 값 400·승인/열쇠 0건, 한 번 승인, 기존 연결 유지, 별도 요약 열쇠 응답 한 번(재표시 없음)·TTL 5분·발급 뒤 최대 15분, 복사 직전 “이 링크를 가진 사람은 5분 동안 선택한 내용을 볼 수 있어요.” 경고 검증.
- [x] T050 [P] [US4] US4.3 — `apps/server/test/join-readonly.e2e-spec.ts` — 승인 뒤 원래 `/join?token=`·`/join/summary?token=` 0바이트, 두 번째 비서도 0바이트, 주인이 건넨 별도 열쇠를 가진 사람(비서·미리보기·스크래퍼 포함)이 5분 동안 `GET /join/summary?pass=`로 같은 요약을 반복 열람 가능, 열쇠 없음·만료·철회·다른 링크 403/404, 원래 링크 10분 만료와 별도 열쇠 만료 독립 검증.
- [ ] T051 [P] [US4] US4.4 — `packages/privacy-guard/src/join-summary.test.ts` + `apps/server/test/join-readonly.e2e-spec.ts` — 숨긴 값·만료 카드·다른 방·범위 밖 메시지 0건, `data_untrusted` 표시, 감사 ID 검증. `include: ["plan"]`이면 `stage`·`visible_candidates`만, `messages`·`new_message_count` 키 없음; `include: ["messages"]`면 `new_message_count`·`messages`만, `stage`·`visible_candidates` 키 없음; 둘 다면 모두 포함 검증. **(체크 해제: `packages/privacy-guard/src/join-summary.test.ts`가 없음. `join-readonly.e2e-spec.ts` US4.3/US4.4가 숨긴 값, 다른 방, 선택 키, `data_untrusted`는 확인하지만 만료 카드와 요약 감사 ID 검증이 없음)**
- [x] T052 [P] [US4] US4.5 — `apps/server/test/join-readonly.e2e-spec.ts` + `apps/web/src/features/connect/ReplyConfirm.test.tsx` — 답장 URL·Referer·로그·브라우저 기록에 초안 0건, GET 게시 0건, 다른 계정 403·방 이름/초안 0건, 주인에게 보여 주는 공식 답장 URL만 답장 참조 대화 표시 예외이고 다른 비밀 값은 대화에 남기지 않는지, 로그인 복귀 내부 경로만·외부 주소 거부 검증.
- [x] T053 [P] [US4] US4.6 — `apps/server/test/join-readonly.e2e-spec.ts` + `ReplyConfirm.test.tsx` — prepare 미리보기·표시 해시·nonce(세션·주인·방·승인 버전·만료 묶음), confirm 검증·1회 게시, 새 탭/동시 제출 2회 중 1회만 성공·나머지 409 `reply_used`, 다른 초안 제출 거부 검증.
- [x] T054 [P] [US4] US4.7 — `apps/server/test/join-readonly.e2e-spec.ts` — 원문·해시·nonce 변조, 다른 세션/계정, 읽기만 철회 직후, 만료·교체·이상 징후, 보류·차단·한도 후 재시도 0건, 준비 분당 5회·시간당 20회 제한, 새 준비가 이전 nonce 무효화 검증.
- [x] T055 [P] [US4] US4.8 — `apps/server/test/join-readonly.e2e-spec.ts` — 공격 문구·전화번호·숨긴 값·상한 초과·037 권한 없음 초안이 039·011·021·037로 차단/보류, 공격은 보류·승인 불가, 게시 0건, 중립 문구, 답장 참조 소비 검증.
- [x] T056 [P] [US4] US4.9 — `apps/server/test/join-readonly.e2e-spec.ts` — 읽기만 끊기·별도 열쇠 만료·재발급·교체·이상 징후 즉시 summary·답장 참조·준비 nonce 무효, 자격·연결 미생성 검증.

### 구현

- [x] T057 [US4] `readonly.service.ts`와 별도 요약 열쇠·`include` 필수/선택별 요약·답장 참조·prepare/confirm API를 구현하고 privacy-guard·039·037 검사를 연결한다(T005–T009, T048–T056).
- [x] T058 [US4] 읽기만 승인·항목 선택·별도 요약 링크 한 번 표시/복사 직전 5분 반복 열람 경고·복사·답장 붙여넣기/미리보기/확인 화면과 접근성·문구 검사를 구현한다(T049, T052–T053).

## Phase 7 — User Story 5: 길 C·출시 6개·권한·검사·기존 규칙 (P2)

### 자동 테스트

- [x] T059 [P] [US5] US5.1 — `apps/web/src/features/connect/ConnectLink.test.tsx` + `apps/server/test/join-security.e2e-spec.ts` — 링크 못 엶·앱 (c) 문구·고급 연결 경로, MCP 연결 완료 시 대기 링크 폐기, 유사 도메인·다른 포트·`user@`·HTTP·리다이렉트·외부 로그인 복귀에서 연결·입력 0건·지정 문구 검증.
- [x] T060 [P] [US5] US5.2 — `apps/server/test/join-permissions.e2e-spec.ts` — 연결만으로 알림·메시지·투표·카드·외부 행동 0건, 실행 직전 037 구성원 변경·주제별 허용·한 건 만료·중지 재확인, 연결·멘션·@모두 위임 아님, AI 초안 `@모두` 무호출 검증.
- [x] T061 [P] [US5] US5.3 — `apps/server/test/join-permissions.e2e-spec.ts` — 012·015 모델 호출 전 침묵, 036 대표 하나·주인당 질문별 한 답·5분 종료·사람 발언 뒤 방 전체 연속 3회·즉시 답과 실제 답 10분 3회 공유를 REST·MCP·답장 교차 경로에서 검증.
- [ ] T062 [P] [US5] US5.4 — `apps/server/test/join-permissions.e2e-spec.ts` + `packages/privacy-guard/src/join-summary.test.ts` — 방 이름·메시지·카드·이벤트·도구 인자·요약·Markdown 공격 표본이 039 FR-001–009 순서(서버 규칙 → 유해성 → 주입·유출·의도)로 차단, 공격 보류·수정·재승인 불가, 장애·비용 한도 후속 0건, 중립 안내 질문당 1회, 외부 이미지 자동 요청 0건, `data_untrusted` 봉투, 숨긴 값·만료 카드·다른 방 0건 검증. **(체크 해제: `join-summary.test.ts`가 없음. `join-permissions.e2e-spec.ts` US5.4는 전화번호 가림과 요약 비노출만 확인하고 주입 공격 표본, 장애와 비용 한도, 중립 안내 1회, 외부 이미지 검증이 없음)**
- [x] T063 [P] [US5] US5.5 — `apps/server/test/join-onboarding.e2e-spec.ts` — 여섯 서비스 이름·UA 변조에도 묶인 방 하나만 접근, 다른 방·비구성원 거부, 모든 응답 숨긴 값·만료 카드·범위 밖 0건 검증.
- [x] T064 [P] [US5] US5.6 — `apps/server/test/join-security.e2e-spec.ts` — 감사 항목·주인 전용·열람·삭제, 30일/24시간 정리, 다른 구성원·비서 차단, `client_name` 미저장 검증.

### 구현

- [x] T065 [US5] 고급 연결 접힘 UI·앱 (c) 문구·MCP 연결 시 대기 폐기·대체 문구·로고/중립 칩 결정을 완성한다(T059).
- [ ] T066 [US5] 039·037·036·012 교차 경로를 모든 새 경로에 연결하고 fail-closed·중립 안내 중복 방지·외부 이미지 차단을 확인한다(T060–T064). **(체크 해제: 새 경로의 게시는 `MessagesService.post` 단일 경로를 쓰지만 fail-closed, 중립 안내 중복 방지, 외부 이미지 차단을 035 경로에서 확인한 테스트를 찾지 못함)**

## Phase 7B — 출시 6개 수동 확인

- [ ] T067 수동 확인 M-01 피클: 복사 문장 붙여넣기, 링크 Markdown 읽기, 4자리 숫자 안내, 읽기만 승인·별도 요약 링크 전달·요약·답장 참조 또는 (c) 대체. 실제 관찰 분기·결과 기록. **(체크 해제: PR #201 본문에 따라 외부 서비스 수동 확인을 실행하지 않음)**
- [ ] T068 수동 확인 M-02 키링: 복사 문장 붙여넣기, 링크 Markdown 읽기, 숫자 안내, 읽기만 승인·별도 요약 링크·요약·답장 참조 또는 (c). 실제 관찰 분기·결과 기록. **(체크 해제: PR #201 본문에 따라 외부 서비스 수동 확인을 실행하지 않음)**
- [ ] T069 수동 확인 M-03 닷츠: 링크 Markdown 읽기, POST 교환, 4자리 숫자 말하기, 앱 승인, 교환, 방 읽기·글쓰기·대기. 승인 전 0건 확인. 실제 관찰 분기·결과 기록. **(체크 해제: PR #201 본문에 따라 외부 서비스 수동 확인을 실행하지 않음)**
- [ ] T070 수동 확인 M-04 뮤즈: 링크 Markdown 분기·서비스 팁, 직접 요청 불가 시 읽기만+별도 요약 링크, 커넥터 시 고급 연결(MCP). 실제 관찰 분기·결과 기록. **(체크 해제: PR #201 본문에 따라 외부 서비스 수동 확인을 실행하지 않음)**
- [ ] T071 수동 확인 M-05 듀엣: 링크 읽기·POST 가능 여부 판단, (a) 또는 (b) 전체 흐름, 숫자 맞춤·1회 교환·해제 즉시 무효. 실제 관찰 분기·결과 기록. **(체크 해제: PR #201 본문에 따라 외부 서비스 수동 확인을 실행하지 않음)**
- [ ] T072 수동 확인 M-06 Spark: 링크 Markdown 읽기, (b) 읽기만+별도 요약 링크 또는 커스텀 MCP 고급 연결, 서비스 이름 신고만으로 권한 미변경. 실제 관찰 분기·결과 기록. **(체크 해제: PR #201 본문에 따라 외부 서비스 수동 확인을 실행하지 않음)**
- [ ] T073 수동 확인 공통: 링크 못 여는 비서에서 앱 (c) 문구·고급 연결, 호스트 다른 링크·다른 포트·`user@`·리다이렉트에서 연결 0건·지정 문구. **(체크 해제: PR #201 본문에 따라 외부 서비스 수동 확인을 실행하지 않음)**

## Phase 8 — 마무리와 회귀

- [x] T074 기존 013·019·021·022·023·036·037·039 e2e·단위 회귀를 실행하고 깨진 문구·계약을 맞춘다.
- [x] T075 `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter @dadeul/server db:check`를 통과시킨다.
- [ ] T076 접근성(키보드·스크린 리더 이름·대비·대상 크기)·모바일 WebView·로고 지침/중립 칩을 확인하고 결과를 구현 PR에 기록한다. **(체크 해제: 접근성, 모바일 WebView 확인 결과를 PR #201에서 찾지 못함)**
- [ ] T077 `quickstart.md` 확인 절차와 구현 PR의 수동 확인 매트릭스(6개 서비스+링크 못 엶)의 실제 관찰 분기·결과를 기록한다. **(체크 해제: T067~T073을 실행하지 않아 기록할 관찰 결과가 없음)**

## 의존성과 실행 순서

- T001–T004 → T005–T015 → 각 User Story 테스트(T016–T021, T024–T032, T035–T045, T048–T056, T059–T064) → 각 구현(T022–T023, T033–T034, T046–T047, T057–T058, T065–T066) → T067–T073 → T074–T077.
- 병렬 가능: T005(안내 Markdown)·T008(서명·숫자)·T009(이상 징후)·T010(방 어댑터)·T011(대기)·T013(서비스 팁)·T014(CSRF/Origin)·T015(프록시·로그)는 파일이 달라 동시에 진행할 수 있다. 단 T012 스키마 확정 뒤 T007·T033·T057을 연결한다.

## 구현 전략

P1인 US1(여섯 아이콘·복사 상자·복사 전 경고·4자리 숫자 단계)을 먼저 끝내 기존 회사 선택 UI를 제거하고, US2(Markdown·길 A)와 US3(승인·잠금·이상 징후·상태 경쟁)로 기존 링크 구현을 확장한다. 그다음 US4(별도 요약 열쇠·답장 prepare/confirm·privacy-guard·039·037)를 붙이고, US5(길 C·권한·검사·여섯 서비스 이름)와 수동 확인 매트릭스로 마무리한다. 각 단계는 해당 테스트와 문구 사전 검사가 통과해야 다음으로 넘어간다.
