# API 계약 — 040 내 AI 기억장

**Input**: [spec.md](../spec.md), [plan.md](../plan.md), [data-model.md](../data-model.md)

모든 엔드포인트는 로그인한 주인 세션(HttpOnly 쿠키 또는 네이티브 bearer)만 호출할 수 있다. 인증이 없으면 401, 다른 사람의 기억·방·항목이면 존재 여부를 드러내지 않고 404 또는 403을 쓴다. 입력은 zod로 검증하고 응답은 아래 필드만 허용한다. 숨긴 값·다른 방 값·카드 비공개 값·결정 규칙 내용·후보 원문은 이 계약의 방·미리보기·AI 경로에 포함하지 않는다.

## 공통 오류

| 코드                    | HTTP | 화면 문구(예)                                 |
| ----------------------- | ---- | --------------------------------------------- |
| `unauthorized`          | 401  | 다시 로그인해 주세요                          |
| `not_found`             | 404  | 찾을 수 없어요                                |
| `invalid_input`         | 400  | 다시 확인해 주세요                            |
| `not_member`            | 403  | 이 방에서 볼 수 없어요                        |
| `stale`                 | 409  | 내용이 바뀌었어요. 새로 불러와 다시 해 주세요 |
| `confirmation_required` | 409  | 확인 카드에서 한 번 더 확인해 주세요          |
| `confirmation_expired`  | 410  | 확인 시간이 지났어요. 다시 말해 주세요        |
| `confirmation_used`     | 409  | 이미 처리했어요                               |
| `forbidden_auto_action` | 422  | 이 일은 알아서 하게 할 수 없어요              |
| `expiry_required`       | 422  | 언제까지할지 골라 주세요                      |
| `room_required`         | 422  | 어느 방에 보여 줄지 골라 주세요               |

## 1. 홈

`GET /memory`

응답 예:

```json
{
  "owner": { "display_name": "민지" },
  "assistant": { "provider": "muse", "provider_name": "뮤즈" },
  "pending_count": 3,
  "categories": [
    {
      "slug": "food",
      "name": "먹는 것",
      "icon": "food",
      "stitches": 3,
      "label": "잘 알아요",
      "confirmed_items": 4,
      "active_rules": 1,
      "lock": "half",
      "last_activity_at": "2026-12-18T10:00:00+09:00",
      "filled": true
    },
    {
      "slug": "favorites",
      "name": "좋아하는 것",
      "icon": "favorites",
      "stitches": 0,
      "label": "아직 몰라요",
      "confirmed_items": 0,
      "active_rules": 0,
      "lock": "closed",
      "last_activity_at": null,
      "filled": false
    }
  ],
  "empty_collapsed_label": "더 알려 줄래요?"
}
```

- `categories`는 채워진 카테고리 최근 활동 내림차순, 빈 카테고리는 접힌 상태로 내려 준다. 클라이언트는 땀·이름을 다시 계산하지 않는다.
- `assistant`는 없으면 `null`. `provider_name`은 022가 정한 표시 이름만 쓴다.
- `lock`은 모든 항목이 나만이면 `closed`, 하나라도 공유되면 `half`.

## 2. 카테고리 안

`GET /memory/categories/:category`

응답 예:

```json
{
  "category": {
    "slug": "food",
    "name": "먹는 것",
    "stitches": 3,
    "label": "잘 알아요",
    "confirmed_items": 4,
    "active_rules": 1,
    "summary": "저녁 메뉴 투표는 먼저 물어봐요"
  },
  "items": [
    {
      "id": "mi_1",
      "content": "오이를 못 먹어요",
      "source": "manual",
      "source_label": "내가 적음",
      "visibility": "owner_only",
      "visibility_label": "나만",
      "shared_room_ids": [],
      "owner_edited": true,
      "version": 2
    }
  ],
  "rules": [
    {
      "id": "dr_1",
      "topic_label": "저녁 메뉴 투표",
      "level": "ask_first",
      "level_label": "먼저 물어봐요",
      "scope": "room",
      "room_id": "r_1",
      "room_name": "가족방",
      "scope_label": "가족방",
      "valid_until": null,
      "source": "situation_card",
      "source_label": "내 사정 카드",
      "status": "active",
      "can_set_auto": true,
      "version": 1
    }
  ],
  "category_hide_all": false
}
```

