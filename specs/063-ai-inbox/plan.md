# 구현 계획 — 받은편지함과 질문 시작 시각

**Branch**: `docs/spec-063-ai-inbox` | **Date**: 2027-01-01 | **Spec**: [명세](./spec.md)

## 요약

서버에 작은 표 두 개와 본인 전용 웹 API 세 개를 더하고 기존 052 화면에 구역 하나를 넣는다. 질문 시작 시각은 모든 AI 읽기·답장 경로가 같은 판정 함수로 확인한다. MCP 도구, 공개 REST 경로, 소켓 이벤트 형식은 바꾸지 않는다.

## 기술 환경 (Technical Context)

NestJS 12, Prisma 7, PostgreSQL, React, TanStack Query, Tailwind CSS v4, Vitest를 그대로 쓴다. 새 의존성은 없다.

## 저장

추가만 하는 마이그레이션을 서버 PR마다 하나씩 둔다. 기존 행을 채워 넣지 않는다.

| 표                              | 열                                                                                                    | 근거           | 삭제                                                                                                   |
| ------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------ |
| `ai_question_starts`(서버 PR 1) | `room_id`, `user_id`(함께 기본 키), `questions_from`, `turned_off`                                    | FR-001, FR-002 | 방·계정 삭제 때 연쇄 삭제. 방을 나가도 남긴다                                                          |
| `ai_inbox_marks`(서버 PR 2)     | `owner_id`, `message_id`(함께 기본 키), `handed_off_at`, `dismissed_at`(둘 다 nullable), `expires_at` | FR-010, FR-015 | `expires_at` 뒤에는 조회에서 빼고, 062처럼 30분마다 도는 정리로 지운다. 원문·방·계정 삭제 때 연쇄 삭제 |

- `room_members`는 나갈 때, `AgentRoomBinding`은 끄거나 비서를 바꿀 때 지워진다. 둘 중 어디에 두어도 막힌 질문이 되살아나거나 직접 끈 것과 비서 교체를 구별하지 못하므로 따로 둔다.
- 끄기는 `RoomsService.setAiAccess`에서 바인딩을 실제로 지웠을 때만 `questions_from`을 지금으로, `turned_off`를 참으로 저장한다. 켜기는 `turned_off`가 참인 행만 `questions_from`을 켠 시각으로 바꾸고 거짓으로 되돌린다. 그래서 켜기를 반복하거나 비서만 바꾸면 아무것도 바뀌지 않는다. `leave`와 grant 삭제는 이 표를 건드리지 않는다.
- `turned_off`가 참인 동안에는 모든 질문을 닫힌 것으로 본다. 다만 이 표를 모르는 이전 서버가 방 접근을 켜면 `turned_off`가 참인 채 바인딩만 생긴다. 배포를 되돌렸다가 다시 올린 경우다. 그때는 그 바인딩의 `createdAt`을 시작 시각으로 쓰고, 다음에 켤 때 같은 값으로 저장한다. 이전 서버에서 껐다 켠 기록은 남지 않으므로 복원할 수 없다.
- 모두 방 잠금 트랜잭션에서 한다. `link.service.ts`의 방 한정 링크 claim도 바인딩을 만들므로 켜기와 같은 함수를 호출한다. 일반 메시지와 `@모두` 저장이 같은 방 잠금을 쓰므로 순서가 정해진다.
- 잠금은 방, 사용자 순서로 잡는다. 지금 claim은 사용자 행부터 잠그므로 뒤에 방 잠금을 더하면 방을 먼저 잠그는 경로와 교착할 수 있다. 방 한정 링크이면 후보 조회에서 `roomId`를 함께 읽어 방을 사용자 행보다 먼저 잠근다. 링크 발급은 사용자 행을 잠근 채 방을 외래 키로 참조하므로, 켜기·끄기와 claim은 외래 키 확인을 막지 않는 `FOR NO KEY UPDATE`로 잠근다. `lockRoom`의 `FOR UPDATE`와는 그대로 서로 막는다. 방이 없는 링크는 지금 순서 그대로다.
- 시각은 방 잠금을 얻은 뒤 `CLOCK`에서 읽는다. `Message.createdAt`도 DB가 아니라 서버의 Prisma가 저장할 때 넣는 시각이라 단일 서버에서는 순서가 맞는다. 시험 시계는 `createdAt`에 적용되지 않으므로 경계 시험에서는 `createdAt`을 직접 지정한다. 질문의 `createdAt`이 시작 시각과 같으면 이전 질문으로 본다.

