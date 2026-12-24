# 명세 목록의 예외

명세 작성 규칙은 [기여 안내](../CONTRIBUTING.md)와 [헌법](../.specify/memory/constitution.md)을 따릅니다.

## plan.md와 tasks.md 소급 면제

아래 17개 명세는 `spec.md`만 있고 `plan.md`와 `tasks.md`가 없습니다(2026-12-24 확인). 구현은 이미 병합됐습니다.
지금 계획과 작업표를 지어내면 실제 작업 순서와 검증을 확인할 수 없는 기록이 되므로 소급해 만들지 않습니다.
이 면제는 아래 목록에만 적용합니다. 새 명세에는 적용하지 않으며, 아래 기능을 바꾸는 작업은 새 명세로 `spec.md`, `plan.md`, `tasks.md`를 갖춥니다.

| 명세                                                                   | 연결 이슈  |
| ---------------------------------------------------------------------- | ---------- |
| [015-proxy-runtime](015-proxy-runtime/spec.md)                         | #5         |
| [017-scheduling-flow](017-scheduling-flow/spec.md)                     | #7         |
| [019-mcp-room-read](019-mcp-room-read/spec.md)                         | #3, #8     |
| [020-web-room-create-join](020-web-room-create-join/spec.md)           | #12        |
| [021-mcp-room-post](021-mcp-room-post/spec.md)                         | #3, #11    |
| [022-ai-connection-policy](022-ai-connection-policy/spec.md)           | 기록 없음  |
| [023-one-step-ai-connect](023-one-step-ai-connect/spec.md)             | 기록 없음  |
| [024-ai-proxy-vote](024-ai-proxy-vote/spec.md)                         | 기록 없음  |
| [025-hello-landing](025-hello-landing/spec.md)                         | 기록 없음  |
| [027-poppy-company](027-poppy-company/spec.md)                         | 기록 없음  |
| [028-assistant-mention-handoff](028-assistant-mention-handoff/spec.md) | 기록 없음  |
| [030-directory-review](030-directory-review/spec.md)                   | #136       |
| [031-moin-raspberry](031-moin-raspberry/spec.md)                       | #137, #136 |
| [account-deletion-recovery](account-deletion-recovery/spec.md)         | #136       |
| [directory-public-policy](directory-public-policy/spec.md)             | #136       |
| [directory-review-login](directory-review-login/spec.md)               | 기록 없음  |
| [directory-review-metadata](directory-review-metadata/spec.md)         | 기록 없음  |

"기록 없음"은 명세와 병합 PR에서 해당 명세의 이슈를 확인하지 못했다는 뜻이며 추측해 채우지 않았습니다.