- 주인 응답에만 자기 기억의 공개 필드가 있다. 기억 줄은 숨김 여부와 무관하게 주인에게 자기 내용을 보여 준다.
- `rules` 내용은 주인 전용이며 방 구성원·AI 응답에 재사용하지 않는다.
- `can_set_auto`는 037 허용 행동과 외부 행동 여부로 서버가 정한다. 외부 행동이면 `false`.
- `category_hide_all`은 확인 항목이 있고 모두 `shared_room_ids = []`일 때 `true`.

## 3. 기억 항목 생성·수정·숨김·삭제

### `POST /memory/items`

빠른 선택 칩·직접 입력으로 주인이 사실을 저장한다.

요청:

```json
{
  "category": "food",
  "content": "오이를 못 먹어요",
  "source": "manual",
  "visibility": { "kind": "owner_only" }
}
```

- `visibility`를 생략하면 나만이다. `kind = room`이면 `room_id`가 필요하고 서버가 구성원 자격을 확인한다.
- 응답 201: 생성된 항목과 갱신된 카테고리 `stitches`·개수.
- 직접 입력한 사실은 `owner_edited = true`, `source = manual`.

### `PATCH /memory/items/:id`

요청:

```json
{
  "content": "오이를 못 먹어요",
  "visibility": { "kind": "room", "room_id": "r_1" },
  "version": 2
}
```

- `visibility.kind`는 `owner_only` `room` `all_rooms` 중 하나다.
- `all_rooms`는 서버가 주인의 현재 방 목록으로 `shared_room_ids`를 채운다. 속한 방이 없으면 나만으로 남는다.
- `version`이 다르면 409 `stale`. 주인이 고치면 `source`는 `manual`, `owner_edited`는 `true`가 된다.
- 응답 200: 갱신 항목, 카테고리 땀·개수.

### `DELETE /memory/items/:id`

- 요청 본문 없음. 성공 204.
- 저장 행을 즉시 삭제하고 파생 확인 카드를 무효화한다. 응답·감사에 내용을 넣지 않는다.
- 이미 삭제된 항목은 404. 대기 후보를 삭제한 뒤 그 후보로 확인을 시도하면 410/409로 실패한다.

### `POST /memory/categories/:category/hide-all`

- 그 카테고리의 확인 항목 `shared_room_ids`를 모두 비운다. 응답 200: 카테고리 상태와 `changed_count`.
- 끄는 엔드포인트는 없다. 다시 공유하려면 항목별로 공개 범위를 고른다.

## 4. 결정 규칙

### `POST /memory/rules/:id/change`

요청:

```json
{
  "level": "ask_first",
  "version": 1
}
```

- 즉시 반영 가능한 좁히기(`auto → ask_first`, `* → never`)는 200으로 적용하고 관련 대기 작업을 취소한다.
- `auto`로 넓히는 경우 요청에 `expiry`, `room_scope`, `permission_actions`가 필요하며, 서버는 적용하지 않고 409 `confirmation_required`와 037 확인 카드 초안(`confirmation_id`, 방·구성원·주제·행동·공개 필드·기한·변경)을 반환한다. 이 초안은 `/memory/confirmations/:id/confirm`으로만 적용한다.
- 외부 행동·허용 목록 밖 `action`은 `forbidden_auto_action`(422)으로 거부한다.
- 기한이 없거나 과거면 `expiry_required`(422)다. 기본 기한·무기한은 없다.

### `GET /memory/rules`

카테고리별 통합 규칙 목록과 기한·방 범위·상태를 반환한다. `status = expired` 또는 `revoked`도 주인 화면에서 비활성 표시용으로 볼 수 있다.

## 5. 대화 후보와 확인 카드

### `GET /memory/candidates`

응답 예:

```json
{
  "candidates": [
    {
      "id": "mi_pending_1",
      "category": "food",
      "statement": "나 요즘 커피 끊었어",
      "source_room_name": "준호 방",
      "source_label": "대화에서 알게 됨",
      "expires_at": "2026-12-25T10:00:00+09:00"
    }
  ]
}
```

- 후보는 주인만 본다. 내용은 확인 전 기억·미리보기·AI 입력에 들어가지 않는다.

### `POST /memory/candidates/:id/decision`

요청:

```json
{ "decision": "remember" }
```

