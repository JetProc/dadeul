# Poppy 1.0 Company 지원

개인 에이전트는 다들 도메인에서 MCP 주소와 OAuth 발급자를 발견하고 기존 사용자 승인으로 연결한다. 다들은 API 채널만 제공한다. 도구 목록과 입력 스키마는 기존 MCP tools/list가 계속 제공한다.

- HTTPS /.well-known/poppy.json은 protocol_version 1.0, 실제 제공 호스트와 일치하는 organization.domain, 이름, 기존 MCP URL과 지원 scope를 제공한다. 루트 보호 리소스 메타데이터는 회사 도메인과 issuer를, issuer의 protected_resources는 회사 도메인과 MCP 리소스를, MCP 전용 메타데이터는 실제 MCP 리소스를 가리킨다.
- 기존 OAuth 직접 로그인과 CIMD private_key_jwt를 사용한다. Poppy 요청은 명세 §4의 클라이언트 메타데이터, assertion 대상·서명·재사용 방지, 리디렉션 URI, PKCE, scope, resource, refresh와 revocation 요건을 따른다. 기존 페어링은 별도의 연결 경로로 유지한다. 계정 접근에는 기존 사용자 승인과 유효한 권한이 필요하다.
- MCP에 Poppy-Session이 있으면 §5.2~5.3에 따라 CIMD와 JWKS를 안전하게 조회하고 위임 서명과 위임 대상·유효 기간·키, 요청 서명·typ·aud·시간·메서드·URL을 확인한다. 토큰 동반 시 ath와 OAuth client_id 일치를 확인한다. 실패 시 도구 실행 전에 거부한다. 헤더가 없는 기존 MCP 요청은 기존 인증을 따른다.
- 검증한 (iss, sub)는 sid와 함께 세션 식별에만 쓴다. sub는 공급자가 회사별로 부여하는 가명이며 익명 탐색에도 쓰이므로 external_account_id에 저장하지 않는다. 계정당 AI 하나, 공급자에서 가져온 정보는 프로필 상세에서 확인된 공급자 이름만 표시하고 방에서는 032의 사용자 지정 프로필을 사용, 기존 연결 및 보관 범위를 유지한다. 공급자가 계정 귀속을 별도로 보증할 때 저장 목적·충돌 처리·보관 기간을 후속 명세로 검토할 수 있다.
- 검증에는 발견 문서의 상호 참조, 기존 도구 목록과 페어링 회귀, 유효한 위임 요청, 만료·변조·다른 클라이언트 토큰·요청 불일치 거부를 포함한다. 서명과 토큰 원문은 로그에 기록하지 않는다.

[Personal Agent Protocol 1.0](https://personalagentprotocol.org/docs/1.0/spec)

## 개인정보 영향 (Privacy Impact)

2026-12-24에 이 명세 본문과 현재 코드로 확인한 내용을 소급해 적었습니다.

- 확인한 `(iss, sub)`는 `sid`와 함께 세션 식별에만 쓰고 `external_account_id`에 저장하지 않습니다.
- 서명과 토큰 원문은 로그에 기록하지 않습니다.
- 계정 접근에는 기존 사용자 승인이 필요하고 방에서 AI가 볼 수 있는 범위는 바뀌지 않습니다.
