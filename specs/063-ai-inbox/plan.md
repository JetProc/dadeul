# 구현 계획 — 받은편지함과 질문 시작 시각

**Branch**: `docs/spec-063-ai-inbox` | **Date**: 2027-01-01 | **Spec**: [명세](./spec.md)

## 요약

서버에 시각 열 두 개와 본인 전용 웹 API 두 개를 더하고 기존 052 화면에 구역 하나를 넣는다. 질문 시작 시각은 모든 AI 읽기·답장 경로가 같은 판정 함수로 확인한다. MCP 도구, 공개 REST 경로, 소켓 이벤트 형식은 바꾸지 않는다.

## 기술 환경 (Technical Context)

NestJS 12, Prisma 7, PostgreSQL, React, TanStack Query, Tailwind CSS v4, Vitest를 그대로 쓴다. 새 의존성은 없다.

## 저장

추가만 하는 마이그레이션 하나를 둔다. 기존 행은 모두 null이고 채워 넣지 않는다.

| 열                                             | 근거           | 삭제                                                                       |
| ---------------------------------------------- | -------------- | -------------------------------------------------------------------------- |
| `room_members.ai_questions_from` (nullable)    | FR-001, FR-002 | 구성원 행과 함께 삭제(나가기, 방·계정 삭제)                                |
| `mention_all_targets.handed_off_at` (nullable) | FR-010         | `MentionAllRequest`와 함께 전송 5분 뒤 또는 원문·방·계정 삭제 때 연쇄 삭제 |

- `AgentRoomBinding`은 끌 때 삭제되므로 끈 이력을 담을 수 없다. `createdAt`만으로는 처음 켠 방과 다시 켠 방을 구별하지 못해 첫 연결의 이전 대화 읽기와 심사용 방의 준비된 메시지까지 막는다. 그래서 구성원 행에 시각 하나를 둔다.
- 끄기는 바인딩이 있었을 때만 열에 끈 시각을 적는다. 켜기는 열이 비어 있지 않고 활성 바인딩이 없을 때만 켠 시각으로 바꾼다. 둘 다 `RoomsService.setAiAccess`의 방 잠금 트랜잭션에서 한다. `link.service.ts`의 방 한정 링크 claim도 바인딩을 만들므로 같은 함수를 호출한다. 일반 메시지와 `@모두` 저장이 같은 방 잠금을 쓰므로 순서가 정해진다.
- `Message.createdAt`과 같은 시계로 시각을 정한다. 구현에서 DB 기본값과 `CLOCK` 중 어느 쪽인지 시험으로 고정한다. 질문의 `createdAt`이 시작 시각과 같으면 이전 질문으로 본다.

## 이전 질문을 막는 위치

`packages/privacy-guard/src/scope.ts`에 `isClosedQuestion(message, owner, questionsFrom)`과 이를 쓰는 필터를 더한다. 사람이 쓴 메시지이고, 주인을 지목했거나 `mentionAll`이며, 시작 시각 이전이면 참이다. 시작 시각이 null이면 항상 거짓이다. `filterForScope`의 의미는 바꾸지 않는다. `privacy/output-context.ts`가 이를 다른 방 내용 검사에 쓰므로 이전 질문이 검사에서 빠지면 안 된다.

