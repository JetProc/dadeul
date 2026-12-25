# API 계약 — 040 내 AI 기억장

**Input**: [spec.md](../spec.md), [plan.md](../plan.md), [data-model.md](../data-model.md)

모든 엔드포인트는 로그인한 주인 세션(HttpOnly 쿠키 또는 네이티브 bearer)만 호출할 수 있다. 인증이 없으면 401, 다른 사람의 기억·방·항목이면 존재 여부를 드러내지 않고 404 또는 403을 쓴다. 입력은 zod로 검증하고 응답은 아래 필드만 허용한다. 숨긴 값·다른 방 값·카드 비공개 값·결정 규칙 내용·후보 문장 사본은 방·미리보기·AI 경로에 포함하지 않는다.

## 공통 오류

| 코드                    | HTTP    | 화면 문구(예)                                           |
| ----------------------- | ------- | ------------------------------------------------------- |
| `unauthorized`          | 401     | 다시 로그인해 주세요                                    |
| `not_found`             | 404     | 찾을 수 없어요                                          |
| `invalid_input`         | 400     | 다시 확인해 주세요                                      |
| `category_unavailable`  | 400     | 이 분류는 지금 새로 적거나 고칠 수 없어요               |
| `not_member`            | 403     | 이 방에서 볼 수 없어요                                  |
| `room_field_blocked`    | 403/422 | 이 방에서는 아직 보여 주지 않는 분야예요                |
| `stale`                 | 409     | 내용이 바뀌었어요. 새로 불러와 다시 해 주세요           |
| `confirmation_required` | 409     | 확인 카드에서 한 번 더 확인해 주세요                    |
| `confirmation_expired`  | 410     | 확인 시간이 지났어요. 다시 말해 주세요                  |
| `confirmation_used`     | 409     | 이미 처리했어요                                         |
| `preview_changed`       | 409     | 범위나 기한이 바뀌었어요. 미리보기를 다시 확인해 주세요 |
| `forbidden_auto_action` | 422     | 이 일은 알아서 하게 할 수 없어요                        |
| `expiry_required`       | 422     | 언제까지할지 골라 주세요                                |
| `room_required`         | 422     | 어느 방에 보여 줄지 골라 주세요                         |
| `candidate_stale`       | 410     | 원래 말이 바뀌었거나 볼 수 없게 됐어요                  |
| `card_candidate_stale`  | 410     | 카드 내용이 바뀌었거나 더 이상 볼 수 없어요             |

## 1. 홈

`GET /memory`

```json
{
  "owner": { "display_name": "민지" },
  "assistant": { "provider": "muse", "provider_name": "뮤즈" },
  "connect_action": { "label": "비서 연결하기", "href": "/settings/agents/connect" },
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
    }
  ],
  "empty_collapsed_label": "더 알려 줄래요?"
}
```

- `categories`는 채워진 카테고리 최근 활동 내림차순, 빈 카테고리는 접힌 상태. 클라이언트는 칸·이름을 다시 계산하지 않는다.
- `assistant`는 없으면 `null`이고 `connect_action`은 항상 있다(연결 시 칩도 같은 `href`). `provider_name`은 022 표시 이름만 쓴다.
- `lock`은 모든 항목이 `owner_only`면 `closed`, 하나라도 공유 의도가 있으면 `half`.

## 2. 카테고리 안

