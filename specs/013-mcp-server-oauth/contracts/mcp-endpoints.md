# 계약 — MCP와 OAuth 엔드포인트

`{base}`는 서버의 공개 HTTPS 출처, `{resource}`는 `{base}/mcp`다. 표준 필드 이름은 원문을 유지한다.
D1·D2·D5 결정에 따라 표시한 값이 바뀔 수 있다.

## 메타데이터

| 경로                                            | 응답 핵심 필드                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /.well-known/oauth-protected-resource`     | `resource: {resource}`, `authorization_servers: [{base}]`, `scopes_supported`, `bearer_methods_supported: ["header"]`                                                                                                                                                                                                                                                                       |
| `GET /.well-known/oauth-protected-resource/mcp` | 위와 같음(경로 포함 형식)                                                                                                                                                                                                                                                                                                                                                                   |
| `GET /.well-known/oauth-authorization-server`   | `issuer: {base}`, `authorization_endpoint`, `token_endpoint`, `revocation_endpoint`, `registration_endpoint`(D2), `client_id_metadata_document_supported: true`, `code_challenge_methods_supported: ["S256"]`, `grant_types_supported: ["authorization_code","refresh_token"]`, `response_types_supported: ["code"]`, `token_endpoint_auth_methods_supported: ["none"]`, `scopes_supported` |

## OAuth

| 경로                   | 입력                                                                                                                                                              | 성공                                                                         | 대표 오류                                                                     |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `POST /oauth/register` | RFC 7591 본문. `redirect_uris`는 HTTPS 또는 `localhost`, `token_endpoint_auth_method: none`                                                                       | 201, `client_id`                                                             | 400 `invalid_redirect_uri`, `invalid_client_metadata`                         |
| `GET /oauth/authorize` | `response_type=code`, `client_id`(발급값 또는 CIMD URL), `redirect_uri`, `code_challenge`, `code_challenge_method=S256`, `resource`, `scope`, `state`             | 로그인 → 동의 → `redirect_uri?code&state&iss`                                | 리디렉션 불가 오류는 화면에 표시, 그 외 `error=access_denied` 등으로 리디렉션 |
| `POST /oauth/token`    | `grant_type=authorization_code`와 `code`, `code_verifier`, `redirect_uri`, `resource`, `client_id`. 또는 `grant_type=refresh_token`와 `refresh_token`, `resource` | `access_token`, `token_type: Bearer`, `expires_in`, `refresh_token`, `scope` | 400 `invalid_grant`(재사용·만료·불일치), `invalid_target`(resource)           |
| `POST /oauth/revoke`   | RFC 7009 `token`                                                                                                                                                  | 200(존재 여부와 무관)                                                        | 없음                                                                          |

## MCP

- `POST /mcp` 하나. `GET`과 `DELETE`는 D1에서 2026-07-28만 지원하면 405, 2025-11-25를 지원하면 해당 판 규칙을 따른다.
- 인증 실패는 401 `WWW-Authenticate: Bearer resource_metadata="{base}/.well-known/oauth-protected-resource/mcp"`. 권한 부족은 403 `error="insufficient_scope"`.
- 허용 목록 밖 `Origin`은 403. 쿼리 문자열의 `access_token`은 400.

### 도구 결과

| 도구              | 구현   | 성공 결과                                                                                            | 범위 밖 방              | 미구현               |
| ----------------- | ------ | ---------------------------------------------------------------------------------------------------- | ----------------------- | -------------------- |
| `whoami`          | 022    | `structuredContent: { display_name, provider }`(022 FR-004). 범위 없는 토큰도 호출 가능, 인증은 필요 | 해당 없음               | 해당 없음            |
| `rooms.list`      | 예     | `structuredContent: { rooms: [{ room_id, name }] }`와 같은 JSON 텍스트                               | 해당 없음               | 해당 없음            |
| `room.read`       | 019    | `structuredContent: { messages, has_more, next_before?, next_after? }`(019 FR-004)                   | `isError`, `not_found`  | 해당 없음            |
| `room.post`       | 021    | 021 FR-004                                                                                           | 같음                    | 해당 없음            |
| `card.update`     | 014    | 014 계약                                                                                             | 같음                    | 014 병합 전에는 같음 |
| `request.list`    | 아니오 | —                                                                                                    | `room_id`가 있으면 같음 | 같음                 |
| `request.respond` | 아니오 | —                                                                                                    | 요청의 방 기준으로 같음 | 같음                 |
| `approval.ask`    | 아니오 | —                                                                                                    | 같음                    | 같음                 |

입력이 `ToolInputSchemas`에 맞지 않으면 실행 전에 거부한다. T001 확인: SDK 2.5.0 기본 동작대로 `isError: true` 결과(`Input validation error: …`)로 돌려주며 도구는 실행되지 않는다. 오류 문구에는 입력 값과 방 이름을 넣지 않는다.
