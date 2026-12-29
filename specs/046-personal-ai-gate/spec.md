# 기능 명세 — 개인 AI 연결 온보딩 게이트와 해제 정책

**Feature Branch**: `docs/046-personal-ai-gate-spec`
**Created**: 2026-12-21
**Status**: 구현 완료(PR #252, #253, 2026-12-24 확인)
**Issue**: #246
**Input**: 헌법 v3.0.0(2026-12-21 주인 명시 승인, 이슈 #246, [PR #247](https://github.com/JetProc/dadeul/pull/247))의 개인 AI 연결 전용 서비스·사정 카드·기억장 역할 한정·방 없는 계정 단위 선연결·연결 해제 시 읽기 전용 예외·초대 링크 의도 보존·디렉터리 심사 예외 한정 원칙을 구현 가능한 명세로 구체화한다.
**선행**: [헌법 v3.0.0](../../.specify/memory/constitution.md), [PR #247](https://github.com/JetProc/dadeul/pull/247)

## Clarifications

- 2026-12-21 주인 명시 승인(이슈 #246): 일반 방 생성·참여와 방 안의 쓰기 작업은 유효한 개인 AI 연결을 전제로 한다. 사정 카드와 기억장은 연결된 개인 AI를 돕는 맥락 저장소로만 유지하며, 사정 카드만으로 미연결 온보딩 게이트를 통과하거나 개인 AI 연결 없이 자동 대리 답변을 수행하지 않는다.
- 2026-12-21 확정: 방이 없는 신규 가입자도 `035` 링크 복사 연결을 포함해 방 멤버십 없이 계정에 먼저 개인 AI를 연결할 수 있다. 초기 방 접근 권한은 0개이며 방별 접근은 주인의 명시적 허용으로만 부여한다.
- 2026-12-21 확정: 이미 참여 중인 방에서 연결이 끊기면 강제 퇴장하지 않고 읽기 전용으로 전환한다. 읽기·나가기·공개 범위 축소·기록 삭제·철회·로그아웃·계정 탈퇴·재연결은 항상 허용하고, 쓰기 작업은 웹과 서버 모두에서 차단한다. 재연결 후 자동 재전송은 없다.
- 2026-12-21 확정: 온보딩 안내 화면은 실제 라우트인 `/settings/agents/connect`(내 AI 연결, `AgentConnectionsPage` + `ConnectLink`)를 사용한다. `/settings/agents`는 기억장 홈, `/connect-agent`는 OAuth 동의 화면이며 존재하지 않는 `/my-ai`·`/profile` 경로를 참조하지 않는다.
- 2026-12-21 확정: 진행 중인 ChatGPT·Claude 디렉터리 심사(`044`)는 인증된 포털 합성 세션 AND 그 포털의 지정 심사 방일 때만 기존 동작을 유지한다. 임의의 다른 방, 일반 세션, 일반 사용자 우회 경로와 테스트 편의용 운영 우회 플래그는 금지한다.
- 2026-12-21 확정: 사람의 방 생성·참여·일반 쓰기·방별 AI 허용 토글은 계정 게이트(`connected === true`)만 요구하고 기존 방별 AI 바인딩을 요구하지 않는다. AI/에이전트의 방 접근·자동 답변은 활성 연결 AND 해당 방의 명시적 `AgentRoomBinding`을 함께 요구하며, `grant.roomId` 폴백은 허용하지 않는다.
- 2026-12-21 확정: 방 퇴장은 그 방의 대기 `ConnectionLink`와 그 방 AI 바인딩만 정리하고 계정 단위 `AgentGrant`를 유지한다. 명시적 연결 해제·철회는 `AgentGrant`와 토큰·방별 바인딩을 삭제하고, 자연 토큰 만료는 grant·바인딩 행을 보존한 채 읽기 전용으로 전환한다.
- 2026-12-25 세부 변경(출시 전 점검 P1): 아래 개인정보 표대로 연결 상태와 방별 허용 여부를 다른 구성원에게 드러내지 않는다. 방 상세에서 다른 구성원의 `ai_profile`은 그 사람이 저장한 AI 프로필이 있을 때만 내려 주고, 연결 만료나 방 허용 여부로 달라지지 않는다. 본인 줄에만 활성 연결 AND 이 방의 `AgentRoomBinding`이 있으면 꾸민 프로필이 없어도 `null`("AI 있음, 기본 모습")을 내려 준다. "이 방에 연결된 AI가 없어요"는 웹이 구성원 목록으로 추측하지 않고 서버가 @모두 대상 0명일 때 보낸 사람에게만 보내는 알림(`no_targets`)으로만 보인다. 보낸 사람에게 가는 @모두 진행 알림은 물어보는 AI가 남았는지만 담고 개수는 담지 않는다. AI를 직접 부르거나 다시 요청할 때의 진행 이벤트와 응답도 대상의 상태와 무관하게 같은 모양이고, 답할 AI가 없으면 일반 실패와 같게 끝난다([032](../032-mention-composer/spec.md) AS06). AI 도구 응답은 바뀌지 않는다.
- 남는 한계: 036이 요구하는 `no_targets` 안내와 진행 알림은 방 전체에 대한 값이지만, 2인 방에서는 보낸 사람이 자기 상태를 알고 있으므로 상대의 AI가 이 방에 있는지 짐작할 수 있다. AI의 답이나 방에 게시되는 안내(예: "OO의 AI가 아직 확인하지 않았어요")도 그 AI가 연결되고 허용됐다는 것을 드러낸다.

## 사용자 시나리오와 테스트

모든 수용 시나리오에는 자동 테스트를 둔다. 각 ID를 [tasks.md](./tasks.md)의 테스트 작업과 연결하고 증거가 없으면 완료로 표시하지 않는다.

### User Story 1 — 활성 개인 AI 연결의 단일 정본과 온보딩 게이트 (Priority: P1)

로그인한 사용자와 모든 서버 경로는 하나의 정본 정의로 개인 AI 연결 상태를 판단한다. 연결이 없고 참여 중인 방도 없는 사용자는 AI 연결 화면으로 안내된다.

**우선순위 근거** — 게이트·온보딩·쓰기 허용의 공통 기반이며 이 정의가 갈라지면 읽기 전용과 쓰기 차단이 서로 어긋난다.
**독립 검증** — 정본 판정 단위 테스트, `/api/auth/me`·`/api/agent-connections` 계약 e2e, 사용자 범위 소켓 이벤트와 웹 라우팅 테스트로 확인한다.

**수용 시나리오**

1. **US1.1** **Given** 사용자가 `mcp_oauth`, `pairing_code`, `connection_link` 중 하나의 `AgentGrant`를 갖고 철회·만료되지 않은 유효 access 토큰을 보유할 때, **When** `GET /api/auth/me`, `GET /api/agent-connections`, 정본 판정 함수를 조회하면, **Then** `aiGate.connected`는 `true`, `activeGrantCount`는 1이고 연결 목록 항목은 `active: true`, `status: "active"`다.
2. **US1.2** **Given** `OAuthClient` 행만 있거나, 미교환 인증 코드만 있거나, 미교환 `ConnectionLink`만 있거나, 임시 읽기 전용 승인(길 B 요약/패스 링크)만 있거나, 만료·철회된 grant·토큰만 있거나, `AgentConnectionEvent` 이력만 있을 때, **When** 정본 판정과 `GET /api/auth/me`, `GET /api/agent-connections`를 조회하면, **Then** `connected`는 `false`, `activeGrantCount`는 0이고 어떤 항목도 활성 연결로 표시되지 않는다.
3. **US1.3** **Given** access 토큰은 만료됐지만 철회·이상 차단되지 않고 정상 갱신 가능한 refresh 토큰(`revokedAt IS NULL`, `expiresAt > now`, `pairingState != 'superseded'`, `pairing_code`·`connection_link`는 `pairingRefreshExpiresAt IS NOT NULL && pairingRefreshExpiresAt > now` 필수)을 보유할 때, **When** 정본 판정을 조회하면, **Then** `connected`는 `true`이고 연결 목록은 `status: "active"`다.
4. **US1.4** **Given** 토큰이 철회·교체(`revokedAt` 설정)됐거나 `pairingState = 'superseded'`만 남았거나 링크가 `revoked`/`locked`이거나 이상 징후 차단으로 연결이 무효화됐거나 자연 만료(`expiresAt <= now`·`pairingRefreshExpiresAt` null/만료)됐을 때, **When** 정본 판정과 연결 목록을 조회하면, **Then** 활성 연결로 인정하지 않으며 연결 목록은 `active: false`와 `status: "revoked"` 또는 `status: "expired"`를 실제 상태대로 반환한다. 자연 만료는 grant·방별 바인딩 행을 삭제하지 않는다.
5. **US1.5** **Given** 레거시 방 한정 `AgentGrant`(`roomId != null`)가 마이그레이션으로 그 방 바인딩 1개로 이관되고 `grant.roomId`가 null로 정리된 뒤 유효 토큰이 있을 때, **When** 계정 게이트와 그 방 R·다른 방 R2에 대한 AI 도구·MCP 권한을 확인하면, **Then** 계정 게이트(사람 이용)는 충족하지만 AI/에이전트 방 접근은 `AgentRoomBinding` 테이블만으로 판단해 R 바인딩이 있는 R만 허용하고 R2 권한은 0건이며 `grant.roomId` 폴백으로 권한이 생기지 않는다.
6. **US1.6** **Given** 사용자의 grant가 생성·claim·철회·삭제·무효화될 때, **When** 서버가 상태 변화를 처리하면, **Then** 그 사용자 소켓에만 `ai.connection.changed` 이벤트가 `{ "aiGate": { "connected": boolean, "activeGrantCount": number }, "changedAt": ISO-8601 }` 형태로 발행되고 다른 사용자 소켓에는 0건이며, 웹은 이벤트·창 포커스·소켓 재연결 시 `GET /api/auth/me`와 `GET /api/agent-connections`를 다시 조회한다.
7. **US1.7** **Given** 로그인했지만 `connected === false`이고 참여 중인 방이 0개인 사용자가 보호된 화면에 들어갈 때, **When** 웹 라우터가 게이트를 평가하면, **Then** `/settings/agents/connect`로 안내하고 허용 목록 경로(`/hello`, `/hello/*`, `/privacy`, `/terms`, `/support`, `/sign-in`, `/account-migration`, `/sign-out`, `/api/auth/*`, `/settings/account`, `/settings/agents`, `/settings/agents/*`, `/connect-agent`, `/api/agent-connections/*`, `/oauth/*`, `/.well-known/*`, `/mcp`, `/agent/*`, `/connect.md`, `/llms.txt`, `/join`, `/join/*`, `/pair/*`, `/api/pair/*`, `/r`, `/r/*`, `/api/r/*`, `/api/socket.io`(읽기·상태 이벤트), `/invite/*`, `/api/invite/*`)는 리다이렉트 없이 접근한다. 온보딩은 `/my-ai`·`/profile` 같은 존재하지 않는 경로를 참조하지 않는다.
8. **US1.8** **Given** `connected === true`이고 방이 0개인 사용자 또는 `connected === false`이지만 이미 참여 중인 방이 있는 사용자일 때, **When** 게이트를 평가하면, **Then** 전자는 정상적으로 방 생성·참여 화면을 쓸 수 있고 후자는 온보딩 리다이렉트 대신 기존 방에서 읽기 전용 상태로 남는다.

### User Story 2 — 방 없는 계정 단위 `035` 링크 복사 선연결과 방별 허용 (Priority: P1)

방이 없는 신규 가입자도 링크 복사로 계정에 먼저 AI를 연결하고, 이후 방마다 주인의 명시적 허용으로만 읽기·쓰기 권한을 얻는다.

**우선순위 근거** — 기존 `035` 링크가 방 멤버십을 요구해 신규 가입자가 연결할 수 없는 순환을 끊고, 최소 권한을 지키는 핵심이다.
**독립 검증** — `ConnectionLink`·`AgentGrant`·방 바인딩 스키마와 서버 e2e, `ConnectLink` 웹 테스트로 확인한다.

**수용 시나리오**

1. **US2.1** **Given** 방 멤버십이 없는 로그인 사용자가 있을 때, **When** `POST /api/pair/links`에 `{ "room_id": null }`(또는 방 없음)로 계정 단위 링크를 발급하고 같은 4자리 숫자 확인과 단발성 `claim`을 거치면, **Then** `ConnectionLink.roomId`는 `null`, 발급된 `AgentGrant`는 `transport = connection_link`, `roomId = null`이고 방 바인딩은 0개이며 `GET /api/agent-connections`에서 활성 연결로 보인다.
2. **US2.2** **Given** 계정 단위 연결이 있고 방 바인딩이 0개일 때, **When** 주인이 `PUT /api/rooms/:roomId/ai-access`로 `{ "allowed": true }`를 명시적으로 허용하면, **Then** 그 방에만 `AgentRoomBinding`이 생기고 AI 도구·MCP는 그 방만 읽고 쓸 수 있으며 다른 방은 본인 소유·멤버십이 있어도 허용 전까지 접근 0건이다. `{ "allowed": false }`는 같은 트랜잭션에서 해당 방 바인딩을 삭제하고 일치하는 레거시 `AgentGrant.roomId`가 남아 있으면 null로 원자적으로 정리해 즉시 읽기·쓰기 접근을 끊는다.
3. **US2.3** **Given** 사용자가 방 R에 대한 바인딩을 가진 상태에서 `POST /api/rooms/R/leave`를 호출할 때, **When** 나가기가 성공하면, **Then** 그 방의 대기 `ConnectionLink`만 취소되고 R의 `AgentRoomBinding`만 삭제되며(같은 트랜잭션에서 일치하는 레거시 `grant.roomId`도 null 정리) 계정 단위 `AgentGrant`와 유효 토큰은 삭제되지 않고 다른 방 바인딩은 유지되며 `aiGate.connected`는 계속 `true`다. 레거시 단일 방 `AgentGrant.roomId === R`은 그 방 바인딩만 해제하고 `roomId` 참조를 정리하되 grant·토큰은 유지하며 다른 방 권한을 만들지 않는다.
4. **US2.4** **Given** 기존 레거시 방 한정 `AgentGrant`(`roomId = R`) 또는 방별 명시 동의 근거가 없는 `roomId = null` grant가 있을 때, **When** 마이그레이션·나가기·권한 조회를 수행하면, **Then** 전자는 R에 대한 `AgentRoomBinding` 1개만 이관되고 마이그레이션 같은 트랜잭션에서 `AgentGrant.roomId`를 null로 정리해 이후 AI 방 접근 근거는 바인딩 테이블뿐이며(`grant.roomId` 폴백 금지), 후자는 참여 중인 모든 방 바인딩을 일괄 백필하지 않고 0개로 시작한다. R을 나가면 R 바인딩만 해제되고 grant·토큰은 삭제되지 않는다.
5. **US2.5** **Given** 기존에 연결된 계정 단위 연결이 있고 주인이 방 R에 대한 방 한정 `ConnectionLink`를 발급·승인·claim할 때, **When** claim이 커밋되면, **Then** R 바인딩만 추가되고 다른 방 바인딩은 자동 생성되지 않으며, 연결 교체·삭제 시 이전 grant의 바인딩은 함께 정리되고 새 grant는 그 claim에서 명시 승인한 방(또는 계정 단위 링크면 0개)만 가진다.
6. **US2.6** **Given** 온보딩 화면에서 연결 수단을 고를 때, **When** 사용자가 링크 복사, OAuth MCP, `023` 페어링 코드를 선택하면, **Then** 세 수단 모두 계정 게이트를 동등하게 충족하고 방 접근은 각각 주인의 명시적 방 허용 전까지 0개다. `ConnectLink`·`/settings/agents/connect`·`/connect-agent`가 실제 경로로 동작한다.
7. **US2.7** **Given** 방 멤버십이 없는 사용자와 방 멤버십이 있는 사용자가 각각 계정 단위·방 한정 링크를 발급할 때, **When** `POST /api/pair/links`, `decision`, `claim`을 호출하면, **Then** 계정 단위 링크는 방 멤버십 없이 발급·승인·claim되고, 방 한정 링크는 기존처럼 대상 방 멤버십을 확인하며 실패 시 기존 연결을 유지한다.
8. **US2.8** **Given** 계정 단위 연결이 있고 방 R의 AI 바인딩이 꺼져 있는 방 멤버가 방 설정에서 방별 AI 허용 토글을 볼 때, **When** “이 방에서 내 AI 허용”을 켜거나 끄면, **Then** 웹은 `PUT /api/rooms/R/ai-access`로 `{ allowed: true|false }`를 보내고 R에만 바인딩을 만들거나 삭제하며 상태를 표시한다. 연결이 끊긴 상태에서는 해제(`allowed:false`)만 가능하고 켜기는 사유와 `/settings/agents/connect` 재연결 안내와 함께 비활성화되며, 다른 방·다른 구성원 바인딩은 바뀌지 않는다.
9. **US2.9** **Given** 레거시 `AgentGrant.roomId = R`이 마이그레이션에서 R `AgentRoomBinding` 1개로 이관되고 `grant.roomId`가 null로 정리된 뒤 사용자가 여전히 R 멤버이며 활성 토큰을 보유할 때, **When** 주인이 `PUT /api/rooms/R/ai-access` `{ allowed: false }`를 호출한 직후, 같은 연결의 토큰을 갱신한 뒤, 그리고 재연결·새 토큰 발급 뒤에 AI 도구·MCP로 R 접근을 시도하면, **Then** `allowed:false` 트랜잭션에서 R 바인딩 삭제와 일치하는 레거시 `grant.roomId` null 정리가 원자적으로 완료되고 바인딩 테이블만이 AI 방 접근의 단일 근거이므로 세 시점 모두 R AI 접근이 거부되며 `grant.roomId` 폴백·토큰 갱신·재연결로 권한이 회복되지 않는다. 계정 grant·토큰·멤버십은 남고 방 읽기는 읽기 전용으로 가능하다.

### User Story 3 — 초대 링크·초대 코드 미연결자의 의도 보존과 복귀 (Priority: P1)

초대 링크로 들어온 미연결 사용자는 로그인과 AI 연결 동안 초대 의도를 서버에 안전하게 보관하고, 연결 후 최소 미리보기와 명시적 참여 확인으로 돌아온다.

**우선순위 근거** — 연결 전에는 방 존재·정보를 노출하지 않으면서 초대받은 사람이 연결을 마치고 돌아오는 흐름이 끊기지 않아야 한다.
**독립 검증** — 초대 의도 서버 서비스 테스트, 서버 e2e, `/invite/:code` 웹 테스트로 확인한다.

**수용 시나리오**

1. **US3.1** **Given** 미인증 또는 로그인 후 미연결 사용자가 `/invite/:code`를 열고 유효한 코드·존재하지 않는 코드·임의 문자열을 각각 제출할 때, **When** 서버가 `POST /api/invite/intents`를 처리하면, **Then** 모든 경우에 같은 `202 { "status": "received" }` 응답 형태와 같은 속성의 HttpOnly `Set-Cookie`로 불투명 단기 의도(TTL 30분, 코드 해시만 저장)가 생성되고, 방 존재 여부 조회·검증은 수행하지 않으며 응답·쿠키·화면에 방 이름·메시지·멤버 수·방 존재 여부가 0건이고 방 멤버십도 생기지 않는다.
2. **US3.2** **Given** 초대 의도가 있는 미연결 사용자가 로그인하면, **When** 온보딩 안내를 보면, **Then** “방에 참여하려면 먼저 내 AI를 연결해야 해요”와 연결 CTA가 보이고, 연결 전에는 `POST /api/invite/intents/resolve`가 방 존재 여부를 조회하지 않고 일반 `invite_intent_unavailable` 오류로 실패하며, 연결을 완료하면 `ai.connection.changed` 후 `POST /api/invite/intents/resolve`로 최소 안전 미리보기(방 이름과 참여 안내만, 메시지·멤버 수 없음)와 “참여하기” 버튼이 보이고, 버튼을 눌러 `POST /api/rooms/join`이 성공하면 같은 트랜잭션에서 의도가 소비·삭제되고 방에 참여한다.
3. **US3.3** **Given** 이미 인증되고 활성 연결이 있는 사용자가 유효한 초대 의도를 열었을 때, **When** 화면을 보면, **Then** `POST /api/invite/intents/resolve`가 최소 미리보기를 반환하고 명시적 “참여하기”가 보이며 자동으로 참여하지 않으며, 이미 그 방의 멤버면 `POST /api/rooms/join`은 기존처럼 no-op 성공하고 의도를 한 번 소비한다.
4. **US3.4** **Given** 만료·소비·재사용된 의도, 존재하지 않는 코드, 다른 사용자·다른 브라우저에 묶인 의도, 인증 또는 활성 연결이 없는 요청일 때, **When** 의도 해석(`POST /api/invite/intents/resolve`)·참여를 시도하면, **Then** 모두 같은 고정 오류(`invite_intent_unavailable` 등)로 안전하게 실패하고 방 존재·이름·멤버 수·메시지가 0건이며 방 멤버십·의도 상태가 불필요하게 바뀌지 않는다. 의도 저장(`POST /api/invite/intents`)은 미인증·미연결에서도 US3.1의 동일한 저장 동작을 한다.
5. **US3.5** **Given** 초대 의도가 있는 사용자가 로그인과 연결 사이 또는 참여 직전에 연결이 끊겼을 때, **When** 화면을 다시 열거나 해석·참여를 시도하면, **Then** 다시 연결 안내로 돌아가며 방 존재 검증 없이 일반 오류로 실패하고 자동 참여·자동 재전송은 0건이며 의도는 TTL 30분 안에 다시 연결하면 이어서 사용할 수 있고 만료되면 US3.4처럼 실패한다.

### User Story 4 — 연결 해제 시 읽기 전용 예외와 웹·서버 쓰기 강제 (Priority: P1)

이미 참여 중인 방에서 연결이 끊긴 사용자는 강제 퇴장·데이터 삭제 없이 읽기 전용으로 남고, 모든 쓰기 작업은 서버와 웹에서 즉시 차단된다.

**우선순위 근거** — 연결 장애가 사용자 데이터 손실이나 우회 쓰기로 이어지지 않게 하는 핵심 안전 경계다.
**독립 검증** — 서버 쓰기 가드 e2e·소켓 테스트, 정본 판정 경합 테스트, 웹 읽기 전용 UI 테스트로 확인한다.

**수용 시나리오**

1. **US4.1** **Given** 방 R에 참여 중이고 그 방에서 쓰던 사용자의 개인 AI 연결이 자연 토큰 만료·명시적 연결 해제/철회·이상 차단으로 끊겼을 때, **When** 방 목록과 방 R을 열면, **Then** 강제 퇴장·멤버십 삭제·카드·기억·감사 기록 삭제는 0건이고 방 목록·과거 대화 열람은 가능하며 화면은 “AI 연결이 끊겨 지금은 읽기만 할 수 있어요.” 안내와 “다시 연결하기” 버튼(`/settings/agents/connect`)을 표시한다. 자연 만료는 grant·방 바인딩을 보존하고, 명시적 연결 해제/철회는 grant·토큰·방 바인딩을 삭제한다.
2. **US4.2** **Given** 연결이 끊긴 참여 중 사용자가 다음 안전 동작을 호출할 때, **When** 참여 중인 방 목록·과거 대화 조회, `POST /api/rooms/:roomId/leave`, 공개 범위 축소(`POST /api/rooms/:roomId/privacy`의 축소 방향, `POST /api/rooms/:roomId/policy`의 `fullRoomForbidden: false→true`), 보류 메시지 거절(`POST /api/rooms/:roomId/held/:id/reject`), 본인 기억·후보·감사 기록·카드 삭제, `POST /api/approvals/:id/reject`, `PUT /api/rooms/:roomId/ai-access`(`allowed: false`), 연결·위임 철회/삭제, 로그아웃, 계정 탈퇴, AI 재연결을 수행하면, **Then** 모두 성공하고 데이터가 보존·삭제 의도대로 처리된다.
3. **US4.3** **Given** 연결이 끊긴 참여 중 사용자가 차단 대상 HTTP 쓰기를 호출할 때, **When** `POST /api/rooms`, 비구성원 `POST /api/rooms/join`, `POST /api/rooms/:roomId/requests`, `POST /api/requests/:id/votes`, `DELETE /api/requests/:id/votes`, `POST /api/requests/:id/confirm`, `POST /api/requests/:id/cancel`, `POST /api/requests/:id/approval`, `POST /api/approvals/:id/approve`, `POST /api/vote-delegations/rooms/:roomId`, `POST /api/vote-delegations/rooms/:roomId/:id/decision`, `POST /api/vote-delegations/rooms/:roomId/:id/execute`, `PUT /api/rooms/:roomId/cards/mine`, `PUT /api/rooms/:roomId/ai-access`(`allowed: true`), `POST /api/rooms/:roomId/held/:id/approve`, `POST /api/rooms/:roomId/held/:id/revise`, 공개 확대 방향 `POST /api/rooms/:roomId/privacy`·`/policy`를 시도하면, **Then** 모두 HTTP `403 { "error": "ai_connection_required", "message": "...", "reconnect_url": "/settings/agents/connect" }`로 차단되고 메시지·요청·투표·카드·보류·바인딩 변경은 0건이다.
4. **US4.4** **Given** 연결이 끊긴 참여 중 사용자의 소켓이 연결돼 있을 때, **When** `message.send` 또는 `mention.retry`를 보내면, **Then** acknowledgement는 `{ "ok": false, "error": { "code": "ai_connection_required", "message": "...", "reconnect_url": "/settings/agents/connect" } }`이고 게시·재시도·프록시 호출은 0건이며, `ping`·`message.history`·`ready` 같은 읽기·상태 이벤트는 계속 동작한다.
5. **US4.5** **Given** 연결이 끊긴 방 화면을 렌더했을 때, **When** 사용자가 조작부를 확인하면, **Then** 새 메시지 전송·요청·투표·승인·위임·카드 저장·보류 승인/수정·공개 확대·방별 AI 허용 켜기 컨트롤은 비활성 또는 숨김이고 접근 가능한 이유와 재연결 버튼이 있으며, 읽기·나가기·축소·삭제·거절·방별 AI 허용 끄기·재연결은 조작 가능하고 44px 터치 대상·16px 입력·4.5:1 대비·키보드 접근을 지킨다.
6. **US4.6** **Given** 화면이 활성 상태로 캐시된 직후 연결이 철회됐을 때, **When** 사용자가 쓰기 요청이나 소켓 이벤트를 보내면, **Then** 서버의 공통 트랜잭션 가드가 실시간 `AgentGrant`와 유효 토큰을 다시 검증해 `403`/`ai_connection_required`로 거부하고 쓰기·게시·감사 부작용 0건이다. 클라이언트 캐시만 믿고 쓰기를 허용하지 않는다.
7. **US4.7** **Given** 연결이 끊겨 차단됐던 초안이나 실패한 전송이 클라이언트에 있을 때, **When** 사용자가 다시 연결을 완료하면, **Then** `ai.connection.changed`와 재조회로 읽기 전용 표시가 해제되지만 이전 초안·차단 메시지·재시도 요청은 자동 전송되지 않고 사용자가 새로 명시적으로 보내야 서버가 처리한다.
8. **US4.8** **Given** 사정 카드가 있는 구성원에게 활성 개인 AI 연결이 없거나 그 방의 명시적 `AgentRoomBinding`이 없을 때, **When** 그 구성원을 멘션하거나 규칙으로 답할 수 있는 질문이 와도 자동 사정 카드 대리 답변 처리(`direct-situation-reply.ts` 포함)를 실행하면, **Then** 규칙·모델 호출과 게시·감사 기록은 0건이다. 활성 연결과 그 방의 명시적 바인딩이 모두 있으면 기존 039·공개 범위·037 규칙 안에서만 처리한다.

### User Story 5 — 디렉터리 심사 `044` 보호 예외 한정 (Priority: P1)

진행 중인 디렉터리 심사 포털 합성 세션과 지정 심사 방만 기존 흐름을 유지하고, 일반 사용자 우회는 차단한다.

**우선순위 근거** — 심사 제출·영상·MCP 검증을 깨지 않으면서 예외가 일반 사용자에게 새지 않아야 한다.
**독립 검증** — 심사 로그인·심사 영상·OAuth/MCP 회귀 e2e와 일반 세션 우회 e2e로 확인한다.

**수용 시나리오**

1. **US5.1** **Given** `review-login`으로 발급된 인증된 `044` 포털 합성 세션(`Session.reviewPortal` 존재, 지정 심사 계정) AND 대상 방이 그 포털·그 계정에 지정된 심사 방(`reviewAccounts()`의 `roomId`)일 때, **When** 게이트·읽기 전용 쓰기 가드·기존 심사 경로를 통과하면, **Then** 온보딩 리다이렉트 없이 기존 심사 동작·OAuth/MCP 검증 흐름이 유지되고 지정 방 밖의 임의의 다른 방·실제 방·관리 기능에는 예외가 적용되지 않는다.
2. **US5.2** **Given** 같은 심사 계정의 일반 로그인 세션(발급 포털 없음), 다른 포털 세션, 일반 사용자 세션, 미인증 요청, 또는 인증된 심사 세션이라도 지정 심사 방이 아닌 다른 방에 접근할 때, **When** 심사 예외를 기대하고 게이트·쓰기를 시도하면, **Then** 예외가 적용되지 않아 일반 게이트·읽기 전용·쓰기 차단(또는 인증 거부)이 동일하게 적용되고, 쿼리·헤더·URL·환경 변수로 일반 사용자 예외를 만들 수 없다.
3. **US5.3** **Given** `044` 보호 예외를 포함한 서버 변경을 배포 전 검증할 때, **When** `review-login.e2e-spec.ts`, `review-video.e2e-spec.ts`, `oauth.e2e-spec.ts`, `mcp.e2e-spec.ts` 회귀 검증을 실행하면, **Then** 모두 통과해야 하며 실패하면 배포·활성화를 중단한다.
4. **US5.4** **Given** 심사 포털 합성 세션이 지정 심사 방 밖의 방이나 다른 포털 자료에 접근하려 할 때, **When** 방 조회·참여·도구 호출을 시도하면, **Then** 기존 심사 격리 규칙대로 거부되고 예외가 다른 방·일반 사용자·영상 접근 권한으로 확대되지 않는다.

### User Story 6 — 사정 카드·기억장 역할 한정과 기존 보호 유지 (Priority: P1)

사정 카드와 기억장은 연결된 개인 AI를 돕는 맥락 저장소로만 남고, 기존 개인정보·승인·039 보호는 훼손되지 않는다.

**우선순위 근거** — 연결 게이트 도입이 개인정보 보호 기본값과 기존 039·037 보호를 약화하지 않도록 고정한다.
**독립 검증** — 카드·기억·사정 답변 e2e와 privacy-guard·039 회귀 테스트로 확인한다.

**수용 시나리오**

1. **US6.1** **Given** 사용자가 사정 카드와 기억장만 채우고 활성 개인 AI 연결은 없을 때, **When** `aiGate`, 온보딩, 자동 답변, 방 쓰기를 확인하면, **Then** 카드·기억장만으로 게이트가 통과되지 않고 자동 사정 카드 대리 답변과 방 쓰기는 0건이다.
2. **US6.2** **Given** 활성 연결이 있는 구성원과 사정 카드·기억장·위임 카드·방 메시지가 있을 때, **When** 연결된 개인 AI 읽기·답변·요약·후보 추출과 다른 구성원 응답·로그를 모두 모으면, **Then** 기본 비공개·공개 단계·기억 공개 의도·039 파이프라인·037 명시적 승인 규칙이 그대로 적용되고 숨긴 값·범위 밖 내용·외부 행동 자동 실행은 0건이다.
3. **US6.3** **Given** 연결이 끊긴 사용자의 사정 카드·기억장·감사 기록·방 카드가 있을 때, **When** 연결 해제·읽기 전용 상태를 확인하면, **Then** 서버가 사용자 데이터를 임의 삭제하지 않으며 주인은 언제든 본인 기억·카드·감사 기록을 조회·삭제할 수 있고 삭제 결과는 기존 보관·감사 규칙을 따른다.

### 예외 상황

- 동시에 두 요청이 연결을 갱신하거나 철회하면 서버는 계정 잠금·트랜잭션 안에서 최신 상태를 재검증하고, 활성 판정이 불일치하면 쓰기 0건으로 닫힌다.
- access 토큰 만료 시각 경계(`expiresAt == now`)와 `pairingRefreshExpiresAt` 경계는 만료로 처리한다. `pairing_code`·`connection_link`의 refresh 토큰은 `pairingRefreshExpiresAt IS NOT NULL && pairingRefreshExpiresAt > now`일 때만 정상 갱신 가능으로 인정하며 null은 만료로 처리한다.
- 자연 토큰 만료는 `AgentGrant`·`OAuthToken`·`AgentRoomBinding` 행을 보존하고 게이트 평가만 `connected: false`로 전환한다. 명시적 연결 해제·OAuth revoke는 `AgentGrant`를 삭제(토큰·방별 바인딩 cascade)하고 대기 링크를 취소한다. 토큰 재사용 탐지·이상 징후 차단·계정 삭제·grant 교체 시에는 기존 정리 규칙에 따라 상태 변화가 사용자 소켓에 발행된다.
- 방 소유자가 나가면서 `successorId`를 남기는 기존 규칙과 방 삭제 시 `ConnectionLink`·방 바인딩 정리는 기존 삭제 규칙을 유지한다. 방 퇴장은 계정 단위 `AgentGrant`를 삭제하지 않고 그 방의 대기 링크·방 바인딩만 정리하며, 같은 트랜잭션에서 일치하는 레거시 `grant.roomId`도 null로 정리한다. 마이그레이션 뒤 AI 방 접근 권한은 `AgentRoomBinding` 테이블만으로 판단하고 `grant.roomId` 폴백을 허용하지 않는다.
- 연결 없이 들어온 쓰기 요청은 요청 본문 검증·DB 쓰기·모델 호출·감싸기 전에 거부하고, 거부 로그에는 허용된 사유 코드·사용자 ID만 남긴다.
- 서버 시간대·한국 표준시 경계는 기존 `CLOCK` 주입과 테스트 시계로 고정하며 운영 우회 플래그를 두지 않는다.

## 요구사항

### 활성 개인 AI 연결 단일 정본

- **FR-001** 개인 AI 연결의 활성 여부는 서버의 단일 정본 판정 함수/서비스(`PersonalAiGateService` 계열)로만 계산하고 `/api/auth/me`, `/api/agent-connections`, 온보딩·쓰기 가드, 소켓 이벤트, 웹 게이트가 같은 결과를 쓴다. 판정은 `AgentGrant`가 `mcp_oauth`, `pairing_code`, `connection_link` 중 하나이고 다음 중 하나를 만족하는지로 한다(US1.1–1.4).
  - (a) `OAuthToken.kind = 'access'`, `revokedAt IS NULL`, `expiresAt > now`, `pairingState`가 `superseded`가 아닌 유효 access 토큰 보유
  - (b) `OAuthToken.kind = 'refresh'`, `revokedAt IS NULL`, `expiresAt > now`, `pairingState`가 `superseded`가 아니고, `pairing_code`·`connection_link`는 `AgentGrant.pairingRefreshExpiresAt IS NOT NULL && pairingRefreshExpiresAt > now`(null은 비활성), 해당 연결이 이상 차단·링크 철회/잠금 상태가 아닌 정상 갱신 가능한 refresh 토큰 보유
- **FR-002** 활성 연결에서 명시적으로 제외: `OAuthClient`만 존재, 미교환 인증 코드(`OAuthCode.consumedAt IS NULL`·`PendingOAuthCode`), 미교환 `ConnectionLink`(`status = issued/full_pending/full_approved`), 임시 읽기 전용 승인(`read_only_approved`·길 B 요약/패스 링크·답장 참조), 만료·철회·잠금된 grant/토큰, `AgentConnectionEvent` 이력만 존재, `ConnectionLink` 파생 자격이 철회·잠금된 경우. 이들은 `connected = false`, `activeGrantCount = 0`이며 어떤 연결 목록 항목에서도 활성으로 표시하지 않는다.
- **FR-003** 레거시 방 한정 `AgentGrant`(`roomId != null`)는 마이그레이션에서 그 방 `AgentRoomBinding` 1개로 이관하고 같은 트랜잭션에서 `grant.roomId`를 null로 정리한다. 이후 AI/에이전트의 방 접근은 활성 grant + 활성 `AgentRoomBinding` + 현재 멤버십만으로 판단하며 `grant.roomId` 폴백을 허용하지 않는다. 같은 grant로 다른 방의 AI 읽기·쓰기·도구 권한을 절대 확대하지 않는다.
- **FR-004** `GET /api/auth/me`는 인증된 요청에 다음 JSON 스키마를 정확히 반환한다. `aiGate.connected`는 FR-001 판정 결과, `activeGrantCount`는 활성 `AgentGrant` 수(현재 스키마상 0 또는 1, 향후 다중 허용 시 증가)다. 기존 `csrf_token`·`csrf` 선택 필드는 유지한다.

  ```json
  {
    "id": "u_...",
    "displayName": "민지",
    "email": "minji@example.test",
    "csrf_token": "optional-token",
    "csrf": "optional-token",
    "aiGate": {
      "connected": true,
      "activeGrantCount": 1
    }
  }
  ```

  `displayName`·`email`은 null일 수 있고, `csrf_token`·`csrf`는 기존 조건에서만 포함한다. 비밀 토큰·해시·provider 세부정보는 넣지 않는다.

- **FR-005** `GET /api/agent-connections`는 만료·철회 토큰을 활성 연결과 혼동하지 않고 실제 상태를 반환한다. 응답 항목은 기존 필드(`id`, `provider`, `provider_name`, `profile` 선택, `scopes`, `transport`, `provider_verified`, `created_at`, `last_used_at`)에 `active: boolean`과 `status: "active" | "expired" | "revoked"`를 더한다. 활성 판정은 FR-001과 같고, 비활성 grant는 숨기지 않고 실제 상태를 `expired`(자연 만료)·`revoked`(명시적 해제/철회·이상 차단)로 구분한다. 토큰 원문·해시·다른 사용자 정보는 반환하지 않는다.
- **FR-006** `aiGate` 값은 파생 상태이며 별도 저장하지 않는다. 서버는 grant 생성·claim·철회·삭제·무효화(연결 해제, OAuth revoke, 링크 잠금/철회, 이상 징후 차단, 토큰 재사용 삭제, grant 교체 포함)와 자연 만료 감지 시 사용자 범위 Socket.io 이벤트 `ai.connection.changed`를 발행한다. payload는 `{ "aiGate": { "connected": boolean, "activeGrantCount": number }, "changedAt": ISO-8601 }`이고 grant ID·provider·토큰·방 정보는 넣지 않는다. 수신자는 해당 사용자 소켓뿐이다.
- **FR-007** 웹 클라이언트는 `ai.connection.changed` 수신, 창 포커스/가시성 복귀, 소켓 재연결 시 `GET /api/auth/me`와 `GET /api/agent-connections`를 다시 조회해 게이트·연결 화면 상태를 갱신한다. 재조회 실패는 쓰기를 허용하지 않고 닫힌 실패로 처리한다.

### 방 없는 계정 단위 `035` 링크 연결과 방별 허용

- **FR-008** `ConnectionLink.roomId`와 `AgentGrant.roomId`는 계정 단위 연결을 위해 nullable을 허용한다. `POST /api/pair/links`는 로그인·CSRF·Origin을 확인하고 본문 `{ "room_id": string | null }` 또는 `room_id` 생략을 받아, `null`/생략이면 방 멤버십을 요구하지 않고 계정 단위 링크를 발급한다. 기존 방 한정 링크는 대상 방 멤버십을 계속 확인한다. 응답의 `room_id`는 계정 단위면 `null`이고 기존 4자리 숫자·링크·문장·만료 계약을 유지한다.
- **FR-009** 계정 단위 링크도 기존 `ConnectionLink` 상태(`issued → full_pending → full_approved → full_claimed`), 4자리 숫자 일치 승인, 단발성 `claim`, 첫 교환 잠금, 이상 징후, 10분 만료, 해시 저장, 감사 규칙을 그대로 따른다. 계정 단위 링크의 `claim`은 방 멤버십 확인 없이 계정 단위 `AgentGrant`(`transport = connection_link`, `roomId = null`)를 발급하고 방 바인딩은 0개로 시작한다. `room_id`가 있는 링크의 `claim`은 기존처럼 방 멤버십을 확인하고 그 방 바인딩 1개만 추가한다. 마이그레이션에서 방별 명시 동의 근거가 없는 `roomId = null` 기존 grant는 참여 중인 모든 방 바인딩을 일괄 백필하지 않고 0개로 시작하며, 주인이 방마다 FR-012로 명시 허용해야 한다.
- **FR-010** 사람 동작과 AI/에이전트 동작의 방 접근 가드를 분리한다.
  - **사람 동작** — 방 생성, 방 참여, 일반 사람 메시지 전송, 요청·투표 작성, 방별 AI 허용/해제 토글, 공개 범위·카드·보류·승인·위임 등 사람이 수행하는 쓰기는 계정 게이트(`aiGate.connected === true`)와 기존 멤버십·권한만 요구하며 방별 `AgentRoomBinding`을 요구하지 않는다. 첫 방 생성·참여·최초 AI 허용이 기존 바인딩 때문에 막히지 않는다. 단, 방별 AI 허용 해제(`allowed: false`)는 FR-012대로 연결이 끊긴 상태에서도 허용한다.
  - **AI/에이전트 동작** — `/agent/*`, `/mcp`, AI 도구·방 이벤트, AI 답변·자동 사정 카드 대리 답변은 활성 grant AND 그 방의 명시적 활성 `AgentRoomBinding` AND 현재 `RoomMember`를 모두 요구한다. 바인딩이 없는 방에는 연결만으로 AI 접근 권한이 생기지 않으며 `grant.roomId` 폴백을 허용하지 않는다.
- **FR-011** 방별 AI 바인딩은 `AgentRoomBinding`(가칭, 구현 계획에서 모델명 확정)으로 저장되는 명시적 주인 허용으로만 부여하며, AI/에이전트 방 접근의 단일 권한 근거다. 바인딩은 `(grantId, roomId)`에 하나이며 대상 방과 대상을 명시한 이벤트로만 만들고, 방 나가기·명시적 연결 해제/철회·grant/방/계정 삭제 시 정리되며 자연 토큰 만료 시에는 보존한다. 연결·멤버십·방 생성만으로 바인딩이 자동 생성되지 않는다.
- **FR-012** 방별 AI 허용 API 계약: 인증된 방 멤버는 `GET /api/rooms/:roomId/ai-access`로 `200 { "room_id": "r_...", "allowed": boolean }`를 조회한다(연결이 끊긴 읽기 전용에서도 상태 조회는 허용). `PUT /api/rooms/:roomId/ai-access` 본문 `{ "allowed": boolean }` → `200 { "room_id": "r_...", "allowed": boolean }`로 자기 활성 grant의 그 방 바인딩을 허용·해제한다. 세션 요청은 CSRF·Origin을 검증하고 모르는 필드는 400으로 거부한다. `allowed: true`는 계정 게이트(활성 개인 AI 연결)와 방 멤버십만 요구하며 기존 바인딩을 요구하지 않고 그 방 바인딩을 만들거나 유지한다(연결 없으면 `403 ai_connection_required`). `allowed: false`는 연결이 끊긴 상태에서도 항상 허용하고, 같은 트랜잭션에서 그 방 `AgentRoomBinding`을 삭제하며 일치하는 레거시 `AgentGrant.roomId`가 있으면 null로 원자적으로 정리한다. 다른 구성원의 바인딩·다른 방·비구성원 방은 바꾸거나 조회할 수 없고 존재 여부를 노출하지 않는다.
- **FR-013** 방에서 나가면(`POST /api/rooms/:roomId/leave`) 그 방의 대기 `ConnectionLink`만 취소하고 그 방의 `AgentRoomBinding`만 삭제하며, 같은 트랜잭션에서 일치하는 레거시 `AgentGrant.roomId`가 있으면 null로 정리한다. 계정 단위 `AgentGrant`와 유효 토큰은 삭제하지 않으며 다른 방 바인딩과 계정 게이트는 유지한다. 레거시 단일 방 `AgentGrant.roomId`는 마이그레이션에서 그 방 바인딩으로 이관된 뒤 null로 정리되며 다른 방 바인딩을 새로 만들거나 다른 방 AI 권한으로 확대되지 않는다. `grant.roomId`는 AI 방 접근 판정의 폴백으로 쓰지 않는다.
- **FR-014** 연결 상태를 세 가지로 구분한다.
  - **방 퇴장** — FR-013대로 그 방의 대기 링크·방 바인딩만 정리하고 계정 단위 `AgentGrant`는 유지한다.
  - **명시적 연결 해제·철회** — `DELETE /api/agent-connections/:id` 또는 `POST /oauth/revoke`는 `AgentGrant`를 삭제(토큰·방별 `AgentRoomBinding` cascade)하고 해당 사용자의 대기 링크를 취소하며, 기존 참여 방은 읽기 전용으로 전환한다.
  - **자연 토큰 만료** — access/refresh 토큰·`pairingRefreshExpiresAt` 만료나 일시적 갱신 불가로 활성 판정이 꺼지면 `AgentGrant`·`OAuthToken`·`AgentRoomBinding` 행은 보존하고 게이트 평가만 `connected: false`로 전환한다. 읽기 전용·자동 재전송 금지 상태가 되며, refresh/재연결로 명시 동의 상태와 기존 방 바인딩을 복구할 수 있다.
  - **OAuth·페어링 동등성** — OAuth MCP(013·022)와 `023` 페어링 코드는 온보딩 게이트에서 링크 복사 연결과 동등한 연결 수단으로 제공한다. 세 수단 모두 `/settings/agents/connect`에서 진입 가능하고 계정 게이트를 동등하게 충족하며 방 접근은 FR-011의 명시적 허용으로만 생긴다. `/connect-agent` OAuth 동의 화면과 기존 OAuth·페어링 API 계약은 유지한다.

### 온보딩 게이트와 허용 경로

- **FR-015** 로그인 사용자가 `aiGate.connected === false`이고 참여 중인 방이 0개이면 보호된 앱 화면 대신 `/settings/agents/connect`로 온보딩 안내와 함께 이동한다. 안내 문구는 “내 AI를 연결하면 방을 만들고 대화할 수 있어요.”이고 링크 복사·OAuth MCP·페어링 코드 선택을 제공한다. `/my-ai`·`/profile` 등 실제 라우터에 없는 경로를 쓰지 않는다.
- **FR-016** 기존 인증을 유지한 채 다음 경로는 게이트 리다이렉트 없이 항상 허용한다: `/hello`, `/hello/*`, `/privacy`, `/terms`, `/support`, `/sign-in`, `/account-migration`, `/sign-out`, `/api/auth/*`, `/settings/account`, `/settings/agents`, `/settings/agents/*`, `/connect-agent`, `/api/agent-connections/*`, `/oauth/*`, `/.well-known/*`, `/mcp`, `/agent/*`, `/connect.md`, `/llms.txt`, `/join`, `/join/*`, `/pair/*`, `/api/pair/*`, `/r`, `/r/*`, `/api/r/*`, `/api/socket.io`(읽기·상태 이벤트만), `/invite/*`, `/api/invite/*`(의도 저장·안내·복귀). 이 목록의 라우트는 실제 `apps/web/src/router.tsx`·서버 컨트롤러 경로와 대조해 구현·테스트한다.
- **FR-017** `GET /api/rooms`, `GET /api/rooms/:roomId`, `GET /api/rooms/:roomId/messages`, `GET /api/memory/*`, `GET /api/audit/*`, `GET /api/rooms/:roomId/held`, `GET /api/rooms/:roomId/cards`, `GET /api/rooms/:roomId/privacy` 등 인증된 읽기와 `/api/rooms/:roomId/leave` 등 FR-028의 안전 동작은 연결이 없어도 허용한다. `/api/socket.io`는 읽기·상태 이벤트 연결을 위해 허용하되 `message.send`·`mention.retry`는 FR-030으로 차단한다.
- **FR-018** 연결이 없지만 참여 중인 방이 1개 이상이면 온보딩으로 보내지 않고 기존 방에서 읽기 전용 모드를 표시한다. 연결이 있고 방이 0개인 사용자는 정상적으로 방 생성·참여 화면을 이용할 수 있다. 사람의 방 참여·생성은 계정 게이트만 요구하고 FR-011의 방별 AI 바인딩을 자동 생성하지 않으며, 방 생성 직후 방 안에서 명시적 AI 허용(FR-012) 또는 기존 방 한정 링크 승인으로 AI 권한을 부여한다.
- **FR-019** 게이트는 웹 라우팅(인증 유지)과 서버 쓰기 가드가 같은 정본 판정과 오류 계약을 사용한다. 서버는 클라이언트 라우팅 상태나 캐시를 신뢰하지 않고 각 쓰기·이벤트 요청에서 FR-001을 다시 검증한다.

### 초대 링크·초대 코드 미연결자 의도 보존

- **FR-020** `/invite/:code` 진입과 서버 초대 의도 API `POST /api/invite/intents`(저장), `POST /api/invite/intents/resolve`(인증·활성 연결 후 해석)를 제공한다. 의도는 서버에 불투명 토큰 해시·초대 코드 해시·선택적 `userId`(로그인 후 연결)·생성/만료 시각·소비 시각만 저장하고 TTL은 30분으로 한다. 초대 코드 원문·방 참조·방 이름·메시지·멤버 수는 의도 생성 응답·로그·오류에 넣지 않는다.
- **FR-021** `POST /api/invite/intents`는 유효·무효·존재하지 않는 코드 모두에 대해 방 존재 여부를 조회·검증하지 않고, 동일한 응답 상태·형태(`202 { "status": "received" }`)와 동일 속성의 HttpOnly 브라우저 바인딩 토큰 `Set-Cookie`를 반환하며 불투명 단기 의도(코드 해시만 저장)를 생성한다. 초대 코드는 길이·문자 형식만 검증하며 유효성·방 존재 여부에 따른 상태·본문·쿠키 차이를 만들지 않고, 반복 요청만 제한하고 초대 코드·토큰을 로그에 남기지 않는다.
- **FR-022** 미연결 사용자가 초대 의도를 가진 상태에서 로그인하면 “방에 참여하려면 먼저 내 AI를 연결해야 해요”와 `/settings/agents/connect` 연결 CTA를 보여 주고, 로그인·연결 동안 의도를 서버에 유지한다. 인증 전 또는 활성 개인 AI 연결 완료 전에는 `POST /api/invite/intents/resolve`도 일반 `404 { "error": "invite_intent_unavailable" }`로 실패하며 방 존재 여부를 조회하지 않는다. 다른 사용자·다른 브라우저는 그 의도를 해석·소비할 수 없다.
- **FR-023** 인증 AND 활성 개인 AI 연결을 완료한 뒤에만 `POST /api/invite/intents/resolve`가 쿠키 의도·사용자·TTL·코드 해시를 확인하고 그제서야 초대 코드로 방 존재를 검증해 최소 안전 미리보기(방 이름과 “참여하기” 안내만, 메시지·멤버 수·초대 코드 비노출)를 반환한다. 자동 참여는 금지하고 사용자가 “참여하기”를 명시적으로 눌러 `POST /api/rooms/join`을 호출하며, 참여 성공 시 같은 트랜잭션에서 해당 사용자의 유효 초대 의도를 소비·삭제하고 방 멤버십을 만든다. 이미 멤버인 경우 기존 no-op 성공 뒤 의도를 소비한다.
- **FR-024** 만료·소비·재사용·위변조·연결 불일치·잘못된 사용자 의도·인증/활성 연결 없음·해석 시점의 존재하지 않는 초대 코드는 방 존재·이름·멤버 수·메시지를 노출하지 않는 고정 오류(`invite_intent_unavailable` 등)로 실패하고 방 멤버십·의도 상태를 불필요하게 바꾸지 않는다. 의도는 만료·소비 후 저장소에서 삭제하거나 기존 보관 정책에 따라 정리한다.
- **FR-025** 초대 의도가 있는 사용자가 연결을 잃으면 자동 참여·자동 재전송 없이 연결 안내로 돌아가며, 해석·참여 시도는 방 존재를 조회하지 않고 일반 오류로 실패한다. 의도 TTL 30분 안에 다시 연결하면 이어서 사용할 수 있고 만료되면 FR-024처럼 실패한다. 연결 없이 `POST /api/rooms/join`을 호출하면 FR-027의 `403 ai_connection_required`로 차단된다.

### 연결 해제 시 읽기 전용과 웹·서버 쓰기 강제

- **FR-026** 이미 참여 중인 방에서 개인 AI 연결이 끊기면(`aiGate.connected === false`) 강제 퇴장·멤버십 삭제·사용자 데이터(카드·기억·감사 기록·방 메시지) 삭제를 하지 않는다. 사용자는 그 방에서 읽기 전용 상태로 남고 웹은 “AI 연결이 끊겨 지금은 읽기만 할 수 있어요.” 안내와 `/settings/agents/connect`로 가는 “다시 연결하기” 버튼을 표시한다.
- **FR-027** 사람 쓰기·멤버십·AI 접근 가드를 분리한다.
  - **사람 쓰기 공통 가드** — 방 생성·참여·일반 사람 메시지 전송·요청/투표·방별 AI 허용 토글·프라이버시/카드/보류/승인/위임/방 변경 등 요청 처리·쓰기 트랜잭션 안에서 FR-001의 계정 게이트(`connected === true` 활성 `AgentGrant` + 유효 토큰)와 해당하는 경우 기존 멤버십·역할 권한만 다시 검증하고 **방별 `AgentRoomBinding`을 요구하지 않는다**. 미충족 시 HTTP `403` JSON `{ "error": "ai_connection_required", "message": "AI 연결이 끊겨 지금은 읽기만 할 수 있어요. 다시 연결한 뒤 이용해 주세요.", "reconnect_url": "/settings/agents/connect" }`를 반환한다. 같은 규칙을 Socket.io ack에 적용해 `{ "ok": false, "error": { "code": "ai_connection_required", "message": "...", "reconnect_url": "/settings/agents/connect" } }`로 답한다. 차단 시 메시지·요청·투표·카드·보류·바인딩·외부 호출은 0건이며 오류·로그에는 사유 코드와 ID만 남긴다.
  - **AI/에이전트 접근 가드** — `/agent/*`, `/mcp`, AI 도구·방 이벤트·자동 사정 카드 대리 답변 등 AI/에이전트 동작은 쓰기·읽기 직전에 활성 grant AND 해당 방의 명시적 활성 `AgentRoomBinding` AND 현재 멤버십을 트랜잭션 안에서 함께 검증하며 `grant.roomId` 폴백을 허용하지 않는다. 하나라도 없으면 AI 응답·도구 실행·게시·감사 기록 0건 또는 기존 토큰 오류로 닫힌 실패한다. 사람 동작의 계정 게이트와 이 가드를 혼용하지 않는다.
- **FR-028** 연결이 끊긴 상태에서도 항상 허용하는 동작: 참여 중인 방 목록·과거 대화 열람(HTTP·`message.history`), `POST /api/rooms/:roomId/leave`, 공개 범위 축소 방향의 `POST /api/rooms/:roomId/privacy`(`levels` 축소·`scope` 축소만, 확대 금지), `POST /api/rooms/:roomId/policy`의 `fullRoomForbidden: false→true`, `POST /api/rooms/:roomId/held/:id/reject`, 본인 기억·후보의 거절/삭제(`POST /api/memory/candidates/utterance/:id/decision`의 `just_once`·`wrong`, `DELETE /api/memory/items/:id`), 감사 기록 삭제(`DELETE /api/audit/...`), `DELETE /api/rooms/:roomId/cards/mine`, `POST /api/approvals/:id/reject`, `PUT /api/rooms/:roomId/ai-access`(`allowed: false`), 연결·위임 철회/삭제(`DELETE /api/agent-connections/:id`, `POST /oauth/revoke`, `POST /api/pair/links/:id/cancel`(060, 기존 `DELETE /api/pair/links/current`는 410), `DELETE /api/pair/links/:id/read-only`, `POST /api/vote-delegations/revoke`), 로그아웃(`/sign-out`, `POST /api/auth/sign-out`), 계정 탈퇴(`DELETE /api/auth/me`), AI 재연결 경로. 명시적 연결 해제·OAuth revoke는 `AgentGrant`·토큰·방별 바인딩을 cascade 삭제하고 대기 링크를 취소한다.
- **FR-029** 연결이 끊긴 상태에서 웹 UI와 서버 사람 쓰기 가드가 차단하는 HTTP 쓰기: `POST /api/rooms`, 비구성원 `POST /api/rooms/join`, `POST /api/rooms/:roomId/requests`, `POST /api/requests/:id/votes`, `DELETE /api/requests/:id/votes`, `POST /api/requests/:id/confirm`, `POST /api/requests/:id/cancel`, `POST /api/requests/:id/approval`, `POST /api/approvals/:id/approve`, `POST /api/vote-delegations/rooms/:roomId`, `POST /api/vote-delegations/rooms/:roomId/:id/decision`, `POST /api/vote-delegations/rooms/:roomId/:id/execute`, `PUT /api/rooms/:roomId/cards/mine`, `PUT /api/rooms/:roomId/ai-access`(`allowed: true`), `POST /api/rooms/:roomId/held/:id/approve`, `POST /api/rooms/:roomId/held/:id/revise`, 공개 확대 방향의 `POST /api/rooms/:roomId/privacy`·`POST /api/rooms/:roomId/policy`(`fullRoomForbidden: true→false`). 사람 쓰기 가드는 계정 게이트만 요구하고 방별 AI 바인딩을 요구하지 않으며, 실제 컨트롤러 대조 후 누락된 방 내 쓰기 엔드포인트가 있으면 같은 목록·가드에 포함한다.
- **FR-030** 연결이 끊긴 참여 중 사용자의 소켓에서 `message.send`·`mention.retry`를 차단하고, `ping`·`ready`·`message.history` 같은 읽기·상태 이벤트와 방 목록 동기화는 허용한다. 소켓 연결 자체를 끊지 않아 재연결 전에도 읽기·재연결 안내가 가능하다.
- **FR-031** 웹 UI는 읽기 전용 상태에서 새 메시지 전송·요청 생성·투표·확정/취소·승인·승인 요청·위임·카드 저장·보류 승인/수정·공개 확대·방별 AI 허용 켜기를 비활성 또는 숨김 처리하고, 사유와 재연결 버튼을 접근 가능하게 제공한다. 웹 UI는 방별 AI 허용 상태를 표시·조작하는 컨트롤을 방 설정(또는 구성원·방 정보 패널)에 두고 `GET/PUT /api/rooms/:roomId/ai-access`를 호출한다. 방별 허용이 꺼져 있으면 “이 방에서 내 AI 허용”을 켤 수 있고 켜져 있으면 끌 수 있으며, 계정 연결이 끊긴 상태에서는 끄기만 허용하고 켜기는 사유·`/settings/agents/connect` 재연결 안내와 함께 비활성화한다. 44px 이상·키보드·이름·색 외 상태 표시·reduced-motion 기준을 지키고 다른 방·다른 구성원 바인딩을 바꾸지 않는다. 읽기·나가기·축소·삭제·거절·방별 AI 허용 끄기·로그아웃·탈퇴·재연결은 계속 조작 가능해야 한다.
- **FR-032** 재연결 후 이전 초안·차단된 메시지·실패한 재시도(`mention.retry` 포함)를 자동 재전송하지 않는다. 클라이언트는 재연결 시 대기 중인 자동 전송·재시도 큐를 비우고 서버도 새 요청 없이 과거 요청을 재실행하지 않는다. 사용자가 명시적으로 새 전송을 눌러야 한다.
- **FR-033** 사람 쓰기 경로(특히 단발성·외부 영향·메시지 게시·방 변경)는 쓰기 트랜잭션·잠금 안에서 FR-001 계정 게이트와 멤버십·권한을 다시 확인하고 실패 시 쓰기·감사·소켓 발행 0건으로 닫힌 실패한다. AI/에이전트 경로는 같은 트랜잭션 안에서 FR-001 계정 게이트 + 해당 방의 활성 `AgentRoomBinding` + 멤버십을 함께 다시 확인하며 `grant.roomId` 폴백을 허용하지 않는다.
- **FR-034** 자동 사정 카드 대리 답변(`apps/server/src/situation-card/direct-situation-reply.ts` 포함 모든 사정 카드 기반 자동 답변 경로)은 답변 대상 구성원의 활성 개인 AI 연결 AND 해당 방의 명시적 활성 `AgentRoomBinding`이 모두 없으면 규칙·모델·외부 검사·게시·감사 기록을 모두 0건으로 중지한다. 둘 다 있으면 기존 공개 범위·사정 카드·기억장·039·037 규칙 안에서만 답하며 `grant.roomId` 폴백을 허용하지 않는다.

### 사정 카드·기억장 역할 한정과 기존 보호

- **FR-035** 사정 카드와 기억장은 연결된 개인 AI를 돕는 맥락 저장소로만 유지한다. 사정 카드 보유·기억장 항목 존재·위임 카드 보유만으로 `aiGate.connected`가 `true`가 되거나 온보딩 게이트를 통과하지 않는다.
- **FR-036** 기존 개인정보 보호 원칙을 훼손하지 않는다. 모든 카드·기억·방 데이터 전달 경로는 `resolveScope`, `filterForScope`, `coarsenCard`, `checkOutput`, `filterMemoryForAi`, 039 보호 파이프라인을 그대로 거치고, 새 공개 필드 기본값은 `none`, 숨긴 값은 어떤 AI·클라이언트·로그에도 전달하지 않으며, 037·012의 명시적 승인·외부 행동 승인 규칙을 변경하지 않는다.
- **FR-037** 연결 해제·읽기 전용 전환은 사정 카드·기억장·방 카드·감사 기록·메시지 데이터를 임의 삭제하지 않는다. 주인은 본인 데이터의 조회·삭제 권한을 유지하며 기존 보관 기간·계정 삭제 규칙을 따른다.

### 디렉터리 심사 `044` 보호 예외

- **FR-038** 디렉터리 심사 예외는 **(a) 인증된 `044` 포털 합성 세션**(`review-login`으로 발급된 `Session.reviewPortal` 존재 AND `reviewAccounts()`의 해당 포털·심사 계정 ID 일치) AND **(b) 대상 방이 바로 그 포털·그 계정에 지정된 심사 방(`reviewAccounts()[portal].roomId`)**일 때만 적용한다. 이 두 조건이 모두 참일 때만 온보딩 리다이렉트와 읽기 전용 쓰기 가드를 적용하지 않고 기존 심사 동작(지정 방 조회·기존 MCP/OAuth 검증·심사 영상)을 유지한다. 임의의 다른 방에는 예외가 적용되지 않으며 `review-login`·`review-video`·기존 심사 격리(실제 방·방 생성·초대·가입 제한) 규칙은 그대로 유지한다.
- **FR-039** 심사 예외는 `Session.reviewPortal`이 있는 인증 세션·심사 계정 ID·그 포털 지정 심사 방 ID의 교집합으로만 결정한다. 미인증 요청, 일반 로그인 세션(발급 포털 없음), 다른 포털 세션, 일반 사용자, 인증된 심사 세션이라도 지정 심사 방이 아닌 임의의 다른 방·다른 자료에는 예외를 적용하지 않으며 쿼리 매개변수·헤더·URL·환경 변수·테스트용 운영 우회 플래그로 예외를 만들 수 없다.
- **FR-040** PR 3A(서버) 배포 전 게이트로 `apps/server/test/review-login.e2e-spec.ts`, `apps/server/test/review-video.e2e-spec.ts`, `apps/server/test/oauth.e2e-spec.ts`, `apps/server/test/mcp.e2e-spec.ts`를 반드시 통과시키고, 실패 시 배포·활성화를 중단한다.

### 구현·운영 제약

- **FR-041** 테스트 편의를 위한 운영 우회 플래그(예: `AI_GATE_DISABLED`, `NODE_ENV === 'test'` 우회, 헤더/쿠키 강제 활성)를 두지 않는다. 테스트는 기존 `CLOCK` 주입, 가짜 공급자, 테스트 fixture와 격리 DB로 제어한다.
- **FR-042** 로그·오류·감사에 초대 코드·토큰·해시·방 이름·메시지 내용·사용자 이메일을 남기지 않는다. 허용 필드는 이벤트 이름, 사유 코드, 사용자/방/요청 ID, 시각뿐이며 기존 `privacy-logging` 허용 목록을 따른다.

### 주요 개체

- **활성 개인 AI 연결(`aiGate`)** — `AgentGrant`와 `OAuthToken`에서 파생한 읽기 전용 상태. `connected`와 `activeGrantCount`만 가지며 별도 저장하지 않는다.
- **방별 AI 권한 바인딩(`AgentRoomBinding`)** — grant와 방 사이의 명시적 주인 허용. `(grantId, roomId)` 단위로 존재하고 방 나가기·명시적 연결 해제/철회·grant 교체·방/계정 삭제 시 정리되며 자연 토큰 만료 시에는 보존된다.
- **초대 의도(`InviteIntent`)** — 초대 링크·코드 진입 미연결자의 단기 의도. 불투명 토큰 해시·초대 코드 해시·선택적 사용자 ID·TTL 30분·소비 시각만 서버에 저장하며 생성 시 방 존재를 조회하지 않는다.
- **연결 상태 이벤트(`ai.connection.changed`)** — 사용자 소켓에만 보내는 파생 상태 알림. 토큰·grant·방 정보를 담지 않는다.

## 개인정보 영향 (Privacy Impact)

| 데이터                                 | 출처                                               | 공개 단계·열람 범위                                                                                                                                | 열람 주체                                 | 숨길 대상                                                           | 저장 여부와 보관 기간                                                                                                     |
| -------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 활성 연결 상태 `aiGate`                | `AgentGrant`·`OAuthToken` 메타데이터에서 서버 계산 | 주인 본인 전용, `/api/auth/me`·`ai.connection.changed`                                                                                             | 주인, 주인 소켓, 서버                     | 다른 구성원, 방, 로그의 토큰·provider 세부정보                      | 저장하지 않음(파생). 토큰 원문·해시는 기존 규칙대로 비밀                                                                  |
| 연결 토큰·grant                        | OAuth/페어링/링크 claim                            | 인증 API 응답(claim 시 1회)과 서버 내부                                                                                                            | 주인(발급 시), 서버, 연결된 AI(자기 토큰) | 로그, 다른 사용자, 화면, 감사                                       | 기존 해시 저장·만료·철회 규칙 유지. 자연 만료 시 grant·바인딩 보존, 명시적 해제·철회 시 grant·토큰·방 바인딩 cascade 삭제 |
| 방별 AI 바인딩 `AgentRoomBinding`      | 주인의 명시적 허용·방 한정 링크 승인               | 주인·서버 내부, 방별 허용 여부만 주인 API                                                                                                          | 주인, 서버                                | 다른 구성원, 방 메시지, 로그의 방 이름                              | 허용한 방 참조·시각만. 해제·방 나가기·명시적 연결 해제/철회·grant 교체·방/계정 삭제 시 삭제, 자연 만료 시 보존            |
| 초대 의도 `InviteIntent`               | `/invite/:code` 진입·로그인                        | 서버 비공개. 인증+활성 연결 전에는 코드 유효성·방 존재·이름·멤버 수·메시지 비노출, 완료 후 인증+활성 연결에서만 방 존재 검증·방 이름 최소 미리보기 | 서버, 의도 소유 사용자(인증+활성 연결 후) | 비연결 사용자, 미인증 요청, 다른 사용자·브라우저, 로그, 다른 구성원 | 불투명 토큰 해시·초대 코드 해시·TTL 30분 만료·소비 시각만. 생성 시 방 참조 없음. 소비/만료 후 삭제                        |
| 소켓 상태 알림 `ai.connection.changed` | 서버 파생 상태                                     | 주인 소켓에만 전송                                                                                                                                 | 주인 본인                                 | 다른 사용자, 방, 로그의 토큰·grant 정보                             | 저장하지 않음(메모리 이벤트)                                                                                              |
| 사정 카드·기억장·방 카드·감사 기록     | 기존 014·018·040·041                               | 기존 공개 단계·공개 의도·열람 범위 유지. 연결된 개인 AI에 공개분만                                                                                 | 주인, 허용된 AI, 기존 규칙의 구성원       | 숨긴 값, 다른 방, 비공개 부분, 로그·모델 프롬프트                   | 기존 보관·만료·삭제 규칙 유지. 046은 새 내용 저장 없음                                                                    |
| 게이트 거부·초대 감사 로그             | 서버 요청 처리                                     | 운영 로그 허용 목록                                                                                                                                | 서버 운영자·감사                          | 요청 본문, 초대 코드, 토큰, 방 이름, 이메일, 메시지                 | 이벤트·사유 코드·ID·시각만 기존 로그 보관 기간                                                                            |

- **privacy-guard 함수** — 새 전달 경로를 만들지 않고 기존 `resolveScope`, `filterForScope`, `coarsenCard`, `checkOutput`, `filterMemoryForAi`를 유지한다. 게이트 판정은 `isActivePersonalAiConnection` 결정론 함수로 별도 구현하며 개인정보 필터를 대체하지 않는다.
- **새 저장 필드** — `ConnectionLink.roomId` nullable(기존 링크 보관·만료 규칙 유지), `AgentRoomBinding`(FR-010–FR-014, AI 방 접근의 단일 권한 근거, 방 나가기·명시적 연결 해제/철회·grant/방/계정 삭제 시 삭제, 자연 만료 시 보존), `InviteIntent`(FR-020–FR-025, 토큰·초대 코드 해시만, TTL 30분·소비/만료 후 삭제, 생성 시 방 참조 없음). `AgentGrant.roomId`는 레거시 호환 필드로 유지하되 마이그레이션에서 방별 명시 동의가 증명된 바로 그 방 1개를 바인딩으로 이관한 뒤 null로 정리하고, 방별 해제·나가기 시에도 일치 값을 같은 트랜잭션에서 null로 정리하며 AI 권한 폴백에 쓰지 않는다.
- **로그** — 허용 필드: 이벤트 이름, `reason`/`error` 코드, 사용자·방·요청·grant ID, 시각. 금지: 초대 코드, 링크 토큰, access/refresh 토큰, 해시, 방 이름, 메시지 본문, 카드·기억 값, 이메일 주소.
- **외부 행동** — 046은 외부 행동을 추가하지 않는다. 캘린더 등록·예약·결제 등은 기존 037·012의 주인 단일 행동 명시적 승인 없이는 실행되지 않는다.

## 성공 기준

- **SC-001** 정본 판정 matrix(US1.1–1.5)에서 `GET /api/auth/me`의 `aiGate`, `GET /api/agent-connections`의 `active`/`status`, 서버 쓰기 가드, 웹 온보딩 판정이 100% 일치하고 불일치 0건이다.
- **SC-002** US4.3·US4.4의 모든 차단 HTTP 쓰기·소켓 쓰기에서 `ai_connection_required` 오류가 100% 반환되고 메시지·요청·투표·카드·보류·바인딩·외부 호출 부작용은 0건이다.
- **SC-003** US1.7의 온보딩·허용 경로 테스트에서 허용 목록 경로의 리다이렉트 0건, 보호 경로의 0방 미연결 사용자 리다이렉트 100%, 존재하지 않는 `/my-ai`·`/profile` 참조 0건이다.
- **SC-004** US2.1–US2.5·US2.8·US2.9의 계정 단위 연결·방 바인딩·허용 API/UI·나가기·레거시·명시적 해제/자연 만료 테스트에서 초기 바인딩 0개, `roomId=null` grant의 무근거 일괄 백필 0건, 마이그레이션 후 레거시 `grant.roomId` null 정리, 방 나가기 후 grant·토큰 유지 100%, 명시적 해제 시 grant·바인딩 cascade 삭제, 자연 만료 시 grant·바인딩 보존, `allowed:false` 직후·토큰 갱신 후·재연결 후 레거시 방 AI 접근 거부 100%, 다른 방 권한 확대 0건이다.
- **SC-005** US3.1–US3.5의 초대 의도 테스트에서 유효·무효·없는 코드의 생성 응답·Set-Cookie 형태·상태 차이 0건, 인증+활성 연결 전 방 존재 검증/방 정보 노출 0건, TTL 30분 준수 100%, 명시적 참여 확인 전 참여 0건, 의도 중복 소비 0건이다.
- **SC-006** US5.1–US5.4와 PR 3A 회귀에서 `review-login`, `review-video`, `oauth`, `mcp` e2e가 100% 통과하고 일반 세션 우회 성공 0건이다.
- **SC-007** US6.1–US6.3에서 카드·기억장만으로 게이트 통과 0건, 숨긴 값·범위 밖 데이터의 AI/응답/로그 누출 0건, 039·037 회귀 실패 0건이다.
- **SC-008** PR 3A·3B 각각 `pnpm lint`, `pnpm typecheck`, `pnpm test`와 해당 DB e2e, PR 3A에서는 `pnpm --filter @dadeul/server db:check`가 통과한다.

## 가정

- 헌법 v3.0.0과 PR #247이 `main`에 병합돼 있으며, 046은 이 원칙을 구현하는 후속 명세 PR부터 시작한다. 제품 코드·Prisma 스키마·마이그레이션은 이 명세 PR에 포함하지 않는다.
- 후속 구현은 PR 3A(서버·Prisma 마이그레이션·테스트 fixture·044 회귀)와 PR 3B(웹 UI·컴포넌트/라우터 테스트)로 나눈다. 자세한 분할은 [plan.md](./plan.md)와 [tasks.md](./tasks.md)에 둔다.
- 기존 테스트·운영의 OAuth MCP·페어링·링크·039·037·심사 격리 계약은 유지한다. 단, 연결 없는 자동 사정 카드 대리 답변·미연결 가입/대화 전제·방 없는 계정 단위 연결 불가는 헌법 v3.0.0과 이 명세로 대체된다.
- OAuth MCP·페어링 코드·링크 복사는 모두 서버가 검증 가능한 연결 수단이며, 클라이언트 신고나 UI 상태만으로 권한을 만들지 않는다.
- 외부 AI·OAuth 공급자 장애, 시간 초과, 토큰 재사용, 브라우저 뒤로 가기·재접속, 동시 요청은 기존 닫힌 실패와 감사 규칙으로 처리하며, 이 명세는 운영 우회 환경 변수를 허용하지 않는다.
