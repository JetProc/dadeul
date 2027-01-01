# API 계약

모든 경로는 주인의 사람 세션이 필요하다. 비구성원은 403이다. 응답은 `Cache-Control: no-store`이고 쓰기는 기존 CSRF 검증을 거친다. MCP 도구와 에이전트 REST에는 대응하는 기능이 없다.

## `GET /rooms/:roomId/watch`

```json
{ "enabled": true, "blocked": "scope" }
```

- `enabled`는 저장된 설정이다. `blocked`는 지금 판정하지 않는 이유이며 `connection`, `ai_access`, `scope` 가운데 하나다. 판정할 수 있으면 `null`이다. 여러 이유가 겹치면 이 순서로 앞의 것만 준다.

## `PUT /rooms/:roomId/watch`

`{"enabled": true}`를 받고 `GET`과 같은 응답을 준다. 모르는 필드는 400이다.

- 켤 때 AI 연결이 없으면 046의 기존 403이고, 방의 AI 허용이나 열람 범위가 맞지 않으면 409와 `reason: "ai_access"` 또는 `reason: "scope"`다. 저장 값은 바뀌지 않는다.
- 끄기는 언제나 된다. 이 방의 알림을 모두 지운다. 이미 꺼져 있어도 200이다.

## `GET /rooms/:roomId/watch-notices`

```json
{
  "notices": [
    {
      "id": "notice-1",
      "room_id": "room-1",
      "message_id": "message-1",
      "text": "매운 음식 먹을 수 있어?",
      "reason": "food",
      "created_at": "2026-12-25T01:00:00.000Z",
      "expires_at": "2026-12-26T01:00:00.000Z"
    }
  ]
}
```

- 확인하지 않았고, 24시간이 지나지 않았고, 지금 카드로도 부딪히고, 열람 범위가 맞는 알림만 최신순으로 준다.
- `text`는 저장한 사본이 아니라 지금의 방 메시지다. `reason`은 `time`, `food`, `routine`만 쓴다. 카드 값은 없다.

## `DELETE /rooms/:roomId/watch-notices/:id`

알림을 확인한 것으로 바꾼다. 204이며 읽기 전용에서도 된다. 모르는 ID, 다른 사람의 알림, 이미 확인했거나 기한이 지난 알림은 똑같이 404다.

## 소켓

`watch_notice.changed` `{"room_id": "..."}` — 알림이 생기거나 확인되거나 설정이 바뀌면 주인의 기기에만 보낸다. 받은 쪽은 목록과 설정을 다시 읽는다.
