# 구현 계획 — 내 AI 기억장

**Branch**: `040-memory-book` | **Date**: 2026-12-18 | **Spec**: [명세](./spec.md)

**Input**: `/specs/040-memory-book/spec.md`

## 요약

사람당 하나의 기억장을 `apps/web`의 가운데 탭 메인으로 만들고, 서버의 `memory_item`·`decision_rule`·`memory_audit_entry`와 `packages/privacy-guard`의 결정론적 공개 필터로 저장·표시·AI 입력·삭제·감사를 한 경로로 묶는다. 기존 014 위임 카드는 읽기 원천으로 투영하고, 037 상시 규칙은 `decision_rule`의 자동 권한 확인 절차로 확장하며, 진행 중인 #192 내 사정 카드의 주인 화면·저장 확장으로 맞춘다. 아는 정도는 서버 순수 함수가 5칸 땀으로 계산하고, 숨긴 값은 미리보기·방 응답·모든 AI 입력·출력·로그에서 결정론적으로 제거한다.

## 기술 환경 (Technical Context)

**Language/Version**: TypeScript (Node.js 22, `.nvmrc`), React 19 계열 현행 웹 스택
**Primary Dependencies**: NestJS 12, Prisma 7, PostgreSQL, socket.io, zod, React, Vite, TanStack Query, Zustand, Tailwind CSS v4. 새 의존성 없음
**Storage**: PostgreSQL(Prisma). `memory_item`, `decision_rule`, `memory_audit_entry` 추가. 기존 `DelegationCard`·`RoomPrivacySetting` 재사용
**Testing**: Vitest(서버 단위·e2e, `apps/web` 컴포넌트), `packages/privacy-guard` Vitest, 기존 `pnpm lint`·`pnpm typecheck`·`pnpm test`, `pnpm --filter @dadeul/server db:check`
**Target Platform**: 웹 앱 우선(`apps/web`), Expo 셸 WebView는 그대로 웹을 띄운다. 네이티브 변경 없음
**Project Type**: pnpm workspaces + Turborepo 모노레포(서버·웹·공용 패키지)
**Performance Goals**: 홈·카테고리 첫 응답은 일반 데이터에서 300ms 이내, 미리보기와 AI 입력 필터는 항목 수에 선형. 숨긴 값 필터는 캐시 없이 매 읽기 적용
**Constraints**: 라이트 모드 펠트 디자인, 44px 터치, 16px 입력, 4.5:1 대비, reduced-motion, 이모지·개발 용어·`대리인` 금지. 제3자 텔레메트리 금지. 비밀 값 로그 금지
**Scale/Scope**: 사람당 기억 항목 수십~수백, 카테고리 8개, 방 수십 개, 확인 후보는 보통 수 건. 화면 5개(홈·카테고리·확인 대기·미리보기·연결 관리 이동)

## 헌법 점검 (Constitution Check)

0단계 조사 전 통과하고 1단계 설계 후 재점검한다. 각 행에 Pass, N/A(이유 필수), Fail과 근거를 적는다. 예외 불가 항목이 실패하면 중단한다. 현재 `main` 헌법 v1.0.0을 기준으로 점검하고, 포지셔닝 개정 브랜치의 원칙 XV(내 사정 카드)도 함께 충족하도록 설계했다.

