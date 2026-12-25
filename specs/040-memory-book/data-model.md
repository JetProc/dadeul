# 데이터 모델 — 040 내 AI 기억장

**Input**: [spec.md](./spec.md), [plan.md](./plan.md)

이 문서는 저장 구조와 서버 계산·보호 규칙을 정한다. 컬럼 이름은 구현에서 마이그레이션·Prisma 모델에 그대로 쓰고 바꿀 때는 이 문서와 `spec.md`의 개인정보 영향을 함께 고친다.

## 1. 기존 저장과의 관계

| 기존 저장                                                                                       | 역할                                                | 이 명세의 사용                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DelegationCard` (014)                                                                          | 주인·방별 공개 부분·비공개 부분·만료 시각           | 구조 변경 없음. 원래 방과 현재 공개 부분만 투영 원천으로 읽고 비공개 부분은 쓰지 않는다                                                                                             |
| `RoomPrivacySetting` (004·010)                                                                  | 방별 공개 단계·열람 범위·동의                       | `levels`에 새 기억 분야 `favorites`·`dates`·`errands`·`contact`·`health`를 각각 `none`/`shared`, 기본 `none`으로 확장한다. 기존 time·location·budget·food 수준 유지                 |
| `AgentAuditEntry` (018)                                                                         | 방·주인별 에이전트 입출력 감사                      | 변경 없음. 기억장 감사는 방과 무관한 주인 데이터이므로 별도 `memory_audit_entry`에 ID·행동·결과만 남긴다                                                                            |
| 037 상시 규칙·권한                                                                              | 방·구성원·주제·행동·공개 필드·기한이 있는 자동 권한 | `decision_rule.permission_ref`가 가리키는 037 권한 기록으로 구현한다. 첫 위임·반복·행동 선택·질문 제한은 037 그대로                                                                 |
| `Message` (003)                                                                                 | 방 메시지                                           | 후보 원본 참조용 `version Int @default(1)`을 추가한다. 편집 기능이 생기면 증가하고 삭제되면 FK cascade로 후보·억제 표시를 정리한다                                                  |
| #192 내 사정 카드 (PR [#195](https://github.com/JetProc/dadeul/pull/195) 진행 중, 번호 재정 중) | 주인이 AI 없이도 적는 사정 카드                     | PR #195의 사정 카드 명세와 `memory_item`·`decision_rule`을 서로 맞춘다. 번호 확정 전에는 PR 링크를 쓰고, 확정 뒤 최종 경로·이름·소유를 맞춰 같은 사실을 두 테이블에 저장하지 않는다 |

<!-- 046 대체: 헌법 v3.0.0 및 specs/046-personal-ai-gate/spec.md에 따라 사정 카드·기억장은 연결된 개인 AI를 돕는 맥락 저장소로만 유지하며, 카드·기억장만으로 미연결 온보딩 게이트를 통과하거나 자동 대리 답변을 수행하지 않는다. -->

## 2. `memory_item`

주인의 확인된 기억 사실 한 건. 후보 문장은 여기 저장하지 않는다.

| 컬럼           | 타입            | 제약·기본값                                                                      | 의미·근거                                                                                                                                                             | 삭제 시점             |
| -------------- | --------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `id`           | `String` (cuid) | PK                                                                               | 기억 식별자. FR-004·FR-016                                                                                                                                            | 행 삭제 시            |
| `owner_id`     | `String`        | FK `User.id`, onDelete Cascade, 인덱스                                           | 주인                                                                                                                                                                  | 계정 삭제 시          |
| `category`     | `String` enum   | 8개 허용 값                                                                      | `schedule` `food` `favorites` `dates` `errands` `places` `contact` `health`. FR-001. `health`는 값과 enum만 남기고 새 저장·수정을 거부한다(FR-019)                    | 행 삭제 시            |
| `public_field` | `String` enum   | `time` `location` `food` `favorites` `dates` `errands` `contact` `health` `none` | 방별 공개 단계와 교집합할 필드. 분류 불가·손상은 `none`으로 닫아 방 공유 제외. FR-014                                                                                 | 행 삭제 시            |
| `field_level`  | `String` enum   | `availability` `details` `station` `preferences` `shared` `none`                 | 항목이 요구하는 최소 공개 수준. 시간 `availability`/`details`, 장소 `station`, 음식 `preferences`, 새 분야 `shared`. 값이 방 단계보다 높거나 분리 불가면 제외. FR-014 | 행 삭제 시            |
| `content`      | `String`        | 서버 zod 상한(예: 200자)                                                         | 쉬운 문장 내용. 로그·감사에 복사하지 않는다                                                                                                                           | 지우기·계정 삭제 즉시 |
| `source`       | `String` enum   | `manual` `conversation` `assistant` `situation`                                  | 출처 꼬리표. `manual`·`situation`→`내가 적음`, `conversation`→`대화에서 알게 됨, 확인함`, `assistant`→`연결한 비서가 알려 줌`                                         | 행 삭제 시            |
| `source_ref`   | `Json?`         |                                                                                  | 위임 카드 원천 방·필드·버전, 원본 메시지 ID·버전, 사정 카드 ID 참조. 원문 사본 없음                                                                                   | 행 삭제 시            |
| `owner_edited` | `Boolean`       | 기본 `false`                                                                     | 주인이 직접 고치거나 만들었는지. `card.update` 덮어쓰기 차단                                                                                                          | 행 삭제 시            |
| `version`      | `Int`           | 기본 1                                                                           | 낙관적 동시성·확인 카드 버전                                                                                                                                          | 행 삭제 시            |
| `created_at`   | `DateTime`      | 기본 now                                                                         | 감사·정렬                                                                                                                                                             | 행 삭제 시            |
| `updated_at`   | `DateTime`      | `@updatedAt`                                                                     | 최근 활동·수정                                                                                                                                                        | 행 삭제 시            |

- 확인 상태는 별도로 두지 않는다. `memory_item`은 확인된 사실만 담고 대화 후보는 `memory_candidate`, 카드 충돌 후보는 `memory_card_candidate`에 둔다.
- 공개 의도는 `visibility` enum(`owner_only` 기본, `room`, `all_rooms`)과 `visibility_room_id`(nullable, FK `Room.id` onDelete SetNull)로 명시 저장한다. 제약: `owner_only`·`all_rooms`는 `visibility_room_id = null`, `room`은 반드시 값이 있고 구성원인 방이어야 한다. 손상 값·방 누락·비구성원 방은 `owner_only`로 닫는다.
- 2026-12-25 확인: 지금 테이블에는 `visibility_room_id`가 없다. FR-020 구현의 마이그레이션에서 더하고, 기존 행은 모두 `owner_only`이므로 값은 비워 둔다. 공유할 때 `public_field`와 `field_level`을 FR-020의 표대로 서버가 정한다.
- `room`은 지정한 한 방에만 적용한다. 주인이 방을 나가거나 방이 삭제되면 서버 트랜잭션에서 그 항목들을 `owner_only`로 바꾸고 `visibility_room_id`를 비운다. 재가입해도 자동 복원하지 않는다.
- `all_rooms`는 저장 당시 방 목록을 복사하지 않고 매 읽기 현재 구성원 자격으로 판정한다. 방이 없으면 가시 방 0개(나만)다. 공개 의도는 037 자동 권한과 무관하며 새 방·새 구성원에게 실행 동의를 승계하지 않는다.
- 위임 카드 투영 항목을 주인이 고치면 `owner_edited = true`, `source = manual`인 행을 저장하거나 갱신하고 `card_field_override`를 `replaced`로 둔다. 숨기거나 지우면 원본 내용 없이 각각 `hidden`/`deleted` 표시만 남긴다. 주인이 만든 항목을 지우면 행을 즉시 삭제한다.
- 같은 안정된 키(`owner_id + card에서 온 room_id + source_field`)로 다른 카드 값이 도착하면 주인 수정·숨김·삭제를 덮어쓰지 않고 `memory_card_candidate`에 카드 참조만 만든다. 후보 수락은 현재 카드 공개 값으로 주인 항목을 대체하고, 이후 다른 카드 값은 다시 후보로만 만든다.
- 지우기: 트랜잭션에서 행을 삭제한다. soft delete·tombstone·휴지통을 두지 않는다. 카드 투영 억제 표시는 내용 없는 원천 키만 남긴다. FR-006·FR-016.

## 3. `memory_candidate`·`memory_card_candidate`와 거절 표시

대화 후보와 카드 충돌 후보는 출처·검증·저장 경로가 다르다. 대화 후보만 사람 메시지 FK를 요구한다. 어느 쪽도 확인 전 값·문장 사본을 저장하지 않는다.

### `memory_candidate` (대화 후보, 사람 메시지 경로)

| 컬럼                     | 타입            | 제약·기본값                     | 의미                                                               |
| ------------------------ | --------------- | ------------------------------- | ------------------------------------------------------------------ |
| `id`                     | `String` (cuid) | PK                              | 후보 ID                                                            |
| `owner_id`               | `String`        | FK `User.id` Cascade, 인덱스    | 주인. 후보 내용은 이 주인만 조회                                   |
| `room_id`                | `String`        | FK `Room.id` Cascade            | 원본 메시지 방                                                     |
| `category`               | `String` enum   | 8개 허용 값                     | 제안 카테고리                                                      |
| `source_message_id`      | `String`        | FK `Message.id` Cascade, 인덱스 | 주인 본인이 보낸 사람 메시지 참조                                  |
| `source_message_version` | `Int`           |                                 | 생성 시 원본 `Message.version` 스냅숏. 조회·결정 때 현재 값과 비교 |
| `expires_at`             | `DateTime`      | 인덱스                          | 생성 7일 또는 그 이전                                              |
| `created_at`             | `DateTime`      | 기본 now                        | 감사·정렬                                                          |

- 생성 조건: 원본 메시지가 주인 본인의 `author_kind = human` 메시지이고 인용·전달·AI 문장이 아니며, 주인이 그 방 구성원이고 읽기 권한이 있어야 한다. 타인 발화·인용·AI 문장은 후보로 만들지 않는다(FR-013).
- 조회와 `기억해` 결정 시 잠금 아래 원본 메시지 존재·`author_id = owner_id`·`author_kind = human`·인용 아님·현재 구성원·`resolveScope` 읽기 권한·`version` 일치·`expires_at` 미경과를 다시 검사한다. 하나라도 어긋나면 후보를 삭제하고 저장을 거부한다.
- `기억해`: 통과하면 `memory_item`을 한 번만 생성(기본 `owner_only`, `source = conversation`, `public_field`/`field_level` 분류)하고 후보를 삭제한다.
- `이번만`: 후보만 삭제하고 저장 없음. `틀렸어`: 후보를 삭제하고 `memory_candidate_suppression`에 원문 없는 표시를 만든다.
- 만료 정리 작업은 7일 지난 후보를 삭제한다. 원본 메시지 삭제·방 삭제 시 cascade로 후보가 사라진다.

### `memory_candidate_suppression`

`id`, `owner_id`, `room_id`, `source_message_id`, `source_message_version`, `expires_at`(생성 30일), `created_at`만 저장한다. 문장·카테고리·추출 결과는 저장하지 않는다. 같은 메시지·버전의 후보 재생성을 막고 버전이 바뀌거나 30일이 지나면 만료 삭제된다.

### `memory_card_candidate` (카드 충돌 후보, 별도 카드 참조 경로)

| 컬럼                  | 타입            | 제약·기본값                                              | 의미                                                                    |
| --------------------- | --------------- | -------------------------------------------------------- | ----------------------------------------------------------------------- |
| `id`                  | `String` (cuid) | PK                                                       | 카드 충돌 후보 ID                                                       |
| `owner_id`            | `String`        | FK `User.id` Cascade, 인덱스                             | 주인                                                                    |
| `room_id`             | `String`        | FK `Room.id` Cascade, 인덱스                             | 카드의 원래 방. 카드 투영 제한과 같은 방                                |
| `category`            | `String` enum   | 8개 허용 값                                              | 제안 카테고리                                                           |
| `source_field`        | `String` enum   | `availability` `food` `origin` `budget` `standing_rules` | `card_field_override`와 같은 안정된 원천 필드 키                        |
| `source_card_version` | `DateTime`      |                                                          | 생성 시 `DelegationCard.updated_at` 스냅숏. 조회·결정 때 현재 값과 비교 |
| `expires_at`          | `DateTime`      | 인덱스                                                   | 생성 7일과 카드 만료 중 이른 시각                                       |
| `created_at`          | `DateTime`      | 기본 now                                                 | 감사·정렬                                                               |

- 생성: `card.update`가 주인 수정·숨김·삭제가 있는 같은 안정된 키에 다른 값을 보낼 때 사람 메시지 없이 1건을 만든다. 제안 값은 저장하지 않고 주인·원래 방·원천 필드·카드 버전 참조만 둔다.
- 조회와 `수락`·`거절` 결정 시 잠금 아래 현재 카드 존재·`isCardExpired` 아님·현재 공개 부분에 그 필드가 있음·`source_card_version` 일치·주인이 아직 방 구성원·현재 공개 단계·`card_field_override`의 숨김/삭제 아님·버전 일치를 다시 검사한다. 하나라도 어긋나면 후보를 삭제하고 수락을 0건으로 거부한다.
- `수락`(`accept`): 통과하면 현재 공개 카드 값으로 원래 주인 수정 항목을 대체하고 `card_field_override`를 `replaced`로 유지한다. 값 사본은 수락 뒤에만 기억 항목에 저장한다. `거절`(`dismiss`): 후보만 삭제하고 저장 없음.
- 카드 교체·만료·공개 단계 축소·주인 숨김·삭제·방 퇴장·방 삭제 시 후보를 삭제한다. 같은 카드 버전으로 다시 만들지 않는다.

## 4. `card_field_override`

위임 카드 투영에 대한 주인 선택을 내용 없이 원래 방·원천 필드 안정된 키로 저장한다. 문장 기반 키를 쓰지 않는다.

| 컬럼                      | 타입            | 제약·기본값                                              | 의미                                                   |
| ------------------------- | --------------- | -------------------------------------------------------- | ------------------------------------------------------ |
| `id`                      | `String` (cuid) | PK                                                       | 조정 ID                                                |
| `owner_id`                | `String`        | FK `User.id` Cascade                                     | 주인                                                   |
| `room_id`                 | `String`        | FK `Room.id` Cascade, 인덱스                             | 카드의 원래 방. 이 방 밖에서는 카드 투영을 쓰지 않는다 |
| `source_field`            | `String` enum   | `availability` `food` `origin` `budget` `standing_rules` | 카드 스키마의 안정된 필드 키. 값 변경과 무관           |
| `override_kind`           | `String` enum   | `hidden` `deleted` `replaced`                            | 숨김·삭제·주인 내용으로 대체                           |
| `replacement_item_id`     | `String?`       | FK `memory_item.id` SetNull                              | `replaced`일 때 주인 기억 항목                         |
| `version`                 | `Int`           | 기본 1                                                   | 동시성                                                 |
| `created_at`/`updated_at` | `DateTime`      |                                                          | 시각                                                   |

- 유일 제약: `(owner_id, room_id, source_field)`.
- 카드 투영은 `isCardExpired`, 현재 공개 단계의 공개 부분, 원래 방만 읽고 같은 키의 조정을 적용한다. 카드 교체·공개 단계 축소·만료·B 방 전환·늦은 A 응답에도 조정이 유지되며 B 방에는 A 카드 필드가 0건이다.
- `hidden`/`deleted`는 원본 카드 필드를 원래 방에서도 억제한다. `deleted`는 주인 기억 항목을 즉시 삭제하고 내용 없는 이 표시만 남긴다. `replaced`는 주인 항목의 공개 의도·방별 필드 제한을 따르고 원본 카드 필드는 숨긴다.
- 카드 필드는 공개 필드 수준(`time`/`location`/`food`)으로 매핑하고 현재 방 공개 단계와 교집합한다. `budget`은 2차 전까지 기억장 카테고리에 노출하지 않는다.
- 같은 안정된 키에 다른 카드 값이 오면 조정을 덮어쓰지 않고 `memory_card_candidate`에 카드 참조만 남긴다. 주인이 수락하기 전에는 새 값 사본을 저장하지 않는다.

## 5. `decision_rule`

주인이 "대신 정하는 것" 한 줄. 직접 규칙, 위임 카드 상시 규칙, 037 상시 규칙, #192 내 사정 카드 규칙을 통합 표시한다.

| 컬럼                                   | 타입            | 제약·기본값                                                 | 의미·근거                                                                                              | 삭제 시점                                     |
| -------------------------------------- | --------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `id`                                   | `String` (cuid) | PK                                                          | 규칙 식별자                                                                                            | 행 삭제 시                                    |
| `owner_id`                             | `String`        | FK `User.id` Cascade, 인덱스                                | 주인                                                                                                   | 계정 삭제 시                                  |
| `category`                             | `String` enum   | 8개 허용 값                                                 | 기억장 카테고리                                                                                        | 행 삭제 시                                    |
| `topic_label`                          | `String`        | 120자 이내                                                  | 주인이 보는 쉬운 주제(예: `저녁 메뉴 투표`). 주인 전용이며 AI·로그에 보내지 않는다                     | 행 삭제 시                                    |
| `action`                               | `String` enum   | `vote` `post` `share_public` `ask` `other_room_only`        | 037 허용 행동과 내부 비권한 표시. 자동 권한은 앞 세 개만 허용                                          | 행 삭제 시                                    |
| `level`                                | `String` enum   | 기본 `ask_first`                                            | `auto` `ask_first` `never`                                                                             | 행 삭제 시                                    |
| `room_scope`                           | `String` enum   | `room` `all_rooms`                                          | 어느 방에서 적용하는지. `auto`+`all_rooms`는 방별 037 권한을 따로 만든다                               | 행 삭제 시                                    |
| `room_id`                              | `String?`       | FK `Room.id` SetNull                                        | `room_scope = room`일 때 대상 방. 방 삭제·퇴장 시 규칙 비활성                                          | 방 삭제 시 null/비활성                        |
| `valid_until`                          | `DateTime?`     | 인덱스                                                      | `auto`는 필수이며 주인이 직접 고른 장래 시각. 최종 미리보기의 제안 기한과 확인 요청 기한이 같아야 한다 | 만료 시 실행·집계 제외, 정리 시 삭제          |
| `source`                               | `String` enum   | `manual` `delegation_card` `standing_rule` `situation_card` | 통합 표시 출처                                                                                         | 행 삭제 시                                    |
| `source_ref`                           | `Json?`         |                                                             | 카드 원천 방·필드·버전, 037 권한 ID, 사정 카드 ID 참조. 원문 사본 없음                                 | 행 삭제 시                                    |
| `permission_ref`                       | `String?`       | FK(037 권한 기록)                                           | 037 자동 권한 연결                                                                                     | 철회·만료·삭제 시 null/비활성                 |
| `status`                               | `String` enum   | 기본 `active`, 인덱스                                       | `active` `expired` `revoked`                                                                           | 철회 시 `revoked`; 만료 후 정리 작업에서 삭제 |
| `version`                              | `Int`           | 기본 1                                                      | 동시성·확인 카드 버전                                                                                  | 행 삭제 시                                    |
| `created_at`/`updated_at`/`revoked_at` | `DateTime`      |                                                             | 시각                                                                                                   | 행 삭제 시                                    |

### 037 권한 연결과 단계 규칙

- 037 권한 기록(구현 시 정의): `owner_id`, `room_id`, `topic`, `kind`(`one_time`|`repeated`), `actions` `{ vote, post, share_public }` **각각 기본 false**, `public_fields`, `member_ids` 스냅숏, `valid_until`, `card_expires_at`, `consumed_at`, `revoked_at`, `version`. 첫 위임은 `one_time` 한 건으로 완료 즉시 `consumed_at`을 채워 소진한다. 반복 설정은 별도 확인 카드에서 매번 빈 기한으로 시작하며 여러 권한이 필요한 행동은 모든 필요한 action이 true여야 한다.
- 통합 표시는 `owner_id + category + source_key + topic_key`로 중복을 합친다. `source_key`는 `manual`, `card:{room_id}:{source_field}`, `permission:{permission_id}`, `situation:{item_id}` 형태다.
- `auto`는 037 허용 목록(`vote`, `post`, `share_public`), 확인 카드, 기한, 구성원 스냅숏, 첫 위임·복합 행동 규칙을 모두 통과해야 한다. 외부 행동은 서버가 `forbidden_auto_action`으로 거부한다.
- `auto`에서 `ask_first`·`never`로 바꾸거나 `never`로 바꾸는 것은 즉시 반영하고 관련 대기 작업을 취소한다. `auto`로 넓히는 것과 말로 하는 모든 변경은 확인 카드를 거친다. 명확한 즉시 중지(US4.4)만 확인 카드 없이 철회·정지한다.
- `먼저 물어봐요`: 꼭 필요한 내용이 빠진 경우에만 원 질문당 한 번, 방·주인별 개인·공개 질문 합산 하루 두 번, 무응답 재촉 금지. 개인 사정·권한은 주인에게만, 공통 일정 빈칸은 대표 한 명만 묻는다. 집계·잠금은 037 규칙을 재사용한다.
- 위임 카드 상시 규칙 투영은 `source = delegation_card`, `level = ask_first`, 안정된 원천 키로 시작하고 카드 비공개 문자열을 `topic_label`에 복사하지 않는다.

## 6. `memory_audit_entry`

| 컬럼          | 타입            | 제약·기본값                                                                                                                                                                                                      | 의미                                        |
| ------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `id`          | `String` (cuid) | PK                                                                                                                                                                                                               | 감사 항목 ID                                |
| `owner_id`    | `String`        | FK `User.id` Cascade, 인덱스                                                                                                                                                                                     | 주인 전용                                   |
| `action`      | `String` enum   | `create` `update` `hide` `show` `delete` `rule_change` `rule_revoke` `candidate_remember` `candidate_skip` `candidate_wrong` `card_candidate_accept` `card_candidate_dismiss` `confirm` `reject` `expire` `stop` | 행동                                        |
| `entity_type` | `String` enum   | `memory_item` `decision_rule` `candidate` `visibility` `card_override` `confirmation`                                                                                                                            | 대상 종류                                   |
| `entity_id`   | `String`        | 인덱스                                                                                                                                                                                                           | 대상 ID. 삭제 뒤에도 ID만 남는다            |
| `room_id`     | `String?`       | FK `Room.id` SetNull                                                                                                                                                                                             | 방 관련 변경이면 방 ID만                    |
| `result`      | `String`        |                                                                                                                                                                                                                  | `ok` `rejected` `expired` `stale` 결과 코드 |
| `created_at`  | `DateTime`      | 기본 now, 인덱스                                                                                                                                                                                                 | 시각                                        |

- 허용 필드는 ID(소유자·방·대상), 행동, 결과, 시각뿐이다. 필드 이름·카테고리·원문·값·후보 문장·규칙 주제는 저장하지 않는다.
- 보관 상한 30일, 주인 단건·전체 삭제, 계정 삭제 cascade. 운영 로그도 같은 허용 목록(ID·행동·결과)만 쓴다.

## 7. 공개 판정

방 가시성은 `공개 의도 통과` AND `방별 필드 단계 통과`다. 하나라도 실패하면 그 방의 숨긴 개수에 포함하고 내용은 어디에도 내보내지 않는다.

| 조건                                                                            | 결과                                                                                           |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `visibility = owner_only`                                                       | 모든 방 미리보기·구성원·AI에서 제외                                                            |
| `visibility = room` + `visibility_room_id = R`                                  | R 방의 현재 구성원에게만 후보. 다른 방 제외. 방 퇴장·삭제 시 `owner_only`                      |
| `visibility = all_rooms`                                                        | 주인의 현재 모든 방에 후보. 방이 없으면 제외. 037 자동 권한과 무관                             |
| `public_field`/`field_level` 값 누락·손상                                       | `none`으로 닫아 방 공유에서 제외                                                               |
| `time` 항목 `field_level = details`, 방 `time = availability`                   | 제외(자유 문장을 쪼개 보내지 않음)                                                             |
| `location` 항목이 주소·자유 문장을 포함해 `station`으로 분리 불가               | 제외                                                                                           |
| `food` 항목, 방 `food = none`(기본)                                             | 제외                                                                                           |
| 새 분야(`favorites`·`dates`·`errands`·`contact`·`health`), 방 단계 `none`(기본) | 제외, 방 단계를 `shared`로 올린 경우만 포함                                                    |
| 만료된 위임 카드 투영                                                           | 제외, 활성 목록·아는 정도에서도 제외                                                           |
| 위임 카드 투영, 현재 방 ≠ 카드 원래 방                                          | 제외                                                                                           |
| 카드 투영 원천 필드에 `hidden`/`deleted` 조정                                   | 제외. `replaced`는 주인 항목만 사용                                                            |
| AI 입력                                                                         | `visibleMemoryForRoom` 결과 중 공개 값만. 출처·공개 라벨·숨긴 수·아는 정도·규칙·후보·감사 제외 |

## 8. 아는 정도 계산

`computeKnowledgeLevel(items, rules, now)`는 순수 함수다.

```
score(category) =
  count(확인된 memory_item, 삭제 아님, 안정된 키 중복 제외, 만료 카드 투영 제외)
  + count(active, valid_until == null or valid_until > now, revoked 아님인 decision_rule)