## 이전 질문을 막는 위치

`packages/privacy-guard/src/scope.ts`에 `isClosedQuestion(message, owner, questionsFrom)`과 이를 쓰는 필터를 더한다. 사람이 쓴 메시지이고, 주인을 지목했거나 `mentionAll`이며, 시작 시각 이전이면 참이다. 시작 시각이 null이면 항상 거짓이다. `filterForScope`의 의미는 바꾸지 않는다. `privacy/output-context.ts`가 이를 다른 방 내용 검사에 쓰므로 이전 질문이 검사에서 빠지면 안 된다.

| 경로                                                                                                        | 적용                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `room.read`, `GET /agent/rooms/:roomId/messages`                                                            | `privacy/agent-room-reader.ts`에서 `filterForScope` 다음에 적용한다. 쪽 이동 값은 필터 전 창에서 구하는 지금 방식을 유지한다                                                                                                                                                                                                                                                            |
| `GET /agent/events`                                                                                         | `mcp/agent-rest.controller.ts`의 조회와 전달 직전 재검사 두 곳에 적용한다. 커서 형식은 그대로 둔다. 대기 중 바인딩이 바뀌면 기존 검사가 끝낸다                                                                                                                                                                                                                                          |
| 임시 읽기 연결의 요약                                                                                       | `pairing/readonly.service.ts`에서 개수를 자르기 전에 적용한다                                                                                                                                                                                                                                                                                                                           |
| `room.post`, `POST /agent/rooms/:roomId/messages`의 개인 지목 답장                                          | `mcp/mcp.module.ts`에서 원문을 찾을 때 유료 검사보다 먼저 null로 끝낸다. 기존 계약대로 MCP는 `not_found`, REST는 404다                                                                                                                                                                                                                                                                  |
| `POST /agent/rooms/:roomId/reply-intents`                                                                   | `mcp/mention-reply.service.ts`의 `access`에서 `not_found`로 끝낸다. 껐다 켜기 전에 준비한 값은 바인딩이 달라 이미 거부된다                                                                                                                                                                                                                                                              |
| 게시 직전과 질문자의 다시 요청                                                                              | 방 잠금 안의 `MessagesService.checkOrder`에서 원문을 다시 판정하고 기존 `connection_changed` 거부를 쓴다. `checkOrder`는 이미 답한 질문이면 `replyToId`를 지우므로, 지우기 전의 값을 `BotOutgoing`의 별도 필드에 남겨 이후 판정과 보류 저장에서 쓴다. 이 필드는 저장하지 않고 발언 횟수 계산도 바꾸지 않는다                                                                            |
| 주인이 직접 확인한 글                                                                                       | `humanApproved`(046 FR-010)와 `ownerConfirmed`(055)는 이 판정에서만 제외한다. 055 보내기의 연결과 방 허용 확인은 그대로 거친다                                                                                                                                                                                                                                                          |
| `request.create`의 근거 메시지                                                                              | `scheduling/scheduling.service.ts`의 `judgeAgentCreate`가 근거를 찾은 직후, 기존 요청 조회와 `judgeAsk`보다 먼저 `{ done: null }`로 끝낸다. 다른 사람의 지목은 `replyToId`가 되지 않아 `checkOrder`로는 막을 수 없다. 이 함수는 유료 검사 전과 저장 직전에 모두 실행된다. MCP는 `not_found`, REST는 404다                                                                               |
| 보류 저장                                                                                                   | `MessagesService.hold`는 연결과 방 접근만 다시 확인한다. 검사하는 사이 껐다 켜면 닫힌 질문의 보류 글이 남을 수 있다. 저장 직전에 위에서 남긴 개인 지목 원문과 `@모두` 대상을 모두 다시 판정한다                                                                                                                                                                                         |
| 정해진 형식의 즉시 답([041](../041-situation-card-assistant/spec.md), [055](../055-one-time-share/spec.md)) | `situation-card/direct-situation-reply.ts`의 `fixedQuestionContext`에서 기존 `silent`로 끝낸다. 새 확인 카드도 만들지 않는다                                                                                                                                                                                                                                                            |
| `@모두` 답장                                                                                                | 끌 때 `closeRoomHandoffs`가 대상을 닫고 `validateAnswer`가 거부하는 지금 동작을 유지한다. 꺼 둔 동안 온 질문에는 대상이 없다. 다만 지금 `mcp/mcp.module.ts`의 `post`는 유료 입력 검사를 먼저 해, 닫힌 질문에도 검사 비용이 들고 막히면 방 안내가 남는다. `@모두` 답장이면 입력 검사 전에 `MessagesService.refuseByOrder`를 불러 같은 거부 응답으로 끝낸다. 게시 직전 판정은 그대로 둔다 |

