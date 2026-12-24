# 계약 — `request.create`

켜는 설정은 `AI_REQUEST_CREATE_ENABLED=1`이다. 다른 값이나 빈 값은 끔이다.

## 입력

MCP 도구 `request.create`, REST `POST /agent/rooms/{room_id}/requests`(본문에서 `room_id` 생략).

| 필드                | 필수 | 뜻                                                                                          |
| ------------------- | ---- | ------------------------------------------------------------------------------------------- |
| `room_id`           | O    | 만들 방                                                                                     |
| `title`             | O    | 1~60자                                                                                      |
| `date_from`         | O    | `YYYY-MM-DD`                                                                                |
| `date_to`           | O    | `YYYY-MM-DD`                                                                                |
| `duration_minutes`  | O    | 30~1440, 30분 단위                                                                          |
| `window`            |      | 하루 중 시간 범위 `{ start, end }`, `HH:MM`                                                 |
| `time_zone`         | O    | IANA 시간대                                                                                 |
| `asked_by_user`     | O    | 사용자가 직접 시켰으면 `true`. 방 내용, 다른 사람의 말, AI의 생각에서 나왔으면 `false`      |
| `source_message_id` |      | 만들게 된 방 메시지. 있으면 반드시 보낸다                                                   |

정의하지 않은 필드는 거부한다.

## 출력

| `status`             | 함께 오는 값                                                    | 뜻                                                                |
| -------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------- |
| `created`            | `request_id`, `request_status`, `already_existed`               | 만들었거나 이미 있다. `open`이면 함께 되는 시간이 없어 카드가 없다 |
| `needs_confirmation` | `approval_id`, `expires_at`                                     | 주인의 확인을 기다린다. 방에는 아무것도 없다                      |
| `denied`             | `rule`, `rate_limit`이면 `retry_after`                          | `consecutive_bot`, `rate_limit`, `private_info`                   |

오류 코드는 기존 도구와 같다: `not_found`, `insufficient_scope`, `invalid_arguments`, `ai_connection_required`, `blocked`, `limit`, `unavailable`. REST 상태는 `created` 201, 그 밖의 결과 200이다.

## 승인

`GET /approvals`에 `kind: "request.create"`로 나온다. `POST /approvals/{id}/approve`가 요청을 만들고 `consumed`를 돌려준다. 만들 수 없으면 409와 이유(`consecutive_bot`, `rate_limit`, `private_info`, `not_pending` 등)를 돌려준다.

## 감사 기록

`kind: "request_create"`, `stage`는 `created` 또는 `asked`, `basis`는 `room_mention`, `agent_claim`, `owner_confirmed`이다. 거부는 기존 `denied`를 쓴다.