- `decision`은 `remember` `just_once` `wrong` 중 하나.
- `remember`: 200, `confirmed` 항목(기본 나만, 출처 `대화에서 알게 됨, 확인함`). 반응 애니메이션은 클라이언트가 담당한다.
- `just_once`: 200/204, 후보 삭제, 저장 없음.
- `wrong`: 200/204, 후보 삭제, 30일 또는 출처 변경까지 같은 후보 재제안 차단, 감사에 결과만.
- 이미 처리·만료된 후보는 409/410. 같은 요청을 다시 보내도 저장은 한 번만 한다.

### `POST /memory/natural-language`

요청:

```json
{
  "category": "schedule",
  "text": "앞으로 금요일 저녁은 비워 둬"
}
```

응답 예:

```json
{
  "confirmation_id": "mc_1",
  "expires_at": "2026-12-18T10:10:00+09:00",
  "proposed": {
    "kind": "rule",
    "category": "schedule",
    "statement": "금요일 저녁 시간을 비워 둬요",
    "level": "ask_first",
    "scope": "all_rooms",
    "valid_until": null,
    "visibility": "owner_only"
  },
  "diff": [{ "field": "rule", "before": null, "after": "새 규칙 제안" }]
}
```

- 저장·권한 변경은 0건이다. 확인 전에는 어떤 테이블에도 적용하지 않는다.
- 응답은 10분 만료의 확인 후보이며 주인 세션에서만 발급한다. 방 인용문·AI 출력·`card.update`·타인 발화는 요청 근거로 받지 않는다.

### `POST /memory/confirmations/:id/confirm`

요청:

```json
{
  "expected_version": 3,
  "valid_until": "2026-12-31T23:59:59+09:00"
}
```

- 잠금 아래 주인·후보 ID·현재 권한·카드·구성원 버전을 대조하고 후보를 한 번만 소비한다.
- 응답 200: 적용된 기억/규칙과 갱신된 카테고리. 거절·만료·재사용·버전 불일치는 409/410이고 아무 것도 바뀌지 않는다.

## 6. 방 미리보기

`GET /memory/preview?room_id=r_1`

응답 예:

```json
{
  "room": { "id": "r_1", "name": "가족방" },
  "visible_items": [
    {
      "id": "mi_2",
      "category": "food",
      "category_name": "먹는 것",
      "content": "오이를 못 먹어요",
      "visibility_label": "이 방 사람들",
      "source_label": "내가 적음"
    }
  ],
  "hidden_count": 5,
  "copy": {
    "server_statement": "숨긴 것은 어떤 AI에게도 넘어가지 않아요.",
    "assistant_scope_note": "다들에 알려 준 것만 보여요"
  }
}
```

- 서버가 구성원 자격을 확인하고 `visibleMemoryForRoom` 결과만 반환한다. 숨긴 항목의 내용·제목·값은 응답에 없다.
- `hidden_count`는 그 방에 보이지 않는 확인 항목 수다.
- 이 응답 집합은 같은 방의 AI 입력 `filterMemoryForAi` 집합과 같아야 한다. 결정 규칙·후보·다른 방·카드 비공개 값은 포함하지 않는다.
- 방 삭제·퇴장 뒤에는 404 또는 빈 `visible_items`와 해당 방 제외 결과를 반환한다.

## 7. 감사

### `GET /memory/audit`

- 주인 전용. 응답 항목: `id`, `action`, `entity_type`, `entity_id`, `category`, `changed_fields`, `result`, `room_id`, `created_at`.
- 내용·값·후보 문장·규칙 주제·숨긴 값은 응답에도 저장에도 없다.
- `DELETE /memory/audit/:id`와 `DELETE /memory/audit`는 주인 감사 항목을 즉시 삭제한다.

## 8. AI 입력·출력 경로 계약

- 서버 공통 함수 `MemoryService.publicMemoryForAi(ownerId, roomId, now)`는 `filterMemoryForAi` 결과만 반환한다. 대리인·연결 비서·다른 방 AI·후보 추출·요약 등 모든 입력 조립기는 이 함수만 쓴다.
- `MemoryService.outputForbiddenValues(ownerId, roomId, now)`는 그 방에 공개하지 않은 기억 값을 출력 검사 금지 값으로 넘긴다. 값은 로그·감사에 남기지 않는다.
- 방 공개 집합은 `GET /memory/preview`와 같은 함수 `visibleMemoryForRoom`에서 나온다. 두 경로가 다른 함수를 쓰지 않는다.
- 숨긴 값이 AI 출력에 나타나면 `checkOutput`과 039 파이프라인이 차단·보류한다. 승인으로도 공개하지 않는다.