- 열람 범위 변경에서 `revokeHiddenMentionAllHandoffs`는 커밋 뒤에 따로 실행된다. 그 사이 범위를 다시 넓히면 대상이 남을 수 있다. `PrivacySettingsService`의 범위 변경과 방 정책 변경 트랜잭션 안에서 닫고 본인 알림만 커밋 뒤에 보낸다(FR-005).
- 거부 응답에 새 코드나 문구를 넣지 않는다. 질문자의 다시 요청은 상대가 허용하지 않은 경우와 같은 경로로 끝내 061의 비교 시험을 통과시킨다.

## 웹 API

세션 인증을 쓰는 앱 내부 API다. 도구 목록이나 `/agent` REST에 넣지 않는다. 응답 스키마는 `packages/room-protocol`에 zod로 정의하고 `Cache-Control: no-store`로 보낸다.

- `GET /ai-inbox` → `{ items: [{ kind, room_id, room_name, message_id, sender_name, text, sent_at, expires_at, provider, state, answer_message_id? }], has_more }`. `kind`는 `mention_all`과 `mention`이다. `state`는 `available`, `waiting_proxy`, `handed_off`, `needs_review`, `answered` 중 하나다. 화면은 `waiting_proxy`와 `handed_off`를 '결과 확인 중'으로 묶는다. `expires_at`은 목록에서 사라질 시각이다.
- `POST /ai-inbox/:messageId/handoff` → 204. 지금 목록에서 맡길 수 있는 본인 질문이면 `handed_off_at`에 누른 시각을 적는다. 반복하면 시각만 바뀐다.
- `POST /ai-inbox/:messageId/dismiss` → 204. `available`이나 `handed_off`인 개인 지목이면 `dismissed_at`을 적는다. 이미 치운 질문도 24시간 안에는 204다.
- 두 `POST`는 기존 CSRF·Origin 검사와 계정 연결 검사를 거치고, 그 밖의 모든 경우는 같은 404다. 방에서 24시간이 지난 질문을 맡기면 기록만 되지 않는다.
- `GET`·`PUT /rooms/:roomId/ai-access` 응답에 본인용 `questions_from`(없으면 null)을 더한다. 방 화면이 이전 개인 지목의 맡기기 버튼을 숨기는 데 쓴다. 요청 형식은 그대로다.

`chat/ai-inbox.service.ts`가 연결과 방 접근이 유효한 방만 골라 아래를 조회한다. 통과한 방의 원문과 이름만 읽고 `isClosedQuestion`과 `filterForScope`를 거친다.

- **`@모두`**: 끝나지 않은 본인 대상을 조회한다. 방별 `listHandoffs`와 같은 자격 판정을 함수로 뽑아 함께 쓴다. 대상의 `grantId`, 연결 버전, 공급자, `canView`, 현재 범위를 확인한다. `room_members.joined_at` 전에 온 질문은 뺀다. `answered` 대상은 나갈 때 `closeRoomHandoffs`가 닫지 않기 때문이다. 10초 전환 타이머는 새 질문이 올 때만 시작하므로, 서버를 다시 시작한 뒤에도 전환되도록 조회 전에 이력 조회처럼 `sweepDue`를 부른다.
- **개인 지목**: 방 화면의 맡기기 버튼과 같은 조건(`authorKind`가 `human`, `mentions`에 본인, `mentionAll`이 거짓)으로 최근 24시간 메시지를 찾는다. `messages`의 `(room_id, created_at)` 인덱스를 쓴다. 답은 같은 방에서 `reply_to_id`가 이 질문이고 `user_id`가 본인인 `proxy`나 `agent` 메시지다. 이미 답한 질문의 두 번째 답에는 `reply_to_id`가 없지만 첫 답이 있으므로 판정은 같다. 고정 안내는 `system` 메시지라 답이 아니다.
- **개인 지목의 제한 순서**: 방 접근, 24시간, 방별 `questions_from`, `dismissed_at` 없음을 먼저 SQL 조건으로 거른다. 그다음 두 번 조회한다. 제한을 먼저 걸고 코드에서 거르면 답했거나 치운 최근 질문이 더 오래된 미답 질문을 밀어내므로 그렇게 하지 않는다.
  - 미답 질문은 연결된 답이 없다는 조건(`NOT EXISTS`)까지 SQL에 넣고 `created_at`, `id` 내림차순으로 101개를 읽어 100개를 보낸다. 101번째가 있을 때만 `has_more`가 참이다.
  - 최근 5분 안에 답이 연결된 질문은 답의 최신순으로 따로 100개까지 읽는다. 미답 100개와 `has_more`에 세지 않는다.
  - 개인 지목은 모든 열람 범위에서 보이므로 뒤이은 `isClosedQuestion`과 `filterForScope`는 재확인이며 결과 수를 줄이지 않는다.

