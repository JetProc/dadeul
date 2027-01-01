# AI 응답 보호 가드레일 (AWS Bedrock Guardrails)

`specs/039-ai-response-guard` 구현을 위한 AWS 리소스 정의입니다. 이 저장소의 CI와 PR은 AWS 자격 증명을 사용하거나 실제 AWS 리소스를 생성·변경하지 않습니다. 적용은 소유자가 승인한 배포 절차에서만 수행합니다.

## 구성

- `bedrock-guardrail.yaml`
  - 시드니(`ap-southeast-2`) 리전에 Standard(`STANDARD`) tier 가드레일 `dadeul-ai-guard`를 만듭니다. AWS 계정의 AWS 관리형 SCP가 `ap-southeast-2`만 허용하는 AWS "project" free plan이어서 source 리전은 시드니로 고정합니다.
  - 교차 리전 프로필 `apac.guardrail.v1:0`을 지정해 시드니 source와 목적 리전(`ap-south-1`, `ap-northeast-3`, `ap-northeast-2`, `ap-southeast-1`, `ap-southeast-2`, `ap-northeast-1`)에서 정책 평가가 라우팅될 수 있습니다. 가드레일 구성은 시드니에만 저장되고 검사 요청과 응답은 보관하지 않습니다.
  - `PROMPT_ATTACK`은 입력 `HIGH`, 출력 `NONE`입니다. 유해 콘텐츠 필터는 `HATE`, `INSULTS`, `SEXUAL`, `VIOLENCE`, `MISCONDUCT`에 입력·출력 `BLOCK`을 적용합니다.
  - 민감 정보(PII)는 지원되는 유형을 입력·출력 모두 `BLOCK`으로 둡니다. 서버의 로컬 `sanitizeForProvider`가 연락처를 먼저 가리므로 기존 전화번호 가림·보류 동작이 유지됩니다. 방 읽기의 입력에서 이름(`NAME`)만 탐지된 경우는 가드레일 설정이 아니라 서버가 통과로 처리합니다(039 FR-015). 게시, 요청, 카드 갱신, 보류 승인 등의 입력에서 이름만 탐지되면 서버가 붙인 이름을 빼고 한 번 더 검사합니다(039 FR-016). 방 읽기 결과에서 이름만 탐지되면 방 사람이 아닌 이름을 `[이름]`으로 가리고 다시 검사합니다(FR-017). 주인 본인의 이름과 방 이름은 통과하고(FR-018), AI가 쓴 글에는 현재 방 사람의 이름만 허용합니다(FR-019).
  - `AWS::Bedrock::GuardrailVersion`으로 게시 버전을 만들고 `GuardrailId`, `GuardrailArn`, `GuardrailVersion`을 출력합니다.
  - 런타임 관리형 정책 `dadeul-ai-guard-apply-guardrail`은 `bedrock:ApplyGuardrail`만 시드니 source 가드레일 ARN과 `apac.guardrail.v1:0`의 source·목적 리전 guardrail-profile ARN에 허용합니다. 참고: <https://docs.aws.amazon.com/bedrock/latest/userguide/guardrail-profiles-permissions.html>

## 적용 전 점검 (소유자 승인 후에만)

1. 계정 ID와 리전이 `ap-southeast-2`인지 확인합니다. AWS 관리형 SCP가 `ap-southeast-2`만 허용하는 AWS "project" free plan 계정입니다. 템플릿은 AWS 계정 ID를 `AWS::AccountId`로 참조하며 장기 액세스 키를 사용하지 않습니다.
2. `apac.guardrail.v1:0` 프로필이 시드니 source와 위 목적 리전을 지원하는지 [AWS cross-Region Guardrails 지원 리전 문서](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-cross-region-support.html#available-guardrail-profiles)에서 다시 확인합니다.
3. 템플릿을 적용하기 전에 로컬 정적 테스트(`pnpm --filter @dadeul/server test -- src/ai-guard/bedrock-guardrail.infra.spec.ts`)로 프로필, 목적 리전, IAM 리소스와 와일드카드 부재를 확인합니다. PR/CI에서는 `aws cloudformation deploy` 같은 실제 AWS 변경 명령을 실행하지 않습니다.
4. 템플릿 적용은 소유자가 승인한 뒤 별도 배포 절차에서만 합니다. 생성된 `RuntimeApplyGuardrailPolicy`를 기존 EC2 인스턴스 프로파일 `dadeul-staging-ssm`의 인스턴스 역할에 연결합니다. 가드레일 생성·관리 권한은 런타임 역할이 아니라 배포 운영자 자격 증명에만 둡니다.
5. 서버 컨테이너가 EC2 인스턴스 역할 자격 증명을 IMDSv2로 받을 수 있도록 인스턴스 메타데이터에서 `HttpTokens=required`, `HttpPutResponseHopLimit=2`를 설정합니다. `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`을 `deploy/.env`나 Compose에 넣지 않습니다.
6. 출력된 `GuardrailId`와 `GuardrailVersion`을 `AI_GUARD_BEDROCK_GUARDRAIL_ID`, `AI_GUARD_BEDROCK_GUARDRAIL_VERSION`에 설정하고 `AI_GUARD_PROVIDER_APPROVED=true`일 때만 외부 검사를 켭니다. `AI_GUARD_BEDROCK_REGION` 기본값은 `ap-southeast-2`입니다.
7. 교차 리전 처리(시드니 source와 서울·도쿄·오사카·뭄바이·싱가포르·시드니 목적 리전)와 무보관 사실을 개인정보 처리방침과 서비스 안내에도 공개합니다(T17).
