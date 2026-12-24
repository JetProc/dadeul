# API 계약

모든 경로는 사람 세션이 필요하고 요청한 본인의 데이터만 다룬다. 응답은 `Cache-Control: no-store`다.

## `GET /rooms/:roomId/privacy/preview`

비구성원은 403이다.

```json
{
  "items": {
    "time": {
      "none": { "text": null, "source": "saved", "pending": null },
      "availability": {
        "text": "12월 26일 토요일 18:00~23:00 가능해요",
        "source": "saved",
        "pending": null
      },
      "details": {
        "text": "12월 26일 토요일 18:00~23:00 가능해요",
        "source": "saved",
        "pending": "card_save"
      }
    }
  }
}
```

- `items`는 `time`, `location`, `budget`, `food`, `tastes`, `routines`, `remember`를 모두 담고 각 항목은 가능한 단계를 모두 담는다.
- `text`가 `null`이면 보이는 내용이 없다. `source`는 `saved` 또는 `example`이다.
- `pending`은 넓힌 내용이 기다리는 다음 동작이다. 수동 카드는 `card_save`, 위임 카드는 `agent_update`, 기다릴 것이 없으면 `null`이다.

## `POST /rooms/:roomId/privacy`

기존 계약에서 `levels`의 모든 항목을 선택으로 바꾼다. 빈 `levels`는 400이다. 보내지 않은 항목은 저장된 단계를 유지한다. 전체를 보내던 기존 요청도 그대로 동작한다.

## `GET /audit/rooms/:roomId/answer-basis?message_ids=a,b`

`message_ids`는 1~100개다. 형식이 다르면 400, 비구성원은 403이다.

```json
{
  "entries": [
    {
      "message_id": "a",
      "made_by": "rule",
      "used": [{ "item": "time", "level": "availability" }],
      "withheld": ["busy_titles", "exact_times"]
    }
  ]
}
```

- 기록이 없는 ID, 다른 방의 ID, 다른 사람의 ID, 없는 ID는 똑같이 빠진다.
- `withheld`는 정해진 이름 목록만 담는다: `time`, `busy_titles`, `exact_times`, `location`, `budget`, `food`, `food_list`, `tastes`, `routines`, `routine_labels`, `routine_times`, `remember`.

### 연결 AI의 답(2026-12-25 추가)

041 US7을 켠 서버에서 읽어 간 기록이 있는 연결 AI의 답에는 아래 항목이 온다.

```json
{
  "message_id": "b",
  "made_by": "agent",
  "used": [{ "item": "food", "level": "preferences" }],
  "withheld": [],
  "memory_count": 1,
  "read_at": "2026-12-25T14:03:00.000Z"
}
```

- `withheld`는 항상 비어 있다. `memory_count`와 `read_at`은 `agent`에만 있다. `used`가 비어도 `memory_count`가 1 이상이면 준다.
- 기억의 분류와 내용은 넣지 않는다.