상태 순서는 다음과 같다.

1. `@모두` 대상이 `closed`이거나 개인 지목에 `dismissed_at`이 있으면 뺀다. 답이나 보류가 있어도 같다
2. 답이 있으면 `answered`와 답의 ID. 개인 지목은 답의 `created_at`부터 5분과 질문 후 24시간 중 이른 때에 뺀다
3. 이 질문의 유효한 보류 글(`@모두`는 `bundleId`, 개인 지목은 `replyToId`)이 있으면 `needs_review`
4. `@모두` 대상이 `immediate`이면 `waiting_proxy`
5. `handed_off_at`이 지금 grant의 `created_at`보다 늦으면 `handed_off`, 아니면 `available`

## 화면

- `ReviewPage.tsx`의 제목을 '받은편지함'으로 바꾸고 `features/review/`에 '맡길 질문' 구역을 더한다. 경로 `/settings/agents/review`는 유지해 기존 링크를 살린다. `MemoryHome.tsx`의 이동 문구와 개수를 맞춘다. `needs_review`는 '확인할 것'과 겹치므로 개수에 한 번만 센다.
- 대화방(`RoomReview.tsx`)과 답장 확인 화면의 이동 버튼은 같은 경로에 `#pending`을 붙인다. 화면이 열리면 '확인할 것' 제목으로 스크롤하고 초점을 옮긴다. '내 AI' 첫 화면에서는 맨 위로 연다.
- `MentionHandoff.tsx`의 복사·앱 열기를 재사용한다. 방 말풍선용 여백과 "나를 멘션한 메시지예요" 안내만 속성으로 바꾼다. 앱 열기는 누른 동작에서 바로 하고 기록 요청은 `keepalive`로 따로 보내 기다리지 않는다. 방 화면의 맡기기도 두 종류 모두 같은 기록을 보낸다. 복사하는 요청은 지금처럼 두 종류가 같다.
- 개인 지목에만 '목록에서 치우기'를 둔다. 성공하면 항목을 지우고 초점을 상태 안내로 옮긴다. 실패하면 항목을 남기고 알린다.
- 공용 소켓의 `mention.all.handoff`와 연결 변경 알림을 받으면 다시 읽는다. 개인 지목, 보류, 치우기에는 본인 이벤트가 없으므로 FR-012의 10초 조회로 확인한다. 이벤트를 새로 만들지 않는다. 조회 키에 계정을 넣고 `gcTime: 0`으로 둔다.
- '종료됨'은 직전 목록에 있다가 빠진 항목의 자리 표시다. 직전 항목의 종료 시각만 비교하고 원문과 방 이름은 바로 버린다. 초점이 있던 항목이면 상태 안내로 초점을 옮긴다.
- 긴 질문은 세 줄까지 보이고 방에서 전체를 본다. 버튼의 접근 가능한 이름에는 방 이름과 질문 앞부분을 넣는다. 상태 변화는 구역의 `role="status"` 한 곳에서 알린다. 파랑과 초록 칩은 쓰지 않는다.
- 방 설정의 허용 스위치 아래에 "끄면 기다리던 질문은 끝나요. 다시 켜면 그때부터 온 질문만 받고, 이전 질문은 AI가 읽지도 않아요."를 둔다.

## 헌법 점검 (Constitution Check)

헌법 5.0.0과 대조했다.

