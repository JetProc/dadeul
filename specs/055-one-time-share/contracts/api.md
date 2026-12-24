# API 계약

모든 경로는 주인의 사람 세션이 필요하다. 비구성원은 403, 모르는 ID와 다른 사람의 카드는 똑같이 404다. 응답은 `Cache-Control: no-store`다.

## `GET /rooms/:roomId/one-time-shares`

```json
{
  "shares": [
    {
      "id": "share-1",
      "source_message_id": "message-1",
      "text": "매운 음식은 못 먹어요.",
      "withheld": ["food_like"],
      "audience": 3,
      "membership_version": 4,
      "expires_at": "2026-12-24T10:00:00.000Z"
    }
  ]
}
```

- 기다리는 카드만 오래된 순서로 준다. `audience`는 주인을 뺀 방 구성원 수다.
- `withheld`는 `busy_titles`, `exact_times`, `food_list`, `food_like`, `routine_labels`, `routine_times`만 쓴다. 값은 없다.

## `PUT /rooms/:roomId/one-time-shares/:id`

`{"text": "..."}`를 받아 문장을 바꾸고 새 카드를 돌려준다. 고친 문장에 무엇이 빠졌는지는 서버가 알 수 없으므로 `withheld`는 빈 배열이 된다. 앞뒤 공백을 뺀 1자 이상 500자 이하다. 검사에 걸리면 409와 `reason: "not_sendable"`이다. 메시지를 보내지 않는다.

## `POST /rooms/:roomId/one-time-shares/:id/send`

`{"text": "...", "membership_version": 4}`를 받는다. 저장된 문장과 글자까지 같고 구성원 버전이 같을 때만 게시하고 200과 게시한 메시지를 준다. 거부는 409이고 `reason`은 아래와 같다.

- `text_changed`, `members_changed` — 카드는 남는다. 목록을 다시 읽고 확인받는다.
- `order` — 대화 질서에 걸렸다. 카드는 남는다.

AI 연결이 없으면 046의 기존 403이다. 이미 처리했거나 만료됐거나 사정 카드가 바뀐 카드는 404다.

## `DELETE /rooms/:roomId/one-time-shares/:id`

카드를 지운다. 204다. 읽기 전용 상태에서도 된다.

## 소켓

- `one_time_share.changed` `{"room_id": "..."}` — 주인의 기기에만 보낸다. 받은 쪽은 목록을 다시 읽는다.
- `message.new`와 이력의 메시지에 선택 필드 `owner_confirmed: true`가 붙을 수 있다. 확인하고 보낸 답에만 있다. 사람 세션의 응답에만 나오며, AI에 주는 방 읽기, 이벤트, 요약에는 이 메시지가 없다(FR-012).