| 경로                                                                                                        | 적용                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `room.read`, `GET /agent/rooms/:roomId/messages`                                                            | `privacy/agent-room-reader.ts`에서 `filterForScope` 다음에 적용한다. 쪽 이동 값은 필터 전 창에서 구하는 지금 방식을 유지한다                                                   |
| `GET /agent/events`                                                                                         | `mcp/agent-rest.controller.ts`의 조회와 전달 직전 재검사 두 곳에 적용한다. 커서 형식은 그대로 둔다. 대기 중 바인딩이 바뀌면 기존 검사가 끝낸다                                 |
| 임시 읽기 연결의 요약                                                                                       | `pairing/readonly.service.ts`에서 개수를 자르기 전에 적용한다                                                                                                                  |
| `room.post`, `POST /agent/rooms/:roomId/messages`의 개인 지목 답장                                          | `mcp/mcp.module.ts`에서 원문을 찾을 때 유료 검사보다 먼저 null로 끝낸다. 기존 계약대로 MCP는 `not_found`, REST는 404다                                                         |
| `POST /agent/rooms/:roomId/reply-intents`                                                                   | `mcp/mention-reply.service.ts`의 `access`에서 `not_found`로 끝낸다. 껐다 켜기 전에 준비한 값은 바인딩이 달라 이미 거부된다                                                     |
| 게시 직전, 질문자의 다시 요청, `request.create`의 근거 메시지                                               | 방 잠금 안의 `MessagesService.checkOrder`에서 `replyToId` 원문을 다시 판정하고 기존 `connection_changed` 거부를 쓴다. `humanApproved`는 046 FR-010대로 제외한다                |
| 보류 저장                                                                                                   | `MessagesService.hold`는 연결과 방 접근만 다시 확인한다. 검사하는 사이 껐다 켜면 닫힌 질문의 보류 글이 남을 수 있다. 저장 직전에 개인 지목과 `@모두` 대상을 모두 다시 판정한다 |
| 정해진 형식의 즉시 답([041](../041-situation-card-assistant/spec.md), [055](../055-one-time-share/spec.md)) | `situation-card/direct-situation-reply.ts`의 `fixedQuestionContext`에서 기존 `silent`로 끝낸다                                                                                 |
| `@모두` 답장                                                                                                | 끌 때 `closeRoomHandoffs`가 대상을 닫고 `validateAnswer`가 거부하는 지금 동작을 유지한다. 꺼 둔 동안 온 질문에는 대상이 없다                                                   |

- 열람 범위 변경에서 `revokeHiddenMentionAllHandoffs`는 커밋 뒤에 따로 실행된다. 그 사이 범위를 다시 넓히면 대상이 남을 수 있다. `PrivacySettingsService`의 범위 변경과 방 정책 변경 트랜잭션 안에서 닫고 본인 알림만 커밋 뒤에 보낸다(FR-005).
- 거부 응답에 새 코드나 문구를 넣지 않는다. 질문자의 다시 요청은 상대가 허용하지 않은 경우와 같은 경로로 끝내 061의 비교 시험을 통과시킨다.

## 웹 API

세션 인증을 쓰는 앱 내부 API다. 도구 목록이나 `/agent` REST에 넣지 않는다. 응답 스키마는 `packages/room-protocol`에 zod로 정의하고 `Cache-Control: no-store`로 보낸다.

- `GET /mention-all/inbox` → `{ items: [{ room_id, room_name, message_id, sender_name, text, sent_at, expires_at, provider, state, answer_message_id? }] }`. `state`는 `available`, `waiting_proxy`, `handed_off`, `needs_review`, `answered` 중 하나다. 화면은 가운데 둘을 '결과 확인 중'으로 묶는다.
- `POST /mention-all/inbox/:messageId/handoff` → 204. 기존 CSRF·Origin 검사와 계정 연결 검사를 거친다. 본인 대상이고 지금 맡길 수 있을 때 `handed_off_at`이 비어 있으면 채운다. 반복해도 같다. 그 밖의 모든 경우는 같은 404다.
- `GET`·`PUT /rooms/:roomId/ai-access` 응답에 본인용 `questions_from`(없으면 null)을 더한다. 방 화면이 이전 개인 지목의 맡기기 버튼을 숨기는 데 쓴다. 요청 형식은 그대로다.

`MentionAllService`가 끝나지 않은 본인 대상만 조회한다. 방별 `listHandoffs`와 같은 자격 판정을 함수로 뽑아 함께 쓴다. 대상의 `grantId`, 연결 버전, 공급자, `canView`, 현재 범위를 확인하고 통과한 방의 원문과 이름만 읽는다. 상태 순서는 다음과 같다.

1. `answered`이면 `answered`와 `answeredMessageId`
2. `closed`이면 목록에서 뺀다
3. 같은 주인·방·`bundleId`의 유효한 보류 글이 있으면 `needs_review`
4. `immediate`이면 `waiting_proxy`
5. `handoff`이고 `handed_off_at`이 있으면 `handed_off`, 없으면 `available`

## 화면