`GET /memory/categories/:category`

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
      "public_field": "food",
      "field_level": "preferences",
      "source": "manual",
      "source_label": "내가 적음",
      "visibility": "owner_only",
      "visibility_label": "나만",
      "visibility_room_id": null,
      "room_visibility_hint": "이 방은 먹는 것 공개가 꺼져 있어요",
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
      "actions": { "vote": false, "post": false, "share_public": false },
      "version": 1
    }
  ],
  "category_hide_all": false
}
```

- `visibility`는 `owner_only` `room` `all_rooms`. 주인 응답에만 자기 기억의 공개 필드가 있다. 방 필드 단계 때문에 공유가 막히면 `room_visibility_hint`로 쉬운 이유를 보여 주고 방 공개 설정 경로를 안내한다.
- `rules` 내용은 주인 전용이며 방 구성원·AI 응답에 재사용하지 않는다. `actions`는 주제별 투표·글쓰기·공개 전달 선택으로 기본 모두 false다. `can_set_auto`는 037 허용 행동과 외부 행동 여부로 서버가 정한다.
- `category_hide_all`은 확인 항목이 있고 모두 `owner_only`일 때 `true`.

## 3. 기억 항목 생성·수정·숨김·삭제

### `POST /memory/items`

```json
{
  "category": "food",
  "content": "오이를 못 먹어요",
  "public_field": "food",
  "field_level": "preferences",
  "source": "manual",
  "visibility": { "kind": "owner_only" }
}
```

- `visibility`를 생략하면 `owner_only`. `kind = room`이면 `room_id`가 필요하고 서버가 구성원 자격과 방 필드 단계를 확인한다. `field_level`이 방 단계보다 높으면 항목은 저장되지만 그 방 공개는 `room_field_blocked`/숨김으로 처리한다.
- `all_rooms`는 저장 시 방 목록을 복사하지 않고 매 읽기 현재 구성원 자격으로 판정한다.
- 응답 201: 생성 항목과 갱신된 카테고리 `stitches`·개수. 직접 입력 사실은 `owner_edited = true`, `source = manual`.

### `PATCH /memory/items/:id`

```json
{
  "content": "오이를 못 먹어요",
  "visibility": { "kind": "room", "room_id": "r_1" },
  "version": 2
}
```

- `visibility.kind`는 `owner_only` `room` `all_rooms`. `version`이 다르면 409 `stale`.
- 주인이 고치면 `source = manual`, `owner_edited = true`. 카드 투영 항목이면 `card_field_override`가 `replaced`로 바뀌고 원본 카드 필드는 원래 방에서 숨는다. 응답 200: 갱신 항목·카테고리 칸·개수.

2026-12-25 개정(FR-020), `AI_OWNER_CONTEXT_ENABLED=1`일 때만 적용한다.

- 이번 구현은 `visibility`에 `{ "kind": "room", "room_id": "r_1" }`과 `{ "kind": "owner_only" }`만 받는다. `all_rooms`는 400이다. `content`와 `visibility` 가운데 하나만 보내도 된다.
- `places`와 `health` 기억을 공유하려 하면 400 `category_unavailable`, 구성원이 아닌 방과 없는 방은 같은 404다.
- 끈 서버에서는 `visibility`가 든 요청을 지금처럼 알 수 없는 필드로 400 거부한다. 기억 응답의 형식도 그대로다.

`GET /memory/sharing`은 주인이 공유할 수 있는 방의 `room_id`, 이름과 분류별로 지금 단계가 허용하는지를 준다. 끈 서버에서는 없는 경로와 같은 404이고, 웹은 이때 공유 동작을 그리지 않는다. 다른 오류로 받지 못하면 이미 공유한 기억에만 "공유한 방을 불러오지 못했어요."와 "다시 시도", 숨기는 버튼을 보인다. 고른 방이나 공유한 방에서 내 AI를 허용하지 않았으면 "이 방에서 내 AI를 허용하면 읽을 수 있어요."를 함께 보인다.

### `DELETE /memory/items/:id`

- 요청 본문 없음, 성공 204. 저장 행을 즉시 삭제하고 파생 확인 카드를 무효화한다. 응답·감사에 내용을 넣지 않는다.
- 카드 투영 항목이면 원래 방·원천 필드에 내용 없는 `deleted` 조정을 남겨 다음 카드 교체·축소·만료·늦은 응답에서도 다시 보이지 않게 한다.
- 이미 삭제된 항목은 404. 삭제한 후보로 확인을 시도하면 410/409로 실패한다.

### `POST /memory/categories/:category/hide-all`

- 그 카테고리의 모든 기억 항목을 `visibility = owner_only`, `visibility_room_id = null`로 바꾼다. 응답 200: 카테고리 상태와 `changed_count`. 끄는 엔드포인트는 없다.

### `health` 분류 (2026-12-24, FR-019)

- `POST /memory/items`의 `category: "health"`는 400 입력 검증 오류다.
- `health` 기억의 `PATCH /memory/items/:id`는 400 `category_unavailable`이다.
- `GET /memory/categories/health`와 `DELETE /memory/items/:id`는 그대로 된다.
- `GET /memory`의 `categories`에는 저장된 `health` 기억이 있을 때만 `health`가 있다.

## 4. 결정 규칙

### `POST /memory/rules/:id/change`

```json
{
  "level": "ask_first",
  "version": 1
}
```

- 좁히기(`auto → ask_first`, `* → never`)는 200으로 즉시 적용하고 관련 대기 작업을 취소한다.
- `auto`로 넓히기: 요청에 `kind`(`one_time`|`repeated`), `actions`(각각 기본 false), `expiry`, `room_scope`가 필요하다. 서버는 적용하지 않고 409 `confirmation_required`와 037 확인 카드 초안(`confirmation_id`, 방·현재 구성원·주제·행동·공개 필드·제안 기한·기존 대비 변경)을 반환한다. 범위·행동·기한을 바꾸면 최종 미리보기를 다시 발급한다.
- 첫 위임 `one_time`은 한 건 완료 즉시 소진, 반복 `repeated`는 별도 카드에서 매번 빈 종료일로 시작. 여러 권한이 필요한 행동은 모든 필요한 `actions`가 true여야 한다.
- 외부 행동·허용 목록 밖 `action`은 `forbidden_auto_action`(422). 기한 누락·과거·초안 불일치는 `expiry_required`/`preview_changed`. 기본 기한·무기한·자동 연장은 없다.

### `GET /memory/rules`

카테고리별 통합 규칙 목록과 기한·방 범위·상태·행동 선택을 반환한다.

### 즉시 중지

`POST /memory/natural-language`가 명확한 중지 의도를 받으면 확인 카드 없이 200 `{ "applied": { "kind": "stop", "revoked_rule_ids": ["dr_1"] } }`를 반환하고 관련 규칙·대기 작업을 즉시 철회·취소한다. 모호한 중지는 관련 규칙 전부를 즉시 멈추고 주인 전용 범위 질문만 반환한다.

## 5. 확인 대기 후보와 확인 카드

대화 후보(사람 메시지 경로)와 카드 충돌 후보(카드 참조 경로)는 출처·저장·검증·결정 API가 다르다. `pending_count`는 둘을 합한 주인 대기 수다.

### `GET /memory/candidates`

```json
{
  "utterances": [
    {
      "kind": "utterance",
      "id": "mc_pending_1",
      "category": "food",
      "statement": "나 요즘 커피 끊었어",
      "source_room_name": "준호 방",
      "source_label": "대화에서 알게 됨",
      "expires_at": "2026-12-25T10:00:00+09:00"
    }
  ],
  "card_conflicts": [
    {
      "kind": "card_conflict",
      "id": "cc_pending_1",
      "category": "food",
      "source_field": "food",
      "statement": "매운 음식을 못 먹어요",
      "source_room_name": "가족방",
      "source_label": "연결한 비서가 알려 줌, 확인 필요",
      "expires_at": "2026-12-25T10:00:00+09:00"
    }
  ]
}
```

- `utterances`: `memory_candidate`의 주인 본인 사람 메시지 경로다. `statement`는 저장 사본이 아니라 조회 시점에 원본 메시지를 다시 검증해 읽은 값이며, 원본 삭제·수정·퇴장·권한·버전·만료 불일치 시 후보를 삭제하고 응답에서 뺀다. 사람 메시지 FK가 필수다.
- `card_conflicts`: `memory_card_candidate`의 카드 참조 경로다. 사람 메시지 FK가 없고 제안 값을 저장하지 않으며 조회 시점에 현재 카드 공개 부분을 다시 검증해 읽는다. 카드 교체·만료·공개 단계 축소·주인 숨김/삭제·구성원 변경·버전 불일치 시 후보를 삭제하고 응답에서 뺀다.
- 후보는 주인만 본다.

### `POST /memory/candidates/utterance/:id/decision`

```json
{ "decision": "remember" }
```

- `decision`은 `remember` `just_once` `wrong`.
- 잠금 아래 원본 메시지·작성자 주인·사람 발화·인용 아님·구성원·읽기 권한·버전·만료를 다시 검사한다. 실패는 `candidate_stale` 410.
- `remember`: 200, 통과 시에만 `memory_item`을 한 번 생성(기본 `owner_only`, `source = conversation`). 성공 표시는 짧은 페이드.
- `just_once`: 200/204, 후보 삭제, 저장 없음, 문장 사본 0건.
- `wrong`: 200/204, 후보 삭제, 원문 없는 30일 억제 표시만. 감사에는 결과만.
- 이미 처리·만료된 후보는 409/410. 병렬 요청도 성공은 한 번뿐이다.

### `POST /memory/candidates/card/:id/decision`

```json
{ "decision": "accept" }
```

- `decision`은 `accept` `dismiss`.
- 잠금 아래 현재 카드 존재·만료 아님·현재 공개 부분에 그 필드가 있음·`source_card_version` 일치·현재 방 구성원·공개 단계·`card_field_override` 숨김/삭제 아님·기억 항목 버전을 다시 검사한다. 실패는 `card_candidate_stale` 410이고 저장·수락 0건이다.
- `accept`: 200, 통과 시에만 현재 공개 카드 값으로 원래 주인 수정 항목을 대체한다. 수락 전 값 사본은 0건이며 수락 뒤 다른 카드 값은 다시 후보로만 만든다.
- `dismiss`: 200/204, 후보만 삭제하고 저장 없음.
- 카드 교체·만료·숨김·삭제·방 퇴장 뒤에는 이전 후보 수락이 0건이다. 병렬 요청도 성공은 한 번뿐이다.

### `POST /memory/natural-language`

```json
{
  "category": "schedule",
  "text": "앞으로 금요일 저녁은 비워 둬"
}
```

```json
{
  "confirmation_id": "mc_1",
  "card_expires_at": "2026-12-18T10:10:00+09:00",
  "proposed": {
    "kind": "rule",
    "category": "schedule",
    "statement": "금요일 저녁 시간을 비워 둬요",
    "level": "ask_first",
    "scope": "all_rooms",
    "valid_until": null,
    "visibility": "owner_only",
    "requires_expiry": true
  },
  "diff": [{ "field": "rule", "before": null, "after": "새 규칙 제안" }]
}
```

- 미확인 입력은 서버 규칙으로 먼저 해석한다. 주인 본인의 숨긴 값과 겹치는 주인 화면의 자유문·비공개 규칙 내용은 모델 호출 전에 제외한다. 다른 구성원의 숨긴 값과는 비교하지 않는다. 방 사람들이 한 말은 숨긴 값과 겹쳐도 제외하지 않는다(039 FR-011). 저장·권한 변경 0건. 명확한 즉시 중지는 위 즉시 중지 응답으로 처리한다.
- 규칙 제안은 기한이 비어 있으면 `requires_expiry: true`다. 주인이 범위·행동·기한을 고르면 `POST /memory/confirmations/:id/preview`가 그 값을 반영한 최종 미리보기(`confirmation_id`, `scope`, `room_id`, `actions`, `valid_until`, `actions`별 공개 필드, 기존 대비 변경)를 다시 발급한다. 발급할 때마다 이전 미리보기에서 확인할 수 없다.

### `POST /memory/confirmations/:id/preview`

첫 제안이나 범위·행동·기한을 바꾼 요청을 받아 최종 미리보기를 다시 발급한다. 요청 본문은 `scope`, `room_id`, `actions`, `valid_until`, `expected_version`이며 응답은 위와 같은 확인 카드와 새 `preview_id`다. 서버는 이 시점에도 저장·권한 변경을 하지 않고 제안 기한·037 허용 목록·방 범위·구성원을 검증한다.

### `POST /memory/confirmations/:id/confirm`

```json
{
  "expected_version": 3,
  "preview_id": "pv_2",
  "valid_until": "2026-12-31T23:59:59+09:00",
  "scope": "room",
  "room_id": "r_1",
  "actions": { "vote": true, "post": false, "share_public": false }
}
```

- `valid_until`·`scope`·`room_id`·`actions`는 최종 미리보기(`preview_id`)와 정확히 같아야 한다. 하나라도 다르면 409 `preview_changed`로 최종 미리보기를 다시 발급하고 저장·권한 변경은 0건이다.
- 잠금 아래 주인·후보 ID·현재 권한·카드·구성원 버전을 대조하고 후보를 한 번만 소비한다. 누락·변조·재전송·만료·구성원 변경은 409/410이고 아무것도 바뀌지 않는다.

## 6. 방 미리보기

`GET /memory/preview?room_id=r_1`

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

- 서버가 구성원 자격을 확인하고 `visibleMemoryForRoom` 결과만 반환한다. 공개 의도(`owner_only`/`room`/`all_rooms`)와 방별 필드 공개 단계의 교집합이며 숨긴 항목 내용·값은 0건, `hidden_count`만 있다.
- 방 필드 단계 예: `food=none`이면 음식 문장 숨김, `time=availability`이면 세부 문장 숨김, `location=station`이면 주소·자유 문장 숨김, 새 분야는 `shared` 전까지 숨김. 분리 불가 자유 문장은 제외.
- 이 응답 집합은 같은 방 AI 입력 `filterMemoryForAi` 집합과 같은 함수에서 나오되 테스트에서 각각의 기대 집합을 따로 고정한다. 결정 규칙·후보·다른 방·카드 비공개·원래 방 밖 카드 값은 포함하지 않는다.
- 방 삭제·퇴장 뒤에는 404 또는 빈 `visible_items`와 방 제외 결과를 반환한다.

## 7. 감사

### `GET /memory/audit`

- 주인 전용. 응답 항목: `id`, `action`, `entity_type`, `entity_id`, `room_id`, `result`, `created_at`.
- 내용·값·후보 문장·규칙 주제·필드 이름·카테고리·통계는 응답에도 저장에도 없다.
- `DELETE /memory/audit/:id`와 `DELETE /memory/audit`는 주인 감사 항목을 즉시 삭제한다.

## 8. AI 입력·출력 경로 계약

- 서버 공통 함수 `MemoryService.publicMemoryForAi(ownerId, roomId, now)`는 `filterMemoryForAi` 결과만 반환한다. 반환 필드는 기억 ID, 카테고리, 공개 값뿐이며 출처·숨긴 수·공개 범위 라벨·아는 정도·규칙·후보·감사는 넣지 않는다. 대리인·연결 비서·다른 방 AI·후보 추출·요약·묶음 등 모든 입력 조립기는 이 함수만 쓴다.
- 주인 화면의 직접 입력·비공개 규칙이 주인 본인의 숨긴 값과 겹치면 모델 호출 전에 제외한다. 다른 구성원의 숨긴 값과는 비교하지 않는다. 방 메시지, 질문, 방 이름, 약속 제목은 숨긴 값과 비교하지 않는다(039 FR-011). AI가 쓴 글은 `checkHiddenOutput`이 039 FR-012로 판정한다.
- `MemoryService.outputForbiddenValues(ownerId, roomId, now)`는 주인과 다른 구성원의 숨긴 값을 포함한 출력 비교 목록을 `memoryOutputForbiddenValues`로 만든다. 목록에 있다고 모두 막지 않고 `checkHiddenOutput`이 039 FR-012로 판정한다. 값은 로그·감사에 남기지 않는다.
- AI 호출 전과 저장·소켓 전송 직전에 같은 공개 범위·철회·숨김·만료를 다시 읽는다. 생성 중 숨김·철회가 일어나면 저장·전송은 0건이다.
- AI 출력에 039 FR-012가 막는 숨긴 값이 나타나면 게시 전에 차단한다. 승인으로도 공개하지 않는다.
- 미리보기와 AI 공개 집합은 `visibleMemoryForRoom`에서 나오며 두 경로가 다른 함수를 쓰지 않는다. 테스트는 미리보기 기대 집합과 AI 기대 집합을 각각 고정해 한쪽이 잘못 넓어져도 실패하게 한다.
