# 다들 기여 안내

다들은 프리알파 단계여서 빠르게 바뀝니다. 작업 범위를 정할 때 다음 기준을 참고해 주세요.

## 시작하기 전에

- 오타, 문서 수정, 명백한 버그는 아래 명세 생략 조건을 확인하고 바로 PR을 열 수 있습니다.
- 큰 변경은 기존 이슈에서 논의하거나 새 이슈로 방향을 먼저 합의합니다. 기능은 코드 작성 전 명세 PR부터 진행합니다.
  처음이라면 [good first issue](https://github.com/JetProc/dadeul/labels/good%20first%20issue)를,
  누구나 참여할 수 있는 작업은 [help wanted](https://github.com/JetProc/dadeul/labels/help%20wanted)를 확인하세요.
- 질문과 아이디어는 [Discussions](https://github.com/JetProc/dadeul/discussions)에 남겨 주세요.
- 보안 문제는 공개 이슈에 올리지 말고 [보안 정책](SECURITY.md)을 따르세요.

## 작성 언어

- [한국어 README](README.ko.md)와 [영어 README](README.md)를 함께 관리하고 내용이 바뀌면 두 판을 맞춥니다.
- 이슈 제목과 본문, PR 리뷰, 개발·기여 안내와 명세·계획·작업 문서는 한국어로 작성합니다.
- PR 제목은 영어로 작성합니다. 본문은 한국어로 먼저 쓰고 끝에 영어 요약을 한두 문장 덧붙입니다.
- 코드와 식별자는 영어를 사용합니다. 명령어, 경로, API 이름과 도구가 읽는 표식은 원형을 유지합니다. 제품 UI 문구는 한국어가 우선입니다.
- [헌법 한국어 원문](.specify/memory/constitution.md)과 [영어 번역](.specify/memory/constitution.en.md)을 함께 관리합니다. 해석이 다르면 원문이 우선합니다.

## 명세 기반 개발

[GitHub Spec Kit](https://github.com/github/spec-kit) v1.5로 기능을 정의하고 계획과 작업을 Markdown으로 작성해 검토받은 뒤 구현합니다. 모든 명세와 PR은 헌법을 따릅니다.

### 기능별 PR 순서

1. **명세 PR**에 `specs/NNN-short-name/` 아래의 `spec.md`(목적과 동작, 기술 선택 제외), `plan.md`(구현 방식과 헌법 점검), `tasks.md`(순서와 검증 방법이 있는 작업)를 담습니다.
   확인한 답변은 `spec.md`의 `## Clarifications`에 기록합니다. 생성된 `research.md`, `data-model.md`, `contracts/`, `quickstart.md`, `checklists/`도 같은 경로에 둡니다.
   제품 코드 없이 작성합니다. 독립 검토와 필수 CI를 통과하면 관리자 또는 관리자가 권한을 맡긴 봇이 병합합니다.
2. **구현 PR**은 명세 병합 뒤 엽니다. 템플릿의 명세(Spec) 항목에 병합한 명세를 연결하고 `tasks.md`에서 구현한 작업을 같은 PR에서 체크합니다.
   세부 변경은 명세 파일도 수정하고 본문에 알립니다. 더 큰 차이는 먼저 별도 명세 PR로 검토합니다. 여러 구현 PR로 나누면 각 PR이 다루는 작업을 밝힙니다.

### 이름과 이슈 연결

- Spec Kit이 고르는 다음 빈 세 자리 번호와 영어 2~4단어를 케밥 표기로 조합합니다(`specs/007-vote-card`). 번호는 이슈와 별개입니다.
- 명세 브랜치는 `docs/spec-NNN-short-name`, 제목은 `docs(spec): NNN short name`입니다(`docs(spec): 007 vote card`).
- 구현은 `feat/vote-card`, `feat(server): add vote card`처럼 일반 규칙을 따릅니다.
- 문제·논의·상태는 이슈에, 합의한 해법은 명세에 남깁니다. 명세 상단에 `**Issue**: #12`, 명세 PR에 `Part of #12`를 적어 이슈를 열어 두고 구현 PR에서 명세와 `Closes #12`를 연결합니다.
- 보통 이슈 하나에 명세 하나를 둡니다. 여러 이슈에 걸치면 모두 적고 구현 중 발견한 범위 밖 작업은 별도 이슈로 분리합니다.

### Spec Kit 실행

Python 3.11 이상과 [uv](https://docs.astral.sh/uv/)로 Specify CLI를 한 번 설치합니다.

```sh
uv tool install specify-cli --from git+https://github.com/github/spec-kit.git@v1.5.0
specify check
```

공통 파일은 `.specify/`, Claude Code 명령은 `.claude/skills/speckit-*`에 있습니다. 에이전트 채팅에서 아래 순서로 실행합니다.

| 명령                             | 결과                                               |
| -------------------------------- | -------------------------------------------------- |
| `/speckit-specify <한국어 설명>` | `specs/NNN-short-name/spec.md`                     |
| `/speckit-clarify`               | 최대 다섯 질문과 답을 명세에 기록                  |
| `/speckit-plan <기술 메모>`      | `plan.md`, 조사, 데이터 모델, 계약, 빠른 시작 안내 |
| `/speckit-tasks`                 | 헌법 점검 통과 후 `tasks.md`                       |
| `/speckit-analyze`(선택)         | 명세·계획·작업의 일관성 보고                       |
| `/speckit-implement`             | 구현 PR에서만 코드 작성                            |

명세의 `[NEEDS CLARIFICATION]`은 계획 전에 `/speckit-clarify`로 해소합니다. 미해결 표식은 명세 PR에 남기지 않습니다.
생성한 Markdown은 필요에 따라 직접 수정하고 커밋합니다. 별도 요청 없이도 수용 시나리오마다 ID와 테스트 경로, 기대 결과가 있는 자동 테스트 작업을 만듭니다.
명세와 대조하고 근거가 없으면 미완료로 둡니다. 이 규칙을 위해 Claude Code의
`.claude/skills/speckit-tasks/SKILL.md`를 조정했습니다. 업그레이드 시 이 변경을 보존하고 다른 에이전트에서도 같은 규칙을 적용합니다.

Copilot, Codex, Gemini, Cursor 등은 `specify integration list`로 확인하고 `specify integration install <key>`로 로컬 설치한 뒤 해당 명령 문법으로 같은 절차를 따릅니다.
공용 통합을 추가하는 PR 외에는 생성된 명령 디렉터리와 `.specify/integration.json`, `.specify/integrations/` 변경을 커밋하지 않습니다.
에이전트 없이 작성할 때는 `.specify/templates/overrides/`의 한국어 명세·계획·작업 템플릿을 복사합니다.
이 파일들이 기본 템플릿보다 우선합니다. 업그레이드를 위해 생성된 기본 파일은 그대로 둡니다.

### 구현 전 명세 경로 확인

새 작업공간에는 로컬 파일 `.specify/feature.json`이 없고 기존 작업공간에는 이전 명세가 남아 있을 수 있습니다.
브랜치 이름만으로 선택되지 않습니다. 저장소 루트에서 예시 경로를 **병합된 대상 명세 디렉터리**로 바꾸고 실행합니다.

```sh
export SPECIFY_FEATURE_DIRECTORY="$PWD/specs/009-vote-card"
export SPECIFY_FEATURE="${SPECIFY_FEATURE_DIRECTORY##*/}"
export SPECIFY_FEATURE_NO_PERSIST=1
bash .specify/scripts/bash/check-prerequisites.sh --json --require-spec --require-tasks --include-tasks
```

검사가 성공하고 출력의 `FEATURE_DIR`이 병합된 명세의 절대 경로와 일치하는지 확인합니다.
다르거나 파일이 빠졌으면 구현을 중단하고 경로와 체크아웃을 바로잡습니다.
같은 셸에서 에이전트를 시작해 `/speckit-implement`를 실행합니다. 이미 실행 중인 에이전트에는 위 환경 변수가 자동 전달되지 않으므로
각 명령에 같은 값을 지정하고 구현 명령의 첫 검사에서도 실제 경로를 대조합니다.
`SPECIFY_FEATURE_NO_PERSIST=1`은 기존 로컬 선택을 보존합니다. 작업이 끝나면 아래처럼 해제합니다.

```sh
unset SPECIFY_FEATURE_DIRECTORY SPECIFY_FEATURE SPECIFY_FEATURE_NO_PERSIST
```

### 명세를 생략할 수 있는 경우

모든 기능과 동작 변경에는 규모와 관계없이 명세가 필요합니다. 다음 경우만 생략할 수 있습니다.

- 문서화한 동작을 바꾸지 않는 오타·문서 수정
- 공개 API와 동작이 같은 의존성 버전 업데이트
- CI와 도구 설정
- 동작이 같고 기존 테스트를 바꾸지 않고 통과하는 리팩터링
- 병합한 명세의 동작을 복원하는 버그 수정. PR에서 해당 명세와 요구사항(예를 들어 `specs/004-disclosure-visibility/spec.md` FR-003)을 연결합니다.

새 의존성이나 `packages/privacy-guard` 변경에는 반드시 명세가 필요합니다. 불확실하면 이슈에서 확인하세요.
Spec Kit 도입 전 작업을 소급 기록할 때는 상태에 이를 밝히고 남은 작업을 `tasks.md`에 적습니다.
헌법은 소유자가 승인하는 전용 개정 PR로만 변경합니다.

## 포크와 PR

관리자만 원본 저장소에 푸시할 수 있습니다. 보호된 `main`은 관리자도 PR로 변경합니다.

1. 저장소를 포크하고 내 포크를 복제합니다.
2. `git remote add upstream https://github.com/JetProc/dadeul.git`으로 원본을 등록합니다.
3. `git fetch upstream && git switch -c feat/room-websocket upstream/main`으로 최신 브랜치에서 시작합니다.
4. 테스트와 함께 변경하고 아래 검사를 실행합니다.
5. 포크에 푸시하고 `JetProc/dadeul:main`으로 PR을 엽니다. 템플릿을 채우고 위 규칙대로 이슈를 연결합니다.
6. 독립 검토와 필수 CI를 통과하면 관리자 또는 관리자가 권한을 맡긴 봇이 병합합니다. squash 병합하므로 PR 제목이 `main`의 커밋 메시지가 됩니다.

### PR 작성과 자동 검사

- 체크 항목은 직접 확인한 것만 체크합니다. 해당 없는 항목은 비워 두고 뒤에 `(해당 없음: 사유)`를 적습니다.
- 캡처는 브랜치 이름이 아니라 커밋 SHA 주소로 링크합니다. 브랜치는 병합하면 지워집니다.
  예: `https://github.com/JetProc/dadeul/blob/<커밋 SHA>/docs/sample.png?raw=true`
- `tasks.md`의 수동 확인 작업을 체크하면 본문에 `T067: 확인한 내용과 결과`처럼 한 줄씩 적습니다(범위는 `T067~T069: ...`). 확인하지 않은 작업은 체크하지 않습니다.
  테스트를 대체했거나 삭제한 작업은 그 사실을 작업 줄에 적습니다. 문장 뜻으로만 판단되는 경우는 검사가 막지 않고 경고합니다.
- `PR rules` 검사는 바뀐 파일도 봅니다. 라벨을 붙이거나 떼면 다시 검사합니다.

| 바뀐 내용                                                                     | 필요한 것                                                                             |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| DB 마이그레이션, `packages/privacy-guard/src`                                 | `privacy` 라벨                                                                        |
| `apps/server/src/auth`, `apps/server/src/oauth`, `packages/privacy-guard/src` | 보안 검토 절                                                                          |
| 제품 코드를 바꾼 `feat`, 새 의존성, 새 마이그레이션                           | 본문에 `main`에 병합한 명세 경로                                                      |
| `apps/web/src`의 화면 파일(`.tsx`, `.css`)                                    | 캡처 또는 `캡처 생략: 사유`                                                           |
| 헌법 파일                                                                     | 헌법만 바꾸는 PR과 버전 올림                                                          |
| 새 명세 폴더                                                                  | 겹치지 않는 번호, `spec.md`, `plan.md`, `tasks.md`, 개인정보 영향 절, `**Issue**:` 줄 |
| `tasks.md`에서 새로 체크한 작업                                               | 작업에 적은 테스트 파일, 수동 확인 결과                                               |

Dependabot 등 봇이 연 PR은 `PR rules` 검사를 면제합니다. 필수 CI는 그대로 통과해야 합니다.
이슈는 종류 라벨(`bug`, `enhancement`, `documentation`)과 템플릿의 필수 절이 없으면 `Issue rules` 워크플로가 실패로 표시합니다.

### 브랜치와 커밋

브랜치는 커밋과 같은 유형을 쓰고 소문자 케밥 표기 `<type>/<short-description>`를 따릅니다.
예시는 `feat/vote-card`, `fix/card-expiry-timezone`, `docs/contributing-typo`, `chore/bump-prisma`입니다.
커밋과 PR 제목은 [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/)를 따릅니다.

```text
<type>(<optional scope>): <summary in the imperative>

feat(server): broadcast room messages over socket.io
fix(privacy-guard): keep busy titles private at time level "availability"
docs: explain disclosure levels in the README
```

유형은 `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `chore`, `ci`, `build`입니다.
범위는 보통 `server`, `web`, `mobile`, `room-protocol`, `privacy-guard`, `native-bridge`, `agent-sdk`입니다.
호환성이 깨지면 `!`로 표시합니다(`feat(room-protocol)!: rename card.update input`).

## 개발 환경

Node.js 22 이상(`.nvmrc`), pnpm(`corepack enable`), 데이터베이스용 Docker가 필요합니다.

```sh
pnpm install
pnpm lint          # Biome 린트와 포맷 검사, 수정은 pnpm lint:fix
pnpm typecheck     # 전체 패키지 TypeScript 검사
pnpm test          # 의존 패키지 빌드 후 전체 Vitest 실행
```

개별 패키지는 `pnpm --filter @dadeul/privacy-guard test`나 `pnpm --filter @dadeul/web dev`로 실행합니다.

```sh
docker compose up -d
cp apps/server/.env.example apps/server/.env
pnpm --filter @dadeul/server db:migrate   # prisma/schema.prisma 수정 후 마이그레이션 생성
pnpm --filter @dadeul/server db:check     # 스키마와 마이그레이션 일치 확인(CI 포함)
```

## 변경 위치와 검토 기준

- 제품 UI는 `apps/web`에만 둡니다. [펠트 디자인 시스템(038)](specs/038-felt-design-system/spec.md)을 따릅니다. 글꼴은 Noto Sans KR과 시스템 글꼴만 쓰고(Gaegu 금지) 이모지를 쓰지 않습니다. 파란 칩은 AI의 주인 상황 확인, 초록 칩은 서버의 정보 보호를 뜻합니다.
- 푸시·햅틱 등은 `packages/native-bridge`에 메서드나 이벤트를 정의하고 `apps/mobile`에 처리기, 웹에 대체 동작을 둡니다.
- 에이전트 입출력은 `packages/room-protocol`에 스키마를 먼저 정의하고 서버에 연결합니다.
- 개인정보 규칙은 `packages/privacy-guard`에 공개·차단 테스트와 함께 구현한 뒤 서버에 연결하고 PR에 `privacy` 라벨을 붙입니다.
- 인증·세션·privacy-guard 변경은 보안 검토 체크리스트를 작성합니다. 단일 기기 로컬 개발만 TLS 예외입니다.
- 코드, 테스트, 픽스처, 로그, 스크린샷에 비밀 값이나 실제 개인정보를 넣지 않습니다. 가명을 쓰세요.
- 방 프로토콜과 네이티브 브리지의 호환성을 깨는 변경은 PR에 밝힙니다. 브리지 전송 형식을 바꾸면 `BRIDGE_PROTOCOL_VERSION`을 올립니다.
- 검토하기 쉽도록 PR 하나에 한 가지 변경을 담습니다.

## 기여 라이선스

기여하면 변경한 디렉터리의 라이선스에 동의한 것으로 봅니다. `packages/room-protocol`, `packages/agent-sdk`,
`packages/native-bridge`는 Apache-2.0, 나머지는 AGPL-3.0입니다. [README 라이선스](README.ko.md#라이선스)를 참고하세요.
