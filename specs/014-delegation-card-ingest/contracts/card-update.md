# 계약 — `card.update`와 공개 카드 읽기

## MCP 도구 `card.update`

- 입력: `CardUpdateInput` (`packages/room-protocol/src/tools.ts`). 변경 없음.
- 주석 제안: `title`, `destructiveHint: true`, `idempotentHint: true`, `readOnlyHint: false`.

### 성공 (`structuredContent`, 같은 JSON을 텍스트 블록에도 넣는다)

```json
{
  "room_id": "r_123",
  "valid_until": "2026-12-22T00:00:00+09:00",
  "public_fields": ["availability", "busy", "origin"],
  "private_fields": ["busy_reasons", "food", "budget", "standing_rules"]
}
```

값은 돌려주지 않는다. 항목 이름은 `PublicCard`·`PrivateCard`의 키를 쓴다.

### 실행 오류 (`isError: true`)

| 코드                | 조건                                           |
| ------------------- | ---------------------------------------------- |
| `not_found`         | 방이 없거나 구성원이 아니거나 토큰 범위 밖     |
| `room_mismatch`     | 두 `room_id`가 다름                            |
| `expired`           | `valid_until`이 지금 이전이거나 같음           |
| `validity_too_long` | E1 최대 기간 초과                              |
| `invalid_input`     | 스키마 위반. 위반 경로만 알리고 값은 넣지 않음 |

## REST `GET /rooms/:roomId/cards`

- 인증: 002 세션. 구성원이 아니면 003과 같은 404.
- 응답:

```json
{
  "cards": [
    {
      "user_id": "u_1",
      "valid_until": "2026-12-22T00:00:00+09:00",
      "public": {
        "room_id": "r_123",
        "valid_until": "2026-12-22T00:00:00+09:00",
        "availability": [],
        "busy": []
      }
    }
  ]
}
```

- 만료 카드는 목록에 없다. 응답 스키마는 `PublicCard` 키만 허용하는 엄격한 zod 스키마로 직렬화 직전에 검사한다.
