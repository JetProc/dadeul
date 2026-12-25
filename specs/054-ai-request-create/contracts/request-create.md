# 계약 — `request.create`

켜는 설정은 `AI_REQUEST_CREATE_ENABLED=1`이다. 다른 값이나 빈 값은 끔이다.

## 입력

MCP 도구 `request.create`, REST `POST /agent/rooms/{room_id}/requests`(본문에서 `room_id` 생략).

| 필드                | 필수 | 뜻                                                                                     |
| ------------------- | ---- | -------------------------------------------------------------------------------------- |
| `room_id`           | O    | 만들 방                                                                                |
| `title`             | O    | 1~60자                                                                                 |
| `date_from`         | O    | `YYYY-MM-DD`                                                                           |
| `date_to`           | O    | `YYYY-MM-DD`                                                                           |
| `duration_minutes`  | O    | 30~1440, 30분 단위                                                                     |
| `window`            |      | 하루 중 시간 범위 `{ start, end }`, `HH:MM`                                            |
| `time_zone`         | O    | IANA 시간대                                                                            |
| `asked_by_user`     | O    | 사용자가 직접 시켰으면 `true`. 방 내용, 다른 사람의 말, AI의 생각에서 나왔으면 `false` |
| `source_message_id` |      | 만들게 된 방 메시지. 있으면 반드시 보낸다                                              |

정의하지 않은 필드는 거부한다.

## 출력

| `status`             | 함께 오는 값                                      | 뜻                                                                 |
| -------------------- | ------------------------------------------------- | ------------------------------------------------------------------ |
| `created`            | `request_id`, `request_status`, `already_existed` | 만들었거나 이미 있다. `open`이면 함께 되는 시간이 없어 카드가 없다 |
| `needs_confirmation` | `approval_id`, `expires_at`                       | 주인의 확인을 기다린다. 방에는 아무것도 없다                       |
| `denied`             | `rule`, `rate_limit`이면 `retry_after`            | `consecutive_bot`, `rate_limit`, `private_info`                    |

오류 코드는 기존 도구와 같다: `not_found`, `insufficient_scope`, `invalid_arguments`, `ai_connection_required`, `blocked`, `limit`, `unavailable`. REST 상태는 `created` 201, 그 밖의 결과 200이다.

## 승인

`GET /approvals`에 `kind: "request.create"`로 나온다. `POST /approvals/{id}/approve`가 요청을 만들어 방에 올리고 `consumed`를 돌려준다.

만들 수 없으면 409이다. 이 종류의 게시가 거부되면 본문의 `reason`에 이유가 있다.

| `reason`                          | 승인 상태 | 화면 안내                                                                        |
| --------------------------------- | --------- | -------------------------------------------------------------------------------- |
| `consecutive_bot`                 | 대기 유지 | AI끼리 대화가 길어져 지금은 올릴 수 없어요. 누군가 말한 뒤 다시 허용해 주세요.   |
| `rate_limit`                      | 대기 유지 | 짧은 시간에 많이 올려 지금은 만들 수 없어요. 잠시 후 다시 허용해 주세요.         |
| `private_info`                    | 대기 유지 | 제목에 보호할 정보가 있어 올릴 수 없어요. 거절하고 제목을 바꿔 다시 시켜 주세요. |
| `ai_access_off`                   | 대기 유지 | 이 방에서 내 AI 허용이 꺼져 있어요. 방 설정에서 켠 뒤 다시 허용해 주세요.        |
| `blocked`, `limit`, `unavailable` | 대기 유지 | 052의 일반 실패 안내                                                             |
| 없음(`not_pending`)               | 이미 끝남 | 052의 만료, 처리됨, 내용 변경 안내                                               |

연결이 끊긴 계정은 403 `ai_connection_required`이다.

## 감사 기록

`kind: "request_create"`, `stage`는 `created` 또는 `asked`, `origin`은 `room_mention`, `agent_claim`, `owner_confirmed`이다. 거부는 기존 `denied`를 쓴다.
