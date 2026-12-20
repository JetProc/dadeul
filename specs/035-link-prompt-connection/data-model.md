# 035 데이터 모델 요약

- `connection_links`: 주인·방 바인딩, 토큰 해시(`secret_hash`), 상태(`issued`/`full_pending`/`full_approved`/`full_claimed`/`read_only_approved`/`revoked`/`locked`), 승인 버전, 링크/요청 4자리 파생 난수, 코드 시도 횟수, 수령 키 해시, 기존 연결 스냅샷, 파생 자격 ID, 읽기만 `include`, 별도 열쇠 해시, 답장 참조 해시/만료/소비, 만료·폐기 시각. 비밀 값 원문과 `client_name`은 저장하지 않는다.
  <!-- 046 대체: `roomId`를 nullable로 확장해 계정 단위 링크를 허용하고 방 한정 링크만 방 바인딩을 만든다. -->
- `reply_prepares`: 표시 해시, nonce 해시, 세션·주인·방·승인 버전·참조 해시 바인딩, 2분 만료, 소비/무효 시각. 초안 원문 없음.
- `reply_consumptions`: `reply_ref_hash` 기본키, 초안 해시, 결과, 소비 시각. 원자적 1회 소비.
- `agent_grants`: `version`, `room_id`, `connection_link` 전송 방식 추가. 토큰 해시·회전은 기존 022/023 구조를 재사용한다.
  <!-- 046 대체: 계정 단위 AgentGrant와 방별 AgentRoomBinding으로 권한을 분리하고, 방을 나가도 계정 단위 grant를 삭제하지 않는다. -->
- `agent_connection_events`: `request_id`, `room_id`, `message_id` 참조와 결과 코드만 추가. 본문·비밀 값 없음.
- 보관: 만료·폐기 링크/일회용 해시는 24시간 안에, 감사 항목은 최대 30일 뒤 정리한다.