```

| 점수   | 칸 수 | 이름           |
| ------ | ----- | -------------- |
| 0      | 0     | 아직 몰라요    |
| 1–2    | 1     | 조금 알아요    |
| 3–4    | 2     | 조금 알아요    |
| 5–6    | 3     | 잘 알아요      |
| 7–8    | 4     | 잘 알아요      |
| 9 이상 | 5     | 아주 잘 알아요 |

- 카드 투영과 주인 항목의 같은 논리 키는 `owner_id + source_card_room_id + source_field`로 한 번만 센다. 문장 해시·문장 키를 쓰지 않는다.
- 나만 보기 항목도 점수에는 들어간다. 응답에는 숫자·칸 수만 있고 값은 없다.

## 9. 보관과 삭제 요약

| 데이터                         | 보관                                    | 삭제 계기                                                             |
| ------------------------------ | --------------------------------------- | --------------------------------------------------------------------- |
| 확정 `memory_item`             | 주인 삭제 또는 계정 삭제까지            | 지우기 즉시 hard delete, 계정 cascade                                 |
| `memory_candidate`             | 최대 7일                                | 결정 즉시, 만료 정리, 원본 메시지·방 삭제 cascade                     |
| `memory_candidate_suppression` | 최대 30일                               | 만료 정리, 원본 메시지·방 삭제 cascade                                |
| `memory_card_candidate`        | 최대 7일, 카드 만료 중 이른 시각        | 결정 즉시, 카드 교체·만료·숨김·삭제·방 삭제 cascade                   |
| `card_field_override`          | 내용 없는 표시. 카드 만료·계정 삭제까지 | 주인 조정 삭제(카드 필드 복원), 방 삭제 cascade                       |
| `decision_rule`                | 만료·철회·삭제·계정 삭제까지            | 철회 비활성, 만료 정리, 계정 cascade                                  |
| `memory_audit_entry`           | 최대 30일                               | 정리 작업, 주인 삭제, 계정 cascade                                    |
| 방 공개 의도                   | 항목과 함께                             | 숨기기, `room` 퇴장·방 삭제 시 `owner_only`, `all_rooms` 현재 방 판정 |
| 기존 `DelegationCard`          | 014 그대로                              | 만료·퇴장·방 삭제 시 삭제                                             |

## 10. 인덱스와 무결성

- `memory_item(owner_id, category, updated_at)` — 홈·카테고리 정렬.
- `memory_item(owner_id, visibility, visibility_room_id)` — 방 공개 조회.
- `memory_candidate(owner_id, expires_at)` — 대기열·만료 정리.
- `memory_candidate(owner_id, source_message_id, category)` — 중복 후보 방지.
- `memory_card_candidate(owner_id, expires_at)` — 카드 충돌 대기열·만료 정리.
- `memory_card_candidate` 유일 인덱스 `(owner_id, room_id, source_field, source_card_version)` — 같은 카드 버전 중복 후보 방지.
- `card_field_override` 유일 인덱스 `(owner_id, room_id, source_field)`.
- `decision_rule(owner_id, category, status, valid_until)` — 활성 규칙·아는 정도.
- `decision_rule(owner_id, source, source_ref)` — 카드·037 권한 통합 중복 방지.
- `memory_audit_entry(owner_id, created_at)` — 감사 조회·30일 정리.
- 모든 행은 `owner_id` 소유자 스코프를 서비스 쿼리에 강제한다. 다른 주인의 같은 방 자료도 섞이지 않는다.
