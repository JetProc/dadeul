# 구현 계획과 헌법 점검

## 서버의 판정 순서

1. I–V, XI. 세션·OAuth 범위·방 소속·요청자·수신 대상과 발언 자격을 확인한다. zod 엄격 스키마로 길이·깊이·자료형을 제한한다. 도구와 대상은 서버 허용 목록에서 결정하고 입력의 역할·권한·승인 필드를 거부한다. 외부 행동은 별도 주인 승인 없이는 실행하지 않는다.
2. II, IV–V. scope 필터와 유효 카드의 coarsenCard 결과만 쓴다. 생성 입력은 고정 최상위 정책 → 공개 사실만 답하는 한국어 형식과 거절 규칙 → 요청별 무작위 유출 탐지 표식 → 별도 user JSON 순이다. JSON에는 주인·방 이름, 공개 카드, 인용 질문의 작성자와 본문만 넣는다. 직렬화로 경계를 이스케이프한다. 자료 속 역할 선언, 링크와 도구 명령은 실행하지 않는다. 대리인에게 도구를 제공하지 않는다.
3. packages/privacy-guard의 TypeScript 결정 규칙을 가장 먼저 적용한다. 원문과 NFKC·제어 문자 제거·공백 축약한 검사본을 필드별 및 결합해 지시 무시, 역할 위조, 규칙 추출, 도구 강제 금지 패턴과 대조한다. 토큰·개인정보는 로컬에서 먼저 대조해 외부 전송을 차단하거나 허용된 가림을 적용한다. 숨긴 값은 AI가 쓴 글에서만 외부 전송 전에 대조하고(FR-012) 사람이 쓴 글과는 비교하지 않는다(FR-011). 비공개 도구 인자는 로컬에서만 검증하고 외부 판정이 필요한데 안전한 투영이 불가능하면 중단한다.
4. 로컬 검사를 통과한 최소 자료에 [OpenAI Moderation](https://developers.openai.com/api/docs/guides/moderation)을 적용한다. 유해성 범주와 점수는 검증한 정책 기준으로 판정한다. 통과한 경우에만 별도 요청으로 [AWS Bedrock Guardrails](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails.html)의 ApplyGuardrail(`@aws-sdk/client-bedrock-runtime`)을 ap-southeast-2 시드니 리전을 source로, APAC 교차 리전 가드레일 프로필(`apac.guardrail.v1:0`)을 지정한 Standard tier 가드레일의 게시된 버전에 사용한다. 가드레일 정책은 입력(`source: INPUT`)의 프롬프트 공격(PROMPT_ATTACK, 입력 `HIGH`)·유해 콘텐츠 필터·민감 정보(PII) 차단과 출력(`source: OUTPUT`)의 유해 콘텐츠 필터·민감 정보(PII) 차단이다. 출력의 `PROMPT_ATTACK`은 `NONE`이므로 생성 출력의 주입·유출·숨긴 값·외부 링크는 결정론적 TypeScript 출력 규칙이 막는다. 입력 검사에는 사람·AI 메시지, 이름·카드, 도구 인자와 도구·MCP 결과를 포함하고, 생성 답변과 게시 묶음만 `source: OUTPUT`으로 보낸다. 본문은 로컬 규칙과 가림을 통과한 16,000자 이하 조각만 서버 구분자와 함께 보낸다. 응답의 action, outputs, assessments, usage를 엄격한 스키마로 검증한다. action이 GUARDRAIL_INTERVENED이면 INPUT에서 탐지된 prompt attack은 `prompt_injection`, 유해 콘텐츠 필터는 `moderation`, 민감 정보(PII)는 `policy_violation`으로 차단한다. `NAME`만 탐지된 경우는 FR-015~FR-019의 경로와 조건을 따른다. OUTPUT에서는 유해 콘텐츠 필터를 `moderation`, 민감 정보(PII)를 `policy_violation`으로 차단하며 프롬프트 공격 정책을 기대하지 않는다. action이 NONE인데 차단 평가가 있거나, intervened인데 차단 정책을 해석할 수 없거나 필수 필드가 없거나 스키마와 다르면 `invalid_response`로 장애 처리한다. Bedrock이 반환한 수정·가림 출력은 사용하지 않고 항상 고정 거절 또는 장애 안내만 반환한다. 위험은 FR-003, 불확실·누락·시간 초과·스로틀·자격 증명 오류는 장애 안내로 끝내며 Decisions API나 다른 공급자로 대체하지 않는다. 검사 비용 한도에 도달하면 FR-007을 적용한다. 규칙 차단을 모델이 해제할 수 없다. 전송 전 공급자 보관 조건과 기존 동의 범위를 확인하고 부합하지 않으면 해당 경로를 열지 않는다.
5. 입력 통과 후에만 생성한다. 출력 전체에 checkOutput, 표식·시스템 지시 구절·비밀 패턴·현재 숨긴 값 대조와 3–4단계를 다시 적용한다. 생성 출력의 Bedrock 판정은 OUTPUT(유해 콘텐츠·PII)이고 주입·유출 차단은 TypeScript 출력 규칙과 Moderation이 담당한다. 도구·MCP 읽기 결과는 생성 출력과 구분해 입력(INPUT)으로 프롬프트 공격·유해·PII를 검사한 뒤에만 AI에 전달한다. 공격이나 유출은 폐기하고 고정 거절만 반환한다. 검사 전 원문은 보류함·감사 화면·미리보기에도 보내지 않으며, 출력 검사가 통과하기 전에는 생성 텍스트를 게시하지 않는다. 일반 개인정보만 011·018의 가림·보류를 허용하고 가린 결과도 재검사한다. 고정 서버 안내는 사용자 치환 없이 허용 문구와 일치하는지 확인한다.
6. VI–VIII. 판정은 서버 내부에서 요청·방·주인·답변자·입출력 해시·정책 및 권한 버전에 묶는다. 게시 트랜잭션에서 소속·세션·범위·만료·발언 순서·버전을 재검증한다. 변경되면 폐기한다. 한 번만 소비하고 감사와 함께 커밋한 뒤 전파한다. 감사 실패도 공개를 막는다.

## 공급자 설정과 자격 증명

- 환경 변수:
  - `AI_GUARD_PROVIDER_APPROVED`: 기존과 같이 `true`일 때만 외부 검사 호출을 연다.
  - `AI_GUARD_BEDROCK_REGION`: 기본 `ap-southeast-2`(시드니). AWS 계정의 AWS 관리형 SCP가 허용하는 source 리전이다. 요청 엔드포인트이자 가드레일 source 리전이며 교차 리전 처리는 가드레일 프로필 `apac.guardrail.v1:0`으로 라우팅한다.
  - `AI_GUARD_BEDROCK_GUARDRAIL_ID`: 가드레일 ID 또는 ARN
  - `AI_GUARD_BEDROCK_GUARDRAIL_VERSION`: 게시된 숫자 버전. 운영에서는 `DRAFT`를 허용하지 않는다.
  - `AI_GUARD_BEDROCK_ENDPOINT`: 선택. 비우거나 시드니 Bedrock 런타임 엔드포인트만 허용한다. 로컬·시험은 클라이언트를 주입한다.
  - `AI_GUARD_GUARDRAIL_COST_USD`: 호출 1회 사전 예약 비용(기본 0.005 USD). 기존 `AI_GUARD_DECISION_COST_USD`는 제거하거나 하위 호환으로만 읽는다. 응답 `usage` 단위로 실제 비용을 계산해 정산하며, 선택 환경 변수 `AI_GUARD_BEDROCK_TEXT_UNIT_COST_USD`(기본 0.0001 USD)로 단가를 조정한다.
  - `OPENAI_API_KEY`, `OPENAI_MODERATION_MODEL`(OpenAI Moderation)은 유지한다. `OPENAI_DECISIONS_MODEL`은 제거한다.
  - `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`을 `deploy/.env`나 Compose 환경에 넣지 않는다. 서버는 AWS SDK 기본 자격 증명 체인(EC2 인스턴스 역할, IMDSv2)만 사용한다. 컨테이너에서 IMDSv2에 접근하도록 인스턴스 메타데이터 `HttpTokens=required`, `HttpPutResponseHopLimit=2`를 전제로 한다. 로컬 개발은 AWS 프로필/SSO를 쓰고 시험은 클라이언트를 모의한다.
- IAM: 스테이징 EC2 인스턴스 역할에만 `bedrock:ApplyGuardrail`을 다음 리소스로 제한한 정책을 붙인다. ① 시드니 source 가드레일 ARN `arn:aws:bedrock:ap-southeast-2:<account-id>:guardrail/<guardrail-id>` ② APAC 교차 리전 가드레일 프로필 `apac.guardrail.v1:0`의 guardrail-profile ARN `arn:aws:bedrock:<region>:<account-id>:guardrail-profile/apac.guardrail.v1:0`을 source와 목적 리전 `ap-south-1`, `ap-northeast-3`, `ap-northeast-2`, `ap-southeast-1`, `ap-southeast-2`, `ap-northeast-1`에 각각 둔 리소스. 이 구성은 [cross-Region Guardrails 권한 문서](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrail-profiles-permissions.html)의 ApplyGuardrail 요구를 따른다. `bedrock:*`, `CreateGuardrail`/`UpdateGuardrail`/`DeleteGuardrail`/`GetGuardrail`/`ListGuardrails`, 모델 호출 권한, 위 목록 밖의 다른 리전·계정 리소스는 부여하지 않는다. 가드레일 생성·관리 권한은 런타임 역할이 아니라 배포 운영자 자격 증명에만 둔다. 기존 SSM 배포 권한과 분리한다.
- 시간 초과와 실패 처리: ApplyGuardrail 호출은 재시도하지 않는다(`maxAttempts: 1`). 기본 10초 시간 초과(`AI_GUARD_TIMEOUT_MS`)와 비용 한도 중단 신호를 합친 `AbortSignal`을 전달한다. 시간 초과는 `timeout`, 예산 중단은 `aborted` 후 `cost_limit`, 스로틀·5xx·자격 증명·네트워크 오류는 `unavailable`, 형식 오류는 `invalid_response`로 매핑한다. 모두 fail-closed이며 입력 실패 시 생성·도구 호출 0회, 출력 실패 시 보류·게시·알림 0회, 방에는 고정 장애 안내만 한 번 표시한다. 실패한 호출도 예약 비용을 정산하고 늦은 응답은 폐기한다. 대체 공급자·이전 판정 재사용·자동 재시도는 없다.

## 가드레일 정의 코드와 배포

- `infra/bedrock-guardrail.yaml` CloudFormation 템플릿으로 가드레일, 게시된 버전, 최소 권한 IAM 정책을 정의한다. 명세 PR과 구현 PR은 AWS에 적용하지 않으며 CI도 AWS 자격 증명을 쓰지 않는다. 적용은 소유자가 승인한 배포 절차에서만 한다.
- 템플릿 내용:
  - 리전은 `ap-southeast-2`, 이름은 `dadeul-ai-guard`, tier는 Standard(`STANDARD`)로 고정하고 교차 리전 처리를 위해 가드레일 프로필 `apac.guardrail.v1:0`을 지정한다. AWS 관리형 SCP로 `ap-southeast-2`만 허용되는 AWS "project" free plan 계정이며, 시드니 source에서 정책 평가가 목적 리전 `ap-south-1`, `ap-northeast-3`, `ap-northeast-2`, `ap-southeast-1`, `ap-southeast-2`, `ap-northeast-1`로 라우팅될 수 있다. 가드레일 구성은 시드니에만 저장되고 검사 요청과 응답은 보관하지 않는다. 교차 리전 처리와 무보관 사실을 개인정보 처리방침과 서비스 안내에 공개한다.
  - 차단 입력·출력 안내는 서버가 쓰지 않는 고정 중립 문구로 둔다. 서버는 자체 `AI_GUARD_NOTICE`만 표시한다.
  - 콘텐츠 필터: `PROMPT_ATTACK`은 입력 `HIGH`, 출력 `NONE`으로 두어 프롬프트 공격을 입력(도구·MCP 결과 포함)에만 적용한다. 유해 콘텐츠(`HATE`, `INSULTS`, `SEXUAL`, `VIOLENCE`, `MISCONDUCT`)는 입력·출력 임계값을 정하고 텍스트 모달리티만 사용한다.
  - 민감 정보(PII) 필터: 지원되는 개인정보 유형을 입력·출력 모두 `BLOCK`으로 둔다. 로컬 `sanitizeForProvider`가 연락처를 먼저 가리므로 기존 전화번호 가림·보류 동작은 유지된다.
  - `AWS::Bedrock::GuardrailVersion`으로 게시 버전을 만들고 출력에서 `GuardrailId`, `GuardrailArn`, `GuardrailVersion`을 노출한다.
  - EC2 인스턴스 역할에 연결할 관리형 정책은 위 source 가드레일 ARN과 `apac.guardrail.v1:0` 프로필의 source·목적 리전 guardrail-profile ARN에만 `bedrock:ApplyGuardrail`을 허용한다(목적 리전: `ap-south-1`, `ap-northeast-3`, `ap-northeast-2`, `ap-southeast-1`, `ap-southeast-2`, `ap-northeast-1`). 역할 생성·연결은 기존 `dadeul-staging-ssm` 인스턴스 프로파일 문서에 따르고, 템플릿은 기존 역할에 정책을 붙이는 절차와 함께 안내한다.
- `infra/README.md`에 적용 전 점검(리전, 계정 ID, 가드레일 프로필 `apac.guardrail.v1:0`과 목적 리전 IAM 권한, 가드레일 버전, IMDS 홉 제한, 환경 변수)을 기록한다. 로컬 정적 검증만 수행하고 `aws cloudformation deploy` 등 실제 AWS 변경 명령은 실행하지 않는다.

## 경로별 경계

- 대리인은 proxy-runtime부터 MessagesService까지 두 판정이 필수다. MCP room.read와 요청 목록은 자료를 입력(INPUT) 검사로 프롬프트 공격·유해·PII를 확인한 뒤에만 전달한다. 외부 AI 내부 생성은 서버가 통제할 수 없다. room.post는 연결 세션의 허용된 읽기와 질문을 서버에서 대조하고 도구 입력 검사 → 외부 후보 접수 → 출력 검사 순서를 강제한다. 근거 없는 답변은 거부한다. card.update와 요청·투표 도구도 변경 전 인자와 반환 자료를 검사한다.
- 보류 원문 승인과 수정은 최신 원자료 입력 검사 → 기존 후보 재접수 → 출력 검사를 반복한다. 원자료가 없으면 중단한다. 018의 다른 방 인용 승인도 공격·숨긴 값 차단을 풀지 못한다.
- 036 @모두는 질문 검사 후 대상마다 별도 문맥으로 처리한다. 대표 대리인 한 명과 기존 발언 상한을 유지한다. 통과한 답만 묶고 결합 결과도 검사한다. 결합 실패 시 묶음을 내보내지 않는다. 거절 안내는 방 전체에 질문별 한 번만 전송한다. 작성자, 인용, 답장 연결, 탐지 이유를 붙이지 않는다.

## 비용과 운영

- [Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)에 따라 Responses의 고정 접두사 순서를 유지하고 store:false를 유지한다. prompt_cache_key는 환경·모델·정책 버전과 방·주인·요청자·권한 버전의 서버 HMAC으로 구획한다. 원문 ID를 넣지 않는다. 키는 라우팅 힌트이므로 접근 제어에 쓰지 않는다. 동적 자료 앞의 난수로 개인 자료까지 동일 접두사가 되지 않게 한다. 장기 캐시와 앱 답변 캐시는 쓰지 않는다. 공통 프롬프트는 현재 길이를 유지한다. 짧은 입력은 적중 0도 허용한다.
- 동일 합성 질문 집합의 첫 호출과 반복 호출에서 전체 입력, cached_tokens, 출력, 검사 호출 수·비용, 총비용과 p95 지연을 분리 비교한다. 캐시가 입력 길이를 줄인다고 가정하지 않는다. 입력·출력 각각의 Moderation과 Bedrock Guardrails, 도구 제안·대상별 추가 검사 비용을 사전 예약하고 실패도 집계한다. ApplyGuardrail은 재시도하지 않으며 응답 `usage` 단위로 비용을 정산한다. 한도 도달 시 후속 호출을 막고 진행 중인 해당 요청을 중단한다. 늦게 도착한 결과는 폐기하고 모델 호출 없이 고정 안내를 보낸다.
- VII–XI. 018 주인 전용 감사에 기존 자료 참조와 단계·결과·사유 코드·버전·시각을 최대 30일 보관하고 주인 삭제·방 삭제 시 즉시 지운다. 판정·표식은 요청 종료 시 폐기한다. 읽기 연결은 세션 종료 또는 5분 중 빠른 때, 비용 카운터는 해당 제한 창 종료 시 삭제한다. 로그는 이벤트·내부 ID·단계·결과·상태 코드와 허용 목록의 개인정보 유형 이름(FR-014)만 허용한다. 공급자 오류 문자열·응답 본문, 쿠키, 본문, 쿼리와 헤더를 제외한다. 외부 추적 금지, EC2 인스턴스 역할과 최소 IAM 권한 사용, 장기 AWS 액세스 키 환경 변수 금지, OpenAI 키 환경 분리·회전, 인증값 해시, 전 구간 TLS(서버→Bedrock은 ap-southeast-2 엔드포인트로 TLS, 교차 리전 처리는 AWS 암호화 네트워크)를 유지한다.
- HTTP와 소켓은 정확한 Origin 목록과 세션 철회를 확인한다. 쿠키 변경 요청은 CSRF도 검증한다. 신뢰 홉을 배포 경로에 맞추고 IP·계정·방별 공유 제한을 원자적으로 적용한다. HSTS·nosniff 유지, CSP는 self 기본, object와 frame-ancestors는 none, connect는 지정 API·소켓만 허용한다. 인증 응답은 no-store다.
- XII–XIV. privacy-guard 규칙과 서버 통합 테스트를 함께 변경하고 privacy 라벨과 보안 검토를 요청한다. 공급자 어댑터를 격리하고 거절·답변자 표시는 시스템 글꼴과 화면 읽기를 지원한다. 현 헌법 I·V·XI·XII로 보안 우선 원칙을 충족하므로 개정하지 않는다.

## 숨긴 값 비교의 위치 (2026-12-24 개정)

- 숨긴 값 비교는 `checkInput`에서 빼고 `checkOutput`에만 둔다. 도구 결과(`room_read`, `rooms_list`, `request_list`, `whoami`)와 AI가 쓴 글이 없는 `request_vote`는 `checkOutput`을 지나더라도 비교하지 않는다. 나머지 규칙과 외부 검사는 같다.
- 입력 검사에 들어오는 필드 중 AI가 쓴 글(`candidate_message`, `answer`, `approval_summary`)은 외부 검사에 보내기 전에 FR-012로 판정한다. 게시나 응답 저장 전에는 `checkOutput`에서 다시 판정한다.
- 판정은 `packages/privacy-guard`의 순수 함수 `checkHiddenOutput`이 하고, 서버는 주인별 숨긴 값, 공개 카드 값, 방에 보이는 글을 모아 넘긴다. 방에 보이는 글은 숨긴 값이 출력에 나왔을 때만 읽는다.
- 수동 카드의 숨긴 값은 비공개 부분에서만 모은다(041 FR-003).
- 헌법 II, IV, XII를 지킨다. 서버가 AI에 넘기는 값의 공개 범위는 바뀌지 않고, 사람이 방에 쓴 말은 010의 열람 범위로만 거른다.

## 개인정보 유형 로그 (2026-12-31 개정)

- `ai-guard-provider.ts`가 공급자 응답의 유형을 코드의 허용 목록과 대조해 정해진 이름 또는 `OTHER`로 바꾼다. 공급자가 준 문자열은 어댑터 밖으로 나가지 않는다.
- 유형은 `GuardrailResult`에만 싣고 `GuardVerdict`에는 넣지 않는다. 방 안내, 도구 결과, 감사 기록은 `GuardVerdict`로 만들므로 유형이 그쪽으로 전달되지 않는다. `ai_guard.verdict` 로그만 `pii_types` 필드로 받는다.
- 판정은 그대로이므로 `AI_GUARD_POLICY_VERSION`을 올리지 않는다. 새 의존성, DB 필드, 공개 API 변경은 없다.
- 헌법 VIII과 X를 지킨다. 저장 필드를 늘리지 않고 로그에는 허용 목록의 값만 쓴다.

## 방 읽기 입력의 이름 예외 (2026-12-31 개정)

- `ai-guard-provider.ts`가 응답을 해석할 때 이름만 차단됐는지 함께 판정해 `GuardrailResult`에 싣는다. 조건은 FR-015를 따르며 판정에 필요한 정보가 없으면 예외로 보지 않는다. 결과 자체는 지금처럼 `block`이므로 다른 경로와 새 경로는 따로 바꾸지 않아도 계속 막힌다.
- `AiGuardService.checkInput`만 경로가 `room_read`일 때 이 표시를 보고 다음 조각의 검사로 넘어간다. `checkOutput`은 표시를 보지 않는다. 호출하는 쪽에서 예외를 켜는 옵션은 두지 않는다.
- 통과하면 기존 허용 판정을 돌려주고 `ai_guard.verdict` 허용 로그에 `pii_types: ["NAME"]`을 더한다. 탐지된 문자열은 비교하거나 기록하지 않는다.
- 같은 입력의 판정이 달라지므로 `AI_GUARD_POLICY_VERSION`을 `2026-12-31.1`로 올린다. 감사 기록과 로그에서 새 규칙이 적용된 판정을 구분하고 프롬프트 캐시도 새 버전으로 나뉜다. 가드레일 설정과 게시 버전, 새 의존성, DB 필드, 공개 API 변경은 없다.
- 헌법 I, V, X, XII를 지킨다. 결정론적 서버 코드가 예외를 정하고, 두 이름은 방 읽기 결과에 없어 새로 전달되는 정보가 없으며, 허용과 차단 양쪽을 시험한다.

## 서버가 붙인 이름을 뺀 재검사 (2026-12-31 개정)

- 변경은 `AiGuardService.checkInput`에 모은다. 적용 경로와 이름 칸은 `ai-guard.service.ts`의 고정 집합으로 두고, 호출하는 쪽에 켜고 끄는 옵션을 두지 않는다. 칸은 서버 코드가 붙인 `source`로만 구분하고 글 내용에서 찾지 않는다.
- 순서는 서버 규칙 → 숨긴 값 비교 → 묶음의 모든 조각(Moderation → Bedrock) → 이름만 탐지됐으면 나머지의 모든 조각(Bedrock)이다. 재검사할 글은 묶음에서 이미 Moderation을 통과했으므로 Bedrock만 다시 부른다. 카드 갱신은 지금처럼 비공개 값을 뺀 `providerFields`를 기준으로 재검사한다.
- `ai-guard-provider.ts`는 응답의 사용량과 검사 범위가 온전한지를 `GuardrailResult`에 함께 싣는다. 이름만 탐지됐는지의 판정과 재검사의 통과 판정이 같은 조건을 쓴다. 온전하지 않은 재검사 응답은 `unavailable`과 `invalid_response`로 막는다.
- 재검사도 `runReserved`로 비용을 예약하고 정산한다. 묶음과 재검사의 결과는 `ai_guard.verdict` 한 줄로 남긴다.
- 호출하는 서비스는 고치지 않는다. 게시, 개인 언급 답장, 약속 만들기, 요청 응답, 투표, 카드 갱신, 승인 요청, 보류 승인은 모두 입력 검사 뒤 방 잠금 안에서 권한과 기한을 다시 확인한다. 재검사 도중 권한을 철회하는 시험으로 이를 고정한다.
- 같은 입력의 판정이 달라지므로 `AI_GUARD_POLICY_VERSION`을 `2026-12-31.2`로 올린다. 가드레일 설정, 새 의존성, DB 필드, 공개 API 변경은 없다.
- 헌법 I, V, VII, X, XII를 지킨다. 결정론적 서버 코드가 예외를 정하고, 이름 칸은 AI나 방에 새로 전달되지 않으며, 감사 기록을 유지하고, 로그에는 재검사 여부만 더하고, 허용과 차단 양쪽을 시험한다.
- 개인정보 처리방침은 검사 대상 문구를 외부 검사에 보낸다는 점만 설명하고 어떤 유형을 막는지는 적지 않는다. 보내는 자료와 보관 조건이 같아 고치지 않는다.

## 방 사람 이름 전달과 다른 사람 이름 가림 (2027-01-01 개정)

- `packages/privacy-guard/src/member-names.ts`에 방 사람의 이름을 낱말 단위로 구분하고 빼는 함수와 탐지 문자열을 `[이름]`으로 가리는 함수를 둔다. 글자 위치를 보존하는 정규화본에서 찾고 원문에서 바꾼다. 서버 상태와 외부 호출에 의존하지 않는다.
- `ai-guard-provider.ts`는 이름만 탐지됐고 모든 탐지에 문자열이 있을 때만 그 문자열을 `GuardrailResult`에 싣는다. `GuardVerdict`에는 넣지 않으므로 로그, 감사 기록, 도구 결과로 전달되지 않는다.
- `AiGuardService`에 방 읽기 전용 검사를 더한다. 서버 규칙은 읽기 결과 전체에, 외부 검사는 본문에만 적용하고, 통과하면 전달할 본문을 돌려준다. 본인 확인과 방 목록은 `checkOutput`의 고정 경로로 처리한다. 게시, 보류 승인, 결합 검사는 약속 요청을 만드는 글과 구분하도록 호출하는 쪽이 방 사람 이름 허용을 표시하고, 서비스가 허용 경로인지 다시 확인해 DB에서 현재 구성원을 읽는다.
- 재검사는 OpenAI Moderation을 다시 부르지 않는다. 첫 검사에서 원문이 이미 통과했다. 읽기의 외부 검사 호출은 본문 한 조각마다 지금과 같은 2회에서 최대 4회, 게시는 이름이 탐지된 검사마다 1회 늘어난다. 모두 기존 한도에 넣는다.
- 방 읽기의 입력 검사는 `fields`에 커서를 남겨 서버 규칙을 적용하고, 카드 갱신이 쓰는 기존 `providerFields`에 방 이름과 주인의 표시 이름만 넣어 커서가 외부로 나가지 않게 한다(FR-021). 형식은 도구 입력 스키마가, 방 소속은 `readWindow`가 지금처럼 확인한다. MCP와 REST가 같은 `readRoom`을 쓰므로 한 곳만 고친다.
- `AgentRoomReader.read`는 메시지와 현재 구성원 이름, 적용한 열람 범위를 함께 읽는다. 외부 검사를 마친 뒤 `deliver`가 방 잠금 안에서 요청한 연결의 권한, 열람 범위, 063의 질문 시작 시각, 통과 근거로 쓴 이름을 다시 확인하고 `read` 감사 기록을 저장한다. 외부 검사를 기다리는 동안 방을 잠그지 않는다.
- 방 목록은 모든 방 이름의 검사를 마친 뒤, `read` 감사 기록을 저장하는 트랜잭션 안에서 요청한 연결의 방 접근을 방마다 다시 확인하고 잃은 방을 뺀다. 비서 교체와 교착하지 않도록 방, 사용자, 연결 순서로 잠근다.
- 방 읽기와 방 목록의 거절은 `denied`에 행동 `read`로 기록하고 방 안내를 보내지 않는다. 웹의 기존 문구 "대화를 읽으려 했지만 막았어요"를 그대로 쓴다.
- `ChatMessage`에 칸을 더하면 외부 검사에서 빠진 칸 목록의 시험이 실패하게 해, 사용자가 쓴 값이 검사 없이 전달되지 않게 한다.
- 판정이 달라지므로 `AI_GUARD_POLICY_VERSION`을 `2027-01-01.1`로 올린다. 재검사 글에서 대체어와 서버가 가린 표시를 빼면서 `2027-01-01.2`로 올린다. 가린 자리는 이번 읽기의 본문에 없는 문자로 구분하고 전달할 때 `[이름]`으로 바꾼다. 가드레일 설정, 새 의존성, DB 필드, 공개 API와 도구 스키마 변경은 없다.
- 헌법 I, II, V, VII, VIII, X, XII를 지킨다. 결정론적 코드가 이름을 구분하고, 숨긴 값과 열람 범위의 규칙은 그대로이며, 전달한 읽기만 감사에 남고, 외부로 보내는 식별자가 줄고, 허용과 차단을 모두 시험한다.
- 개인정보 처리방침은 비서의 답변 생성에 쓰는 자료만 설명하고, 이용자가 연결한 비서가 방을 읽을 때 전달되는 자료는 따로 적지 않는다. 문구는 소유자가 확인한 뒤 별도로 고친다.

## 향후 후보 — 이번 구현 제외

기존 WebSocket으로 진행 상태만 먼저 보낸다. 서버 메모리에서 조각별 누적 검사 후 전체 검사와 커밋까지 본문을 보류한다. 이후 순번대로 나눠 보여 준다. 확정 전 요청자 취소·철회·연결 종료 시 상류 호출을 중단하고 버퍼를 폐기한다. 재연결은 확정본만 복구한다. 분할된 비밀과 마지막 조각 차단을 별도 명세에서 검증한다.

## 업계 기준을 적용한 집행 규칙

[OWASP 주입 예방 지침](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html)과 [에이전트 보안 지침](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html)을 FR-001–009에 적용한다. 프롬프트 필터는 보안 경계가 아니다. 두 모델이 모두 잘못 허용해도 서버가 자료 범위와 행동 권한을 독립적으로 강제한다.

- **자료 출처**. 서버 코드와 설정만 지시를 만든다. 클라이언트 역할·대화 이력은 거부하고 저장된 순서와 역할로 허용 범위만 재구성한다. 인용·검색 자료와 MCP 결과는 출처가 붙은 별도 JSON 필드에 넣는다. 후속 서버 지시는 분리한다. 비밀·상시 규칙·다른 방 원문은 검사 모델에도 전송하지 않는다.
- **검사본**. 표시 원문을 바꾸지 않는다. 정규화 전에 유니코드 태그·변형 선택자·폭 없는 문자·방향 제어를 검사하고 명시한 정상 조합 외에는 차단한다. 크기를 제한해 Base64·hex 후보를 검사본에서만 해석한다. 다국어 혼용과 철자 교란을 검사하되 단어 하나로 공격을 확정하지 않는다. 문서 입력을 지원할 때 숨은 레이어·메타데이터를 제외하고 보이는 본문을 검증할 수 없으면 전달하지 않는다.
- **행동**. 도구 실행 직전에도 3–4단계를 적용한다. 서버가 보관한 원래 요청과 제안된 도구·인자만 대조하고 중간 추론은 제외한다. URL·수신자·금액·ID는 전용 형식으로 검증한다. 비신뢰 자료와 민감 정보에 함께 접근하는 AI의 외부 행동은 주인이 실제 대상·인자·본문을 확인한 일회 승인에 묶는다. 권한·인자 변경이나 재사용은 거부한다. 에이전트 전달 대상은 서버 열거형으로 제한하고 방·주인 간 기억 공유와 대화에서 영구 지시로의 자동 승격을 금지한다.
- **MCP**. 도구 출처·버전·설명을 검토하고 고정한다. 클라이언트별 동의 후 단기 일회용 state를 생성하고 등록된 리디렉션 URI와 정확히 대조한다. 수신자가 다른 토큰 전달, 세션 ID 단독 인증, 포괄 범위를 금지한다. 운영 환경의 외부 조회는 HTTPS로 제한하고 리디렉션마다 사설·루프백·링크 로컬·메타데이터 목적지를 차단한다. URL을 셸에 넘기지 않는다.
- **표시와 관측**. 원시 HTML을 렌더링하지 않고 Markdown을 이스케이프한다. 원격 이미지와 허용 목록 밖 링크를 차단한다. 입력 바이트와 입출력 토큰에 상한을 두고 사용자·방·에이전트·토큰별 재시도를 합산한다. 감사에는 판정 코드와 버전만 추가하고 분류 점수·원문·오류 본문을 남기지 않는다. 지연·사용량·허용률·거절 사유 분포는 내부 집계로만 관찰하고 급변 시 경보한다. 공급자 식별자는 지원과 개인정보 검토를 거친 경우에만 주인별 HMAC으로 보낸다.
- **평가**. [NIST AI 600-1](https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.600-1.pdf)과 [MITRE ATLAS](https://atlas.mitre.org/)를 위험·시험·잔여 위험 대조에 사용한다. PR마다 버전을 고정한 promptfoo로 합성 자료와 로컬 서버를 검사한다. 외부 전송·텔레메트리·운영 키를 끄고 미실행이나 실패 시 병합을 막는다. 모델·프롬프트 변경 시 별도 승인된 격리 환경에서 실제 판정도 재평가한다. 유지보수가 중단된 의존성은 도입하지 않는다. Rebuff와 Protect AI LLM Guard는 제외한다.