| 원칙                | 결과 | 근거                                                                                                                      |
| ------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------- |
| I·II                | Pass | 서버가 `resolveScope`, `filterForScope`, 새 `isClosedQuestion`으로 거른다. 공개 단계, 숨긴 값, 만료 규칙은 그대로다       |
| III                 | Pass | 맡기기는 주인이 누르며 외부 행동을 실행하지 않는다                                                                        |
| IV                  | Pass | 답변자 표시와 답할 수 있는 근거를 바꾸지 않는다                                                                           |
| V                   | Pass | 앱에 넘기는 요청에 원문을 넣지 않는다. 방마다 권한을 확인하고 목록을 AI에 주지 않는다                                     |
| VI                  | Pass | 발언 횟수와 주인당 한 답을 유지한다                                                                                       |
| VII                 | Pass | AI의 읽기, 게시, 보류, 거부는 기존 감사에 남는다. 새 AI 입출력 경로가 없다                                                |
| VIII                | Pass | 원문 사본이 없다. 표 두 개의 열마다 근거와 삭제 시점을 정했다                                                             |
| IX·X·XI             | Pass | 외부 전송과 새 로그 필드가 없다. 세션·CSRF 검사와 TLS를 유지한다. privacy-guard를 바꾸므로 구현 PR에 보안 점검표를 넣는다 |
| XII                 | Pass | 허용과 차단을 모두 다루는 순수 함수 시험과 MCP·REST 통합 시험을 둔다                                                      |
| XIII                | Pass | 공급자별 분기와 새 의존성이 없다. 도구 계약을 바꾸지 않는다                                                               |
| XIV                 | Pass | 기존 3탭과 038 부품을 쓴다. 390px, 320px, 200% 확대, 키보드, 화면 읽기를 수용 기준에 넣었다                               |
| XV                  | Pass | 활성 연결과 방별 명시 허용만 근거로 쓴다. 끊기면 읽기 전용 안내를 보인다. 심사 예외를 넓히지 않는다                       |
| 기술 제약·명세 절차 | Pass | 기존 스택과 `apps/web`만 쓴다. 명세를 먼저 병합하고 구현한다                                                              |

## 전달과 되돌리기

각 PR은 따로 배포해도 안전하다. 다음 PR이 없어도 앞 PR의 동작이 완결된다.

1. **서버 PR 1, 이전 질문 차단**: `ai_question_starts`, 판정 함수, 읽기·답장 경로, 범위 변경, `questions_from` 응답과 시험(FR-001~005). 화면이 그대로여도 서버가 막는다. 이전 질문의 맡기기 버튼은 PR 3까지 남지만 눌러도 AI가 읽거나 답할 수 없다. `privacy` 라벨과 보안 검토가 필요하다.
2. **서버 PR 2, 목록과 맡기기**: `ai_inbox_marks`, 웹 API 세 개와 시험. PR 1 뒤에 병합한다. 화면이 부르기 전에는 쓰이지 않고 기존 응답을 바꾸지 않는다. `privacy` 라벨이 필요하다.
3. **화면 PR**: 받은편지함, 방 화면과 설정 안내, 접근성 시험. PR 2를 배포한 뒤 병합한다. 맡기기 기록이 실패해도 방의 기존 맡기기는 그대로 된다.

PR 1을 배포하며 이전 서버와 함께 도는 동안 이전 서버에서 끈 방에는 시각이 기록되지 않는다. 모든 서버를 바꾼 뒤 SC-002를 확인한다. 어느 PR을 되돌려도 추가한 표는 읽지 않으므로 그대로 둔다. PR 1만 되돌리면 이전 질문이 다시 열리므로 PR 2와 PR 3도 함께 되돌린다.

예상 규모는 시험을 빼고 서버 PR 1이 200줄, 서버 PR 2가 300줄, 화면 PR이 400줄 안팎이다. 시험은 그보다 많다.

## 검토한 다른 방법

- **받은편지함 항목 테이블**: 원문이나 상태가 두 곳에 남고 권한 회수 때 맞춰야 해 쓰지 않는다. 주인이 누른 시각만 저장한다.
- **맡기기를 화면에서만 기억**: AI 앱에 다녀오며 웹뷰가 다시 열리면 사라져 같은 질문을 두 번 맡기기 쉽다.
- **`@모두` 대상에 열을 더하고 개인 지목은 따로 저장**: 저장 위치와 삭제가 둘로 나뉘어 한 표로 합친다.
- **치우기 없이 24시간 보이기**: 직접 답한 질문과 인사가 하루 동안 쌓여 맡길 질문을 가린다.
- **켜기 전 메시지를 모두 숨김**: 결정은 질문에 관한 것이고, 방 전체 읽기에 동의한 주인의 일반 대화까지 막는다.

## 복잡성 기록 (Complexity Tracking)

예외 없음.