| 원칙                                                        | 결과 | 근거                                                                                                                                                                                                                                 |
| ----------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| I. 서버에서 개인정보 보호 강제(예외 불가)                   | Pass | 공개 판정·AI 입력·미리보기·출력 검사를 모두 `packages/privacy-guard`의 결정론적 함수로 한다. 클라이언트 필터나 프롬프트 지시를 보호 수단으로 쓰지 않는다. 모든 새 경로에 함수를 [보호 경로](#보호-경로와-privacy-guard)에 명시했다   |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)              | Pass | 새 기억·규칙·후보 기본 `owner_only`(나만). 손상 값은 `parseMemoryVisibility`가 나만으로 닫는다. 위임 카드 만료는 `isCardExpired`로 제외하고 카드 투영을 활성 집계·AI 입력에서 뺀다. 숨긴 값은 어떤 AI·방·다른 방에도 출력하지 않는다 |
| III. 외부 행동 승인(예외 불가)                              | Pass | `알아서 해요`는 037 허용 행동(방 투표·글쓰기·공개 정보 전달)에만 열리고 캘린더 등록·예약·결제는 서버가 자동 권한을 거부한다. 매번 단일 행동 승인 단계는 기존 012·037·039를 그대로 쓴다                                               |
| IV. 카드 범위와 답변자 표시                                 | Pass | 공개 기억과 위임 카드 공개 부분만 방 응답·대리인 입력에 쓰고 답변자 표시는 기존 004·015·028·036·039를 유지한다. 결정 규칙은 주인 전용이며 서버 집행이다                                                                              |
| V. 방 메시지를 데이터로 구분하고 방별 도구 권한 적용        | Pass | 후보 추출·자연어 해석 입력은 010의 `resolveScope`/`filterForScope`로 거른 인용 데이터만 쓴다. 기억 공개는 방별로 판정하고 다른 방 자료는 현재 방 미리보기·AI 입력에 넣지 않는다                                                      |
| VI. 대화 질서                                               | N/A  | 기억장은 새 방 메시지 발언 경로를 만들지 않는다. 기존 012·037·039의 발언 제한을 그대로 쓴다                                                                                                                                          |
| VII. 주인의 에이전트 입출력 열람·삭제                       | Pass | 기억장 변경은 새 `memory_audit_entry`에 주인 전용으로 기록하고 주인이 삭제할 수 있다. 에이전트 I/O 감사 018은 변경하지 않고 유지한다                                                                                                 |
| VIII. 데이터 최소화와 보관                                  | Pass | 저장은 `memory_item`, `decision_rule`, `memory_audit_entry`만 추가하고 각 필드의 근거 FR과 삭제 시점을 [data-model.md](./data-model.md)에 적었다. 후보 7일, 감사 30일, 지우기 즉시, 방 삭제 시 방 공개 권한 제거                     |
| IX. 제3자 텔레메트리 금지(예외 불가)                        | Pass | 새 의존성·외부 호출·분석 SDK를 추가하지 않는다. 후보 추출·자연어 해석은 규칙·템플릿 우선이고 LLM이 필요하면 기존 039 공급자 경로만 쓴다                                                                                              |
| X. 허용 목록 기반 구조화 로그                               | Pass | 로그에 ID·카테고리·행동·결과 코드·땀 수만 남긴다. 내용·문장·후보 원문·규칙 주제·숨긴 값·카드 값·이메일·토큰은 금지한다                                                                                                               |
| XI. 보안 기준                                               | Pass | 사람 세션 인증만 허용하고 소유자 확인을 서비스에서 강제한다. 입력은 zod로 검증하고 기존 TLS·환경 변수·인증 해시를 유지한다. `privacy-guard` 변경 PR에는 보안 검토 체크리스트를 작성한다                                              |
| XII. 개인정보 규칙 테스트(예외 불가)                        | Pass | `packages/privacy-guard/src/memory.test.ts`와 서버 e2e에서 기본값·허용·차단·다른 방·AI 입력·로그를 모두 검증하도록 [tasks.md](./tasks.md)에 시험 작업을 둔다                                                                         |
| XIII. 오픈 소스와 에이전트 독립성                           | Pass | 특정 공급자명을 규칙에 넣지 않는다. 표시 이름만 022의 provider 표시 이름을 쓰고 새 공개 프로토콜 변경이 없다                                                                                                                         |
| XIV. 접근성과 일관성을 갖춘 UI                              | Pass | 038 펠트 시스템을 따르고 44px·16px·4.5:1·키보드·WAI-ARIA·reduced-motion·이모지/개발 용어/`대리인` 금지를 수용 시나리오와 테스트로 고정한다. 파랑은 확인 근거, 초록은 서버 보호 의미를 유지한다                                       |
| 기술 제약                                                   | Pass | 고정 스택만 사용한다. UI는 `apps/web`에만 두고 네이티브 기능을 추가하지 않는다. 새 라이브러리·상태 관리·빌드 도구 없음                                                                                                               |
| 명세 규칙(개인정보 영향과 수용 시나리오별 자동 테스트 작업) | Pass | `spec.md`에 개인정보 영향 절이 있고 US1.1–US10.4와 SC를 [tasks.md](./tasks.md)의 자동 테스트 작업·경로·기대 결과에 1:1로 연결했다                                                                                                    |

## 프로젝트 구조

- 문서 — `specs/040-memory-book/`에 `spec.md`, `plan.md`, `tasks.md`, `data-model.md`, `contracts/memory-api.md`를 둔다.
- 공용 개인정보 필터 — `packages/privacy-guard/src/memory.ts`와 `memory.test.ts`. `index.ts`에서 내보낸다. 공개 범위 타입·기본값·파싱·방 공개 필터·AI 입력 필터·숨긴 개수·출력 금지 값 함수를 둔다.
- 서버 — `apps/server/src/memory/`에 `memory.module.ts`, `memory.controller.ts`, `memory.service.ts`, `knowledge-level.ts`(+`knowledge-level.spec.ts`), `candidate.service.ts`, `natural-language.service.ts`, `preview.service.ts`, `audit.service.ts`, `memory.schemas.ts`를 둔다. `prisma/schema.prisma`와 새 마이그레이션에 세 테이블을 추가한다.
- 서버 통합 — 기존 `apps/server/src/privacy/`, `cards/`, `chat/`, `proxy/`, `mcp/`, `audit/`의 AI·방 입력 경로가 `filterMemoryForAi`와 `memoryOutputForbiddenValues`를 호출하도록 연결한다. 기존 `agent-audit`는 건드리지 않고 새 기억 감사 서비스를 따로 둔다.
- 웹 — `apps/web/src/pages/MemoryHomePage.tsx`, `MemoryCategoryPage.tsx`, `MemoryQueuePage.tsx`, `MemoryPreviewPage.tsx`와 `components/memory/`의 `MemoryCategoryCard.tsx`, `StitchLevel.tsx`, `DecisionSwitch.tsx`, `MemoryConfirmationCard.tsx`, `MemoryRow.tsx`, `MemoryFeltSkeleton.tsx`, `MemoryEmptyState.tsx`를 둔다. API 훅은 `apps/web/src/api/memory.ts`, 라우트는 `router.tsx`에 추가한다.
- 라우트 — 가운데 탭 메인 `/settings/agents`는 기억장 홈이 된다. 카테고리 `/settings/agents/memory/:category`, 확인 대기 `/settings/agents/queue`, 미리보기 `/settings/agents/preview`, 기존 연결 관리 `/settings/agents/connect`로 둔다. 기존 023·028의 연결 링크를 새 하위 경로로 바꾼다. 하단 탭 컴포넌트·아이콘·좌표는 PR #167 소유이므로 이 계획에서 수정하지 않는다.
- 테스트 — 서버 `apps/server/test/memory.e2e-spec.ts`, `apps/server/test/memory-privacy.e2e-spec.ts`; 웹 `apps/web/src/pages/Memory*.test.tsx`; 개인정보 `packages/privacy-guard/src/memory.test.ts`; 아는 정도 `apps/server/src/memory/knowledge-level.spec.ts`.

## 설계 결정

### 데이터 모델과 기존 명세 연결

[data-model.md](./data-model.md)에 컬럼·제약·보관·삭제를 적는다. 요점은 다음과 같다.

- `memory_item`이 주인의 사실과 대화 후보를 함께 담는다. 후보는 `status = pending`이고 7일 뒤 삭제한다. 확정은 `confirmed`이며 공개 범위는 `shared_room_ids`로 표현한다. 빈 배열은 기본 나만, 한 방은 `이 방 사람들`, 주인의 현재 모든 방은 `내 모든 방`으로 서버가 칩과 함께 내려 준다. 방 퇴장·방 삭제 시 해당 방 ID를 제거하고 방 전용이었으면 나만으로 돌아간다.
- `decision_rule`은 직접 규칙, 위임 카드 상시 규칙 투영, 037 상시 규칙, #192 내 사정 카드 규칙을 하나의 주인 화면 줄로 묶는다. `source`와 `source_ref`로 원천을 가리키고, 037 자동 권한은 `permission_ref`와 방·구성원 스냅숏·기한을 가진 별도 권한 기록을 참조한다. 결정 규칙 내용은 AI에 보내지 않고 서버 집행에만 쓴다.
- `memory_audit_entry`는 주인 전용이며 `action`, `entity_type`, `entity_id`, `changed_fields`(필드 이름 배열), `result`, `created_at`만 저장한다. 원문·값·후보 문장은 저장하지 않는다.
- 위임 카드는 구조를 바꾸지 않는다. 카드 필드와 상시 규칙을 서버 투영으로 기억장에 보여 주고, 주인 수정은 `memory_item`/`decision_rule`의 주인 소유 행으로 저장해 다음 `card.update`가 덮어쓰지 못하게 한다. 충돌하는 에이전트 값은 후보로 만든다.
- #192 내 사정 카드 명세가 아직 PR로 열려 있지 않으므로 구현 전에 그 명세와 이름·저장 소유를 맞춘다. 이 명세의 `memory_item`·`decision_rule`이 사정 카드의 주인 화면·확장이며 같은 사실을 두 테이블에 중복 저장하지 않는다.

### 아는 정도 계산

`apps/server/src/memory/knowledge-level.ts`의 순수 함수가 계산하고 API가 땀 수·이름·개수를 내려 준다. 클라이언트는 값을 그대로 표시한다.

- 점수 = 삭제되지 않은 `confirmed` 기억 항목 수 + `active`이고 `valid_until`이 지나지 않은 결정 규칙 수.
- 제외: `pending`, `rejected`, 만료·철회·삭제된 규칙, 삭제된 항목, 만료된 위임 카드 투영.
- 같은 논리 항목은 위임 카드 투영과 기억 항목을 합쳐 한 번만 센다. 나만 보기 항목도 점수에는 포함하되 값은 내보내지 않는다.
- 경계: `0 → 0칸`, `1–2 → 1칸`, `3–4 → 2칸`, `5–6 → 3칸`, `7–8 → 4칸`, `9 이상 → 5칸`.
- 이름: 0칸 `아직 몰라요`, 1–2칸 `조금 알아요`, 3–4칸 `잘 알아요`, 5칸 `아주 잘 알아요`.
- 카테고리 정렬용 `last_activity_at`은 그 카테고리의 확인 항목·활성 규칙 중 가장 최근 생성·수정 시각이다. 채워진 카테고리는 이 값 내림차순, 빈 카테고리는 접힌 한 줄로 보낸다.

### 보호 경로와 privacy-guard

| 경로                                  | 호출 함수                                                                 | 보장                                                                                                                                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 홈·카테고리 주인 응답                 | 소유자 인증 + `parseMemoryVisibility`                                     | 주인만 자기 기억·규칙·후보를 본다. 손상 값은 나만으로 닫힌다                                                                                                                                 |
| 방 미리보기                           | `visibleMemoryForRoom`, `hiddenMemoryCount`                               | 고른 방 공개 항목과 숨긴 개수만 반환한다. 숨긴 내용·다른 방 항목·규칙·후보는 응답에 없다                                                                                                     |
| 방 구성원·소켓 응답                   | `visibleMemoryForRoom`                                                    | 그 방에 공유한 기억만 보인다. 규칙·후보·나만 항목은 0건                                                                                                                                      |
| 서버 대리인·연결 비서·다른 방 AI 입력 | `filterMemoryForAi`                                                       | 방 공개 항목만 인용 데이터로 들어간다. 나만 항목·다른 방·카드 비공개 부분·결정 규칙 내용은 0건. 위임 카드는 기존 `coarsenCard`·`isCardExpired`·`resolveScope`·`filterForScope`를 함께 거친다 |
| AI 출력 검사                          | `memoryOutputForbiddenValues` + `checkOutput` + 039 파이프라인            | 숨긴 기억 값이 출력에 섞이면 차단·보류이고 승인으로도 공개하지 않는다                                                                                                                        |
| 대화 후보 추출                        | `resolveScope`/`filterForScope`, `filterMemoryForAi`, `checkOutput`(입력) | 공개 범위로 거른 방 내용과 공개 기억만 인용 데이터로 쓴다. 숨긴 값·규칙 내용은 입력에 없다                                                                                                   |
| 자연어 해석                           | 소유자 세션 + zod 허용 목록 + 037 잠금 확인                               | 주인 입력만 구조화한다. 방 인용문·AI 출력·`card.update`·타인 발화는 근거가 아니다                                                                                                            |
| 지우기                                | 삭제 트랜잭션 + 다음 읽기 무캐시 판정                                     | 즉시 행 삭제, 파생 확인 카드 무효화, 감사에는 ID·결과만                                                                                                                                      |

`packages/privacy-guard/src/memory.ts`의 새 함수는 다음과 같다.

- `MEMORY_VISIBILITIES = ['owner_only', 'room', 'all_rooms']`, `DEFAULT_MEMORY_VISIBILITY = 'owner_only'`
- `parseMemoryVisibility(value)`: 알 수 없거나 손상된 값은 `{ kind: 'owner_only' }`로 닫힘
- `isMemoryVisibleToRoom(item, roomId, now?)`: 공개 방 목록·만료·확인 상태를 확인
- `visibleMemoryForRoom(items, roomId, now?)`: 공개 항목만 반환. 항목 값은 그대로 두되 호출자는 방 구성원·AI 응답으로만 사용
- `filterMemoryForAi(items, roomId, now?)`: AI·모델 입력용 공개 투영. 공개 항목의 공개 필드만 남기고 `owner_only`·다른 방·미확정·카드 비공개 필드는 제외
- `hiddenMemoryCount(items, roomId, now?)`: 숨긴 개수만 계산
- `memoryOutputForbiddenValues(items, roomId, now?)`: 현재 방에 공개하지 않은 값 목록을 출력 검사 금지 값으로 반환. 로그·감사에는 이 목록을 남기지 않는다

### 확인 카드와 037 연동

- 말로 바꾸는 모든 저장·권한 변경은 서버가 후보를 만들고 `POST /memory/confirmations/:id/confirm`에서만 적용한다. 확인 시 주인·후보 ID·현재 카드·권한 버전·구성원 버전을 잠금 아래 대조하고 후보를 한 번만 소비한다.
- `알아서 해요`는 037 자동 권한 생성 카드와 같은 형식(방, 현재 구성원, 주제, 행동, 공개 필드, 직접 고른 장래 기한, 기존 대비 변경)을 보여 준다. 결제·예약·캘린더 등 외부 행동은 허용 목록에 없으므로 거부한다.
- 기한은 매번 주인이 직접 고른다. 기본값·무기한·자동 연장은 없다. 지난 기한·철회·구성원 변경은 실행 직전 검사에서 차단한다.
- `방 사람들` 공개 범위 변경은 확인 카드 없이 주인이 칩을 고르는 즉시 적용하되 소유자 인증·구성원 확인·감사를 거친다. 말로 요청한 경우에는 확인 카드를 거친다.

### API와 화면 상태

- 계약은 [contracts/memory-api.md](./contracts/memory-api.md)에 둔다. 모든 응답은 주인 인증 세션이 필요하고 미리보기·방 응답은 별도 privacy-guard 투영을 쓴다.
- 웹은 TanStack Query로 `memory` 키를 무효화하고 Zustand에 새 전역 상태를 추가하지 않는다. 화면 로컬 상태로 열린 메뉴·확인 카드·선택한 방·입력값만 관리한다.
- 빈·불러오는 중·오류·성공 상태를 컴포넌트로 나눈다. 로딩 `role="status"`, 오류 `role="alert"`, 저장 성공은 `aria-live="polite"`로 알린다.
- 펠트 토큰은 038 명세(PR #177)·구현(PR #167)의 CSS 변수와 공용 컴포넌트를 쓴다. 이 명세는 라즈베리 사용처와 10% 예산, Gaegu/Noto Sans KR, 4단계 이내 글자 크기, 8pt 간격, reduced-motion 규칙만 화면 테스트로 고정한다.

## 복잡성 기록 (Complexity Tracking)

| 위반 항목 | 필요한 이유               | 더 단순한 대안이 어려운 이유 |
| --------- | ------------------------- | ---------------------------- |
| 없음      | 헌법 점검을 모두 통과한다 | 해당 없음                    |

의존성으로 남는 확인 사항은 구현 전에 해소한다.

- 포지셔닝·내 사정 카드 명세 #192의 PR이 아직 열려 있지 않다. PR이 올라오면 `memory_item`·`decision_rule` 이름과 저장 소유를 맞추고 중복 저장을 만들지 않는다.
- 손바느질 펠트 시스템 명세 #177과 구현 #167이 열려 있다. 병합 순서에 따라 공용 토큰·컴포넌트 이름이 달라지면 구현 PR에서 이 명세의 화면 테스트 선택자를 맞춘다.
- 하단 탭의 글자 없는 아이콘·중앙 모인 아이콘·접근성 이름은 PR #167이 소유한다. 기억장은 탭 대상 경로만 제공한다.