- `ReviewPage.tsx`의 제목을 '받은편지함'으로 바꾸고 `features/review/`에 '맡길 질문' 구역을 더한다. 경로 `/settings/agents/review`는 유지해 기존 링크를 살린다. `MemoryHome.tsx`의 이동 문구와 개수를 맞춘다. `needs_review`는 '확인할 것'과 겹치므로 개수에 한 번만 센다.
- `MentionHandoff.tsx`의 복사·앱 열기를 재사용한다. 방 말풍선용 여백과 "나를 멘션한 메시지예요" 안내만 속성으로 바꾼다. 앱 열기는 누른 동작에서 바로 하고 기록 요청은 `keepalive`로 따로 보내 기다리지 않는다. 방 화면의 `@모두` 맡기기도 같은 기록을 보낸다.
- 공용 소켓의 `mention.all.handoff`와 연결 변경 알림을 받으면 다시 읽는다. 보류에는 이벤트가 없으므로 FR-012의 10초 조회로 확인한다. 이벤트를 새로 만들지 않는다. 조회 키에 계정을 넣고 `gcTime: 0`으로 둔다.
- '종료됨'은 직전 목록에 있다가 빠진 항목의 자리 표시다. 직전 항목의 종료 시각만 비교하고 원문과 방 이름은 바로 버린다. 초점이 있던 항목이면 상태 안내로 초점을 옮긴다.
- 긴 질문은 세 줄까지 보이고 방에서 전체를 본다. 버튼의 접근 가능한 이름에는 방 이름과 질문 앞부분을 넣는다. 상태 변화는 구역의 `role="status"` 한 곳에서 알린다. 파랑과 초록 칩은 쓰지 않는다.
- 방 설정의 허용 스위치 아래에 "끄면 기다리던 질문은 끝나요. 다시 켜면 그때부터 온 질문만 받아요."를 둔다.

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
| VIII                | Pass | 원문 사본이 없다. 시각 두 개의 근거와 삭제 시점을 정했다                                                                  |
| IX·X·XI             | Pass | 외부 전송과 새 로그 필드가 없다. 세션·CSRF 검사와 TLS를 유지한다. privacy-guard를 바꾸므로 구현 PR에 보안 점검표를 넣는다 |
| XII                 | Pass | 허용과 차단을 모두 다루는 순수 함수 시험과 MCP·REST 통합 시험을 둔다                                                      |
| XIII                | Pass | 공급자별 분기와 새 의존성이 없다. 도구 계약을 바꾸지 않는다                                                               |
| XIV                 | Pass | 기존 3탭과 038 부품을 쓴다. 390px, 200% 확대, 키보드, 화면 읽기를 수용 기준에 넣었다                                      |
| XV                  | Pass | 활성 연결과 방별 명시 허용만 근거로 쓴다. 끊기면 읽기 전용 안내를 보인다. 심사 예외를 넓히지 않는다                       |
| 기술 제약·명세 절차 | Pass | 기존 스택과 `apps/web`만 쓴다. 명세를 먼저 병합하고 구현한다                                                              |

## 전달과 되돌리기

1. **서버 PR**: 마이그레이션, 판정 함수, 읽기·답장 경로, 웹 API와 시험. 이 PR만 배포해도 FR-001~005가 지켜진다. `privacy` 라벨과 보안 검토가 필요하다.
2. **웹 PR**: 받은편지함, 방 화면과 설정 안내, 접근성 시험. 서버 배포 뒤 병합한다.

이전 서버와 함께 도는 동안 이전 서버에서 끈 방에는 시각이 기록되지 않는다. 모든 서버를 바꾼 뒤 SC-002를 확인한다. 이전 버전으로 되돌려도 추가한 열은 읽지 않으므로 그대로 둔다.

예상 규모는 시험을 빼고 서버 300줄, 웹 300줄 안팎이다. 시험은 그보다 많다.

## 검토한 다른 방법

- **받은편지함 전용 테이블**: 원문이나 상태가 두 곳에 남고 권한 회수 때 맞춰야 해 쓰지 않는다.
- **맡기기를 화면에서만 기억**: AI 앱에 다녀오며 웹뷰가 다시 열리면 사라져 같은 질문을 두 번 맡기기 쉽다. 5분 뒤 지워지는 시각 하나를 저장한다.
- **켜기 전 메시지를 모두 숨김**: 결정은 질문에 관한 것이고, 방 전체 읽기에 동의한 주인의 일반 대화까지 막는다.

## 복잡성 기록 (Complexity Tracking)

예외 없음.
