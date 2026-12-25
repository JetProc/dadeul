# 구현 계획 — 내 AI 기억장

**Branch**: `040-memory-book` | **Date**: 2026-12-18 | **Spec**: [명세](./spec.md)

**Input**: `/specs/040-memory-book/spec.md`

## 요약

사람당 하나의 기억장을 `apps/web`의 가운데 탭 메인으로 만들고, 서버의 `memory_item`·`decision_rule`·`memory_candidate`·`card_field_override`·`memory_audit_entry`와 `packages/privacy-guard`의 결정론적 필터로 저장·표시·AI 입력·삭제·감사를 한 경로로 묶는다. 기존 014 위임 카드는 원래 방·현재 공개 부분으로만 투영하고 안정된 원천 필드 키로 주인 숨김·수정·삭제를 유지한다. 037 상시 규칙은 `decision_rule`의 첫 위임·반복·행동 선택·질문 제한 절차로 확장하고, 진행 중인 사정 카드 명세 PR [#195](https://github.com/JetProc/dadeul/pull/195)(이슈 #192, 번호 재정 중)의 주인 화면·저장 확장으로 맞춘다. 아는 정도는 서버 순수 함수가 단순한 5칸으로 계산한다. 숨긴 값은 공개 의도·방별 필드 단계·미리보기·모든 AI 입력·출력·로그에서 결정론적으로 제거하고 AI 호출 전과 게시 직전에 다시 검사한다. 디자인은 바느질을 하단 탭 바에만 남기고 기억장 본문은 깔끔한 표면·차분한 페이드 모션으로 한다.

## 기술 환경 (Technical Context)

**Language/Version**: TypeScript (Node.js 22, `.nvmrc`), React 19 계열 현행 웹 스택
**Primary Dependencies**: NestJS 12, Prisma 7, PostgreSQL, socket.io, zod, React, Vite, TanStack Query, Zustand, Tailwind CSS v4. 새 의존성 없음
**Storage**: PostgreSQL(Prisma). `memory_item`, `decision_rule`, `memory_candidate`, `memory_candidate_suppression`, `memory_card_candidate`, `card_field_override`, `memory_audit_entry` 추가, `messages.version` 추가, `RoomPrivacySetting.levels`에 새 기억 분야 공개 단계(기본 `none`) 확장. 기존 `DelegationCard` 구조 유지
**Testing**: Vitest(서버 단위·e2e, `apps/web` 컴포넌트), `packages/privacy-guard` Vitest, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter @dadeul/server db:check`
**Target Platform**: 웹 앱 우선(`apps/web`), Expo 셸 WebView는 그대로. 네이티브 변경 없음
**Project Type**: pnpm workspaces + Turborepo 모노레포
**Performance Goals**: 홈·카테고리 첫 응답 300ms 이내, 미리보기·AI 입력 필터는 항목 수 선형. 숨긴 값 필터는 캐시 없이 매 읽기·매 호출 재적용
**Constraints**: 라이트 모드 크림/라즈베리/Gaegu 유지. 바느질·점선 장식은 하단 탭 바에만, 기억장 본문은 깔끔한 표면. 반동·스프링·튀기기·바늘 애니메이션 금지, 성공은 짧은 페이드, reduced-motion 즉시 반영. 44px·16px·4.5:1·이모지/개발 용어/`대리인` 금지. 제3자 텔레메트리·비밀 값 로그 금지
**Scale/Scope**: 사람당 기억 수십~수백, 카테고리 8개, 방 수십 개, 후보 수 건. 화면 5개(홈·카테고리·확인 대기·미리보기·연결 관리 이동)

## 헌법 점검 (Constitution Check)

현재 `main` 헌법 v1.0.0과 포지셔닝 개정 예정 원칙 XV(내 사정 카드)를 함께 충족한다. 예외 불가 항목은 모두 Pass다.
<!-- 046 대체: 현재 헌법 v3.0.0(2026-12-21, 이슈 #246)과 specs/046-personal-ai-gate/spec.md가 사정 카드·기억장을 연결된 개인 AI 맥락 저장소로 한정하고 미연결 게이트를 적용한다. -->

| 원칙                                                        | 결과 | 근거                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I. 서버에서 개인정보 보호 강제(예외 불가)                   | Pass | 공개 판정·AI 입력·미리보기·출력 검사·호출 전후 재검사를 모두 `packages/privacy-guard` 결정론적 함수로 한다. 클라이언트 필터나 프롬프트 지시를 보호 수단으로 쓰지 않는다. 모든 새 경로를 [보호 경로](#보호-경로와-privacy-guard)에 명시했다                                                    |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)              | Pass | 새 기억·규칙·후보 기본 `owner_only`. 공개 의도·방·필드 단계 손상 값은 나만/`none`으로 닫는다. 004·010의 방별 필드 단계와 항목 공개 의도의 교집합만 내보내고 새 분야 공개 단계는 기본 `none`이다. 위임 카드 만료는 `isCardExpired`로 제외하며 숨긴 값은 어떤 AI·방·다른 방에도 출력하지 않는다 |
| III. 외부 행동 승인(예외 불가)                              | Pass | `알아서 해요`는 037 허용 행동(방 투표·글쓰기·공개 정보 전달)에만 열리고 캘린더 등록·예약·결제는 서버가 자동 권한을 거부한다. 매번 단일 행동 승인 단계는 기존 012·037·039를 그대로 쓴다                                                                                                        |
| IV. 카드 범위와 답변자 표시                                 | Pass | 공개 기억과 위임 카드 현재 공개 부분만 방 응답·대리인 입력에 쓴다. 카드 투영은 원래 방에만 한정한다. 답변자 표시는 기존 004·015·028·036·039를 유지한다                                                                                                                                        |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용        | Pass | 후보 추출·자연어 해석 입력은 010의 `resolveScope`/`filterForScope`로 거른 인용 데이터만 쓴다. 후보 원본은 주인 본인 사람 메시지로 한정한다. 다른 방 자료는 현재 방 미리보기·AI 입력에 넣지 않는다                                                                                             |
| VI. 대화 질서                                               | N/A  | 기억장은 새 방 메시지 발언 경로를 만들지 않는다. 기존 012·037·039의 발언 제한을 그대로 쓴다                                                                                                                                                                                                   |
| VII. 주인의 에이전트 입출력 열람·삭제                       | Pass | 기억장 변경은 새 `memory_audit_entry`에 주인 전용으로 기록하고 주인이 삭제할 수 있다. 018은 변경하지 않는다                                                                                                                                                                                   |
| VIII. 데이터 최소화와 보관                                  | Pass | 새 테이블·필드의 근거 FR과 삭제 시점을 [data-model.md](./data-model.md)에 적었다. 후보 문장 사본 0건(참조만 7일), 거절 표시 30일, 감사 30일, 지우기 즉시, 방 삭제 시 방 공개 의도 제거                                                                                                        |
| IX. 제3자 텔레메트리 금지(예외 불가)                        | Pass | 새 의존성·외부 호출·분석 SDK를 추가하지 않는다. 후보 추출·자연어 해석은 규칙·템플릿을 우선하고 LLM이 필요하면 기존 039 공급자 경로만 쓴다                                                                                                                                                     |
| X. 허용 목록 기반 구조화 로그                               | Pass | 감사·운영 로그 모두 ID(소유자·방·대상), 행동, 결과만 허용한다. 필드 이름·카테고리·내용·문장·후보 원문·규칙 주제·숨긴 값·카드 값·통계·이메일·토큰은 금지한다                                                                                                                                   |
| XI. 보안 기준                                               | Pass | 사람 세션 인증만 허용하고 소유자 확인을 서비스에서 강제한다. 입력은 zod로 검증하고 기존 TLS·환경 변수·인증 해시를 유지한다. `privacy-guard` 변경 PR에는 보안 검토 체크리스트를 작성한다                                                                                                       |
| XII. 개인정보 규칙 테스트(예외 불가)                        | Pass | `packages/privacy-guard/src/memory.test.ts`와 서버 e2e에서 기본값·허용·차단·다른 방·방별 필드 제한·AI 입력·호출 전후 재검사·경합·로그를 모두 검증하도록 [tasks.md](./tasks.md)에 시험 작업을 둔다                                                                                             |
| XIII. 오픈 소스와 에이전트 독립성                           | Pass | 공급자명을 규칙에 넣지 않는다. 표시 이름만 022의 provider 표시 이름을 쓰고 새 공개 프로토콜 변경이 없다                                                                                                                                                                                       |
| XIV. 접근성과 일관성을 갖춘 UI                              | Pass | 주인 디자인 갱신과 헌법 XIV를 따른다. 크림·라즈베리·Gaegu, 44px·16px·4.5:1·키보드·WAI-ARIA·reduced-motion, 글자 없는 아이콘 탭 접근성 이름, 이모지/개발 용어/`대리인` 금지를 시나리오와 테스트로 고정한다. 바느질은 하단 탭 바에만 둔다                                                       |
| 기술 제약                                                   | Pass | 고정 스택만 사용한다. UI는 `apps/web`에만 두고 네이티브 기능을 추가하지 않는다. 새 라이브러리·상태 관리·빌드 도구 없음                                                                                                                                                                        |
| 명세 규칙(개인정보 영향과 수용 시나리오별 자동 테스트 작업) | Pass | `spec.md`에 개인정보 영향 절이 있고 US1.1–US10.4와 SC를 [tasks.md](./tasks.md)의 자동 테스트 작업·경로·기대 결과에 1:1로 연결했다                                                                                                                                                             |

## 프로젝트 구조

- 문서 — `specs/040-memory-book/`에 `spec.md`, `plan.md`, `tasks.md`, `data-model.md`, `contracts/memory-api.md`.
- 공용 개인정보 필터 — `packages/privacy-guard/src/memory.ts`와 `memory.test.ts`; `policy.ts`의 `DisclosureLevels`·`parseRoomPrivacySettings`에 새 기억 분야 기본 `none` 확장; `index.ts`에서 내보낸다.
- 서버 — `apps/server/src/memory/`에 `memory.module.ts`, `memory.controller.ts`, `memory.service.ts`, `knowledge-level.ts`, `candidate.service.ts`, `natural-language.service.ts`, `preview.service.ts`, `audit.service.ts`, `card-override.service.ts`, `memory.schemas.ts`. `prisma/schema.prisma`와 새 마이그레이션에 테이블·`messages.version`·방 공개 단계 확장을 추가한다.
- 서버 통합 — `apps/server/src/privacy/`, `cards/`, `chat/`, `proxy/`, `mcp/`, `audit/`의 AI·방 입력 경로가 `filterMemoryForAi`, `memoryOutputForbiddenValues`, `checkHiddenOutput`을 호출하고 호출 전·저장/소켓 직전에 현재 상태를 다시 읽는다.
- 웹 — `apps/web/src/pages/MemoryHomePage.tsx`, `MemoryCategoryPage.tsx`, `MemoryQueuePage.tsx`, `MemoryPreviewPage.tsx`; `components/memory/`의 `MemoryCategoryCard.tsx`, `KnowledgeCells.tsx`(단순 5칸), `DecisionSwitch.tsx`, `MemoryConfirmationCard.tsx`, `MemoryRow.tsx`, `MemoryFeltSkeleton.tsx`, `MemoryEmptyState.tsx`. API 훅 `apps/web/src/api/memory.ts`.
- 라우트 — 가운데 탭 주소 `/settings/agents`는 기억장 홈. 카테고리 `/settings/agents/memory/:category`, 확인 대기 `/settings/agents/queue`, 미리보기 `/settings/agents/preview`, 기존 연결 관리 `/settings/agents/connect`. 기존 `MentionHandoff.tsx`·`AccountSettingsPage.tsx` 링크와 023·028 링크를 새 하위 경로로 바꾼다. #167이 접두사로 활성 탭을 판정하므로 탭 주소는 바꾸지 않고 탭 컴포넌트·아이콘도 수정하지 않는다. 홈에는 연결 시 칩, 미연결 시에도 항상 `비서 연결하기` 동작을 둔다.
- 테스트 — 서버 `apps/server/test/memory.e2e-spec.ts`, `apps/server/test/memory-privacy.e2e-spec.ts`; 웹 `apps/web/src/pages/Memory*.test.tsx`; 개인정보 `packages/privacy-guard/src/memory.test.ts`; 아는 정도 `apps/server/src/memory/knowledge-level.spec.ts`.

## 설계 결정

### 데이터 모델과 기존 명세 연결

[data-model.md](./data-model.md)에 컬럼·제약·보관·삭제를 적는다. 요점은 다음과 같다.

- `memory_item`은 주인의 확인된 사실만 담는다. 공개 의도는 `owner_only` / `room`+`visibility_room_id` / `all_rooms`로 명시 저장하고 손상 값은 `owner_only`로 닫는다. `room`은 퇴장·방 삭제 시 `owner_only`로 전환하고 재가입해도 복원하지 않는다. `all_rooms`는 현재 구성원 자격으로 매 읽기 판정한다. 공개 의도는 037 자동 권한과 분리한다.
- 방 공개는 항목 공개 의도와 방별 필드 공개 단계의 교집합이다. 기존 time(`none`/`availability`/`details`), location(`none`/`station`), food(`none`/`preferences`), budget(`none`/`amount`)을 유지하고 새 분야 `favorites`·`dates`·`errands`·`contact`·`health`를 `none`/`shared`, 기본 `none`으로 확장한다. 항목은 `public_field`·`field_level`을 가지며 자유 문장을 안전하게 분리할 수 없으면 `none`으로 닫아 제외한다. 예: 기본 `food=none`에서는 음식 문장이 숨김, `time=availability`에서는 세부 문장이 숨김, `location=station`에서는 주소·자유 문장이 숨김.
- 대화 후보는 사람 메시지 FK가 필수인 `memory_candidate`에 원본 메시지 ID·방·카테고리·`source_message_version`·만료(7일)만 둔다. 추출 문장은 저장하지 않고 조회·결정 시 원본 메시지를 다시 읽어 주인 본인 사람 발화·인용 아님·구성원·읽기 권한·버전·만료를 잠금 아래 확인한다. `기억해`만 `memory_item`을 한 번 생성한다. `틀렸어`는 원문 없는 `memory_candidate_suppression`(30일)만 남긴다.
- 카드 충돌 후보는 대화 후보와 분리된 `memory_card_candidate` 경로에 주인·원래 방·원천 필드·카드 버전 참조·만료만 둔다. 사람 메시지 FK가 없고 제안 값을 복사하지 않으며 조회·결정 시 현재 카드 공개 부분·소유·구성원·만료·버전·숨김·삭제를 다시 검사한다. 카드 교체·만료·숨김·삭제 뒤에는 이전 후보 수락을 0건으로 거부한다.
- 위임 카드 투영은 원래 방·현재 공개 부분·현재 공개 단계로 한정하고 `card_field_override`에 주인·원래 방·안정된 `source_field` 키별 `hidden`/`deleted`/`replaced`를 내용 없이 저장한다. 카드 교체·단계 축소·만료·B 방 전환·늦은 A 응답에도 원래 방 읽기에 적용한다. B 방에는 A 카드 필드가 0건이다.
- `decision_rule`은 직접·위임 카드·037·사정 카드 규칙을 통합한다. 037 권한은 첫 위임 `one_time` 완료 즉시 소진, 반복 `repeated`는 별도 카드에서 매번 빈 기한, `{ vote, post, share_public }` 각각 기본 false, 복합 행동은 전부 허용, 최종 미리보기의 제안 기한과 확인 기한 일치, 범위·행동·기한 변경 시 최종 미리보기 재발급을 지킨다.
- `memory_audit_entry`와 운영 로그는 ID(소유자·방·대상), 행동, 결과, 시각만 저장한다. 내용·값·필드 이름·카테고리·후보 문장은 남기지 않는다.
- 사정 카드 명세는 이슈 #192의 PR [#195](https://github.com/JetProc/dadeul/pull/195)로 진행 중이며 번호·경로를 재정 중이다. 구현 전에 PR #195와 `memory_item`·`decision_rule` 이름·저장 소유를 맞춘다. `memory_item`·`decision_rule`이 사정 카드의 주인 화면·확장이며 같은 사실을 두 테이블에 중복 저장하지 않는다.

### 아는 정도 계산

`apps/server/src/memory/knowledge-level.ts`의 순수 함수가 계산하고 API가 칸 수·이름·개수를 내려 준다. 클라이언트는 값을 그대로 표시한다.

- 점수 = 삭제되지 않은 확인 `memory_item` 수 + `active`이고 `valid_until`이 지나지 않은 `decision_rule` 수.
- 제외: 후보·거절·만료·철회·삭제, 만료된 위임 카드 투영. 같은 논리 항목은 `owner_id + source_card_room_id + source_field` 안정된 키로 한 번만 센다.
- 경계: `0 → 0칸`, `1–2 → 1칸`, `3–4 → 2칸`, `5–6 → 3칸`, `7–8 → 4칸`, `9 이상 → 5칸`; 이름은 0칸 `아직 몰라요`, 1–2칸 `조금 알아요`, 3–4칸 `잘 알아요`, 5칸 `아주 잘 알아요`.
- 카테고리 정렬용 `last_activity_at`은 확인 항목·활성 규칙 중 가장 최근 생성·수정 시각. 채워진 카테고리는 내림차순, 빈 카테고리는 접힌 한 줄.

### 보호 경로와 privacy-guard

| 경로                                   | 호출 함수                                                                              | 보장                                                                                                                                                                                                                  |
| -------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 홈·카테고리 주인 응답                  | 소유자 인증 + `parseMemoryVisibility`                                                  | 주인만 자기 기억·규칙·후보를 본다. 손상 값은 나만으로 닫힌다                                                                                                                                                          |
| 방 미리보기                            | `visibleMemoryForRoom`, `hiddenMemoryCount`                                            | 공개 의도와 방별 필드 단계 통과분만 반환하고 숨긴 개수만 보인다. 숨긴 내용·다른 방·규칙·후보·필드 막힌 값은 0건                                                                                                       |
| 방 구성원·소켓 응답                    | `visibleMemoryForRoom`                                                                 | 그 방 공개분만 보인다. 규칙·후보·나만·필드 막힌 값은 0건                                                                                                                                                              |
| 서버 즉시 답·연결 비서·다른 방 AI 입력 | `filterMemoryForAi`                                                                    | 공개 값만 인용 데이터로 들어간다. 저장된 값 중 주인용 메타데이터(출처·숨긴 수·공개 라벨·아는 정도)와 규칙·후보·다른 방·카드 비공개·필드 막힌 값은 0건. 방 사람들이 한 말은 숨긴 값과 겹쳐도 거르지 않는다(039 FR-011) |
| AI 호출 직전·게시 직전 재검사          | `filterMemoryForAi`, `memoryOutputForbiddenValues`, `checkHiddenOutput`, `checkOutput` | 저장 직전·소켓 직전에 현재 공개 상태·철회·숨김을 다시 읽는다. 생성 중 숨김·철회 시 저장·전송 0건                                                                                                                      |
| AI 출력 검사                           | `memoryOutputForbiddenValues` + `checkHiddenOutput` + 039 파이프라인                   | 주인·다른 구성원의 숨긴 값 중 039 FR-012가 막는 값이 출력에 섞이면 차단이고 승인으로도 공개하지 않는다                                                                                                                |
| 대화 후보 추출                         | `resolveScope`/`filterForScope`, `checkOutput`(입력)                                   | 주인 본인 사람 메시지, 공개 범위로 거른 방 내용·공개 기억만 인용 데이터로 쓴다. 인용·타인·AI 문장 제외, 숨긴 값·규칙 내용 입력 0건                                                                                    |
| 자연어 해석                            | 소유자 세션 + zod 허용 목록 + 숨긴 값 겹침 확인 + 037 잠금 확인                        | 서버 규칙 우선. 주인 본인의 숨긴 값 겹침 입력은 모델 호출 전 제외. 주인 입력만 구조화하고 방 인용문·AI 출력·`card.update`·타인 발화는 근거가 아니다. 명확한 중지는 즉시 적용                                          |
| 지우기                                 | 삭제 트랜잭션 + 다음 읽기 무캐시 판정                                                  | 즉시 행 삭제, 후보·확인 카드·캐시 무효화, 카드 투영 억제는 내용 없는 키만. 감사에는 ID·결과만                                                                                                                         |

`packages/privacy-guard/src/memory.ts`의 새 함수는 다음과 같다.

- `MEMORY_VISIBILITIES = ['owner_only', 'room', 'all_rooms']`, `DEFAULT_MEMORY_VISIBILITY = 'owner_only'`
- `parseMemoryVisibility(value)`: 알 수 없거나 손상된 값, `room`인데 방 ID 없음은 `{ kind: 'owner_only' }`로 닫힘
- `isMemoryVisibleToRoom(item, roomId, roomFieldLevels, now?)`: 공개 의도 + 방별 필드 단계 + 만료 확인
- `visibleMemoryForRoom(items, roomId, roomFieldLevels, now?)`: 공개 항목만 반환
- `filterMemoryForAi(items, roomId, roomFieldLevels, now?)`: AI·모델 입력용 공개 값 투영. 출처·숨긴 수·공개 라벨·아는 정도 제외
- `hiddenMemoryCount(items, roomId, roomFieldLevels, now?)`: 숨긴 개수만
- `memoryOutputForbiddenValues(items, memberHiddenValues, roomId, roomFieldLevels, now?)`: 현재 방에 공개하지 않은 값(주인 + 다른 구성원) 목록을 출력 금지 값으로 반환. 로그·감사에 남기지 않는다
- `checkHiddenOutput(text, options)`: AI가 쓴 글에 나온 숨긴 값을 039 FR-012로 판정. 2026-12-24 개정으로 `checkMemoryInput`을 대체

방별 필드 단계는 `policy.ts`의 `DisclosureLevels`에 `favorites`, `dates`, `errands`, `contact`, `health`(`none`/`shared`, 기본 `none`)를 추가하고 `parseRoomPrivacySettings`가 손상 값을 `none`으로 닫는다.

### 확인 카드와 037 연동

- 말로 바꾸는 모든 저장·권한 변경은 서버가 초안을 만들고 `POST /memory/confirmations/:id/confirm`에서만 적용한다. 명확한 즉시 중지(US4.4)만 예외로 즉시 철회·정지한다.
- 확인 요청의 `valid_until`·범위·행동은 최종 미리보기와 정확히 같아야 하며 범위·행동·기한이 바뀌면 최종 미리보기를 새로 발급한다. 확인 시 주인·후보 ID·현재 카드·권한 버전·구성원 버전을 잠금 아래 대조하고 후보를 한 번만 소비한다.
- `알아서 해요`는 037 확인 카드와 같은 형식이다. 첫 위임은 한 건 완료 즉시 소진, 반복은 별도 카드에서 매번 빈 기한, 주제별 행동은 기본 미선택, 복합 행동은 전부 허용, 외부 행동은 허용 목록 밖 거부, 구성원 변경 시 실행 중지·재확인.
- `먼저 물어봐요` 질문은 037의 원 질문당 1회·방/주인별 하루 2회·무응답 재촉 금지·개인 사정은 주인에게만·공통 빈칸은 대표 한 명만 규칙을 그대로 쓴다.
- `room` 공개 의도 변경은 주인이 칩을 고르는 즉시 적용하되 소유자 인증·구성원 확인·방 필드 단계 안내·감사를 거친다. 말로 요청한 경우에는 확인 카드를 거친다.

### API와 화면 상태

- 계약은 [contracts/memory-api.md](./contracts/memory-api.md). 모든 응답은 주인 인증 세션이 필요하고 미리보기·방 응답은 별도 privacy-guard 투영을 쓴다. 미리보기와 AI 입력은 같은 `visibleMemoryForRoom`을 쓰되 테스트에서 각각의 기대 집합을 따로 고정한다.
- 웹은 TanStack Query로 `memory` 키를 무효화하고 새 전역 상태를 추가하지 않는다.
- 빈·불러오는 중·오류·성공 상태를 컴포넌트로 나눈다. 로딩 `role="status"`, 오류 `role="alert"`, 성공은 `aria-live="polite"`와 짧은 페이드(즉시 반영도 허용)로 알린다. 오류·빈·버튼·메뉴·탭 접근성 이름을 검사한다.
- 크림·라즈베리·Gaegu 토큰과 간격은 038/PR #167 공용 토큰을 쓰되, 기억장 본문에는 바느질·점선 장식·바늘 애니메이션을 넣지 않고 차분한 페이드만 쓴다. 5칸 표시는 단순한 칸 컴포넌트다. 하단 탭 바 장식·글자 없는 채팅/모인/사람 아이콘·접근성 이름은 PR #167 소유다.

## 개정 2026-12-24: `health` 분류 보류 (FR-019)

- 서버: 생성 입력의 분류 enum에서 `health`를 빼고, `MemoryService`의 수정과 후보 재검사에서 `health`를 거부한다. 홈은 빈 `health`를 빼고 내려 준다.
- 웹: 분류 화면에서 `health`는 입력란과 `수정` 버튼 없이 목록과 `지우기`만 보여 준다.
- 스키마·마이그레이션·`privacy-guard`는 바꾸지 않는다. 저장 행 삭제나 분류 변경 작업도 없다.
- 헌법 점검: VIII(수집 축소)에 맞고 I·II의 보호 경로는 그대로다. XII는 거부와 삭제 가능을 서버 e2e로 검증한다.

## 개정 2026-12-25: 방을 골라 공유한 기억을 내 AI가 읽기 (US11)

041의 PR 1이 병합된 뒤 PR 하나로 구현한다. 전달 도구, 크기 제한, 감사, 켜고 끄기는 041 계획을 따른다.

- 서버: `visibility_room_id`를 더하는 마이그레이션, `MemoryService`의 공유와 숨기기, 방 퇴장과 삭제 트랜잭션에서 나만으로 되돌리기를 구현한다. `UpdatePrivacy`가 켠 서버에서만 새 분야 네 개의 단계를 받는다.
- 출력 검사: `apps/server/src/memory/hidden-memory-values.ts`는 지금 `owner_only` 행만 숨긴 값으로 본다. 그대로 두면 방 A에 공유한 기억을 방 B에서 말해도 막지 못하므로 `memoryOutputForbiddenValues`로 방마다 계산하게 바꾼다. `checkHiddenOutput`은 그 방에 공유한 본인 기억을 공개 카드 값과 같이 다룬다.
- 웹: 기억 줄에 공유할 방 고르기와 숨기기, 막힌 이유를, 방 공개 설정에 새 분야 네 개를 더한다.
- 헌법 점검: I과 II는 기본 나만과 교집합 판정, 방별 출력 검사로 지킨다. V는 한 방만 읽는 도구로, VII는 018의 읽기 기록으로 지킨다. VIII은 새 열 하나의 근거(FR-020)와 비우는 때를 데이터 모델에 적었다. XII는 T077–T082의 공개와 차단 테스트로 확인한다. 나머지 원칙은 041 계획의 점검과 같다.

## 복잡성 기록 (Complexity Tracking)

| 위반 항목 | 필요한 이유               | 더 단순한 대안이 어려운 이유 |
| --------- | ------------------------- | ---------------------------- |
| 없음      | 헌법 점검을 모두 통과한다 | 해당 없음                    |

의존성으로 남는 확인 사항은 구현 전에 해소한다.

- 포지셔닝·내 사정 카드 명세는 이슈 #192의 PR [#195](https://github.com/JetProc/dadeul/pull/195)로 진행 중이며 번호·경로를 재정 중이다. 새 번호가 확정되면 PR 링크와 경로를 맞추고, `memory_item`·`decision_rule` 이름·저장 소유를 맞춰 중복 저장을 만들지 않는다.
- 펠트 시스템 명세 #177과 구현 #167이 열려 있다. 주인 디자인 갱신(바느질은 하단 탭 바에만, 깔끔한 본문, 글자 없는 아이콘 탭, 반동 없는 모션)을 우선하고 공용 토큰·컴포넌트 이름이 달라지면 구현 PR에서 화면 테스트 선택자를 맞춘다.
- 하단 탭의 글자 없는 채팅·모인·사람 아이콘·접근성 이름·`/settings/agents` 경로는 PR #167 소유다. 기억장은 홈과 하위 경로, 기존 링크 이전만 제공한다.
