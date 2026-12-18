# 위협 모델과 정적 점검

기준 main 7486821. 악의적인 구성원, 오염된 카드·연결 AI, 탈취되거나 철회된 세션이 서버 경계를 넘어 공개 범위, 도구 권한, 비용과 감사 기록을 침해할 수 있다. 외부 모델 내부와 실제 운영 설정은 확인하지 않았다. 아래 경로는 apps/server/src 기준이다.

| 우선순위와 경계 | 확인한 통제와 빈틈                                                                                                                                                                                                                     | 대응   |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| P0 생성         | proxy/proxy-model.ts는 고정 지시와 공개 카드·이름·질문 JSON을 분리한다. proxy-runtime.ts에서 모든 필드의 주입 판정 없이 reply에 도달한다.                                                                                              | T01–03 |
| P0 게시         | mcp/mcp.module.ts와 대리인은 chat/messages.service.ts로 모인다. privacy/output-gate.ts가 쓰는 packages/privacy-guard/src/output-filter.ts는 전화·주소·계좌·카드·다른 방 복사를 찾지만 내부 지시 유출과 주입은 검사하지 않는다.         | T02–04 |
| P0 재게시       | privacy/held-messages.service.ts의 publish는 최신 문맥을 다시 검사하나 원문 승인에 다른 방 복사 예외가 있다. 이전 입력 판정과 현재 권한을 묶는 공통 증명이 없다. 036 모두 호출도 별도 검증 대상이다.                                   | T04    |
| P1 인증과 비용  | auth/{cookies,crypto,session.service}.ts는 HttpOnly와 해시 기반 철회 세션을 쓴다. mcp/mcp.controller.ts의 제한기는 프로세스별이며 대리인 일일 감사 건수 조회는 동시 예약이 아니다. 장기 연결 중 철회와 다중 인스턴스 초과 위험이 있다. | T05    |
| P1 웹           | main.ts는 허용 출처와 credentials를 쓰고 http-setup.ts는 프록시 홉을 설정한다. 루트 deploy/Caddyfile에는 HSTS와 nosniff가 있으나 CSP가 보이지 않는다. HTTP CORS만으로 소켓 접근은 보장되지 않는다.                                     | T05    |
| P1 비밀과 로그  | proxy-model.ts는 환경 키와 store:false를 쓴다. proxy-runtime.ts는 본문 대신 ID와 상태를 남기지만 공급자 코드와 오류 이름은 외부 문자열이다. 새 스트림·예외·프록시 로그에서도 원문 배제가 필요하다.                                     | T05–07 |
| P2 비용과 표시  | 현재 reply는 완성 문자열을 돌려준다. 명시적 캐시 구획, 적중 측정과 중단 가능한 본문 스트림이 없다.                                                                                                                                     | T06–07 |

## 2026-12-18 공급자 변경 조사

[OpenAI 데이터 정책](https://developers.openai.com/api/docs/guides/your-data)에 따라 Decisions API는 기본 남용 모니터링 로그를 최대 30일 보관하고 Zero Data Retention(ZDR)은 자격을 갖춘 조직이 OpenAI의 승인을 받은 경우에만 가능하므로 소유자가 AWS Bedrock Guardrails(ap-northeast-2 서울 리전, Standard tier)의 ApplyGuardrail로 교체를 결정했다. 결정론적 TypeScript 규칙과 OpenAI Moderation(무보관)은 유지하고, Bedrock Guardrails는 입력(도구·MCP 결과 포함)에서 프롬프트 공격·유해 콘텐츠·개인정보(PII)를, 생성 출력에서 유해 콘텐츠·개인정보(PII)를 판정한다. 출력 프롬프트 공격 필터는 NONE이며 TypeScript 출력 규칙이 생성 출력의 주입·유출·숨긴 값·외부 링크를 막는다. 스테이징 EC2가 `ap-southeast-2`에 있어도 Bedrock 클라이언트 리전은 `ap-northeast-2`로 명시하고, EC2 인스턴스 역할 정책은 서울 리전 가드레일 ARN의 `bedrock:ApplyGuardrail`만 허용한다. 컨테이너가 IMDSv2로 역할 자격 증명을 받도록 메타데이터 홉 제한 2를 전제로 하며 환경 변수에 장기 AWS 액세스 키를 두지 않는다. 가드레일 정의는 `infra/`의 코드로만 관리하고 이번 명세 PR과 구현 PR에서는 AWS에 적용하지 않는다. 위 조사 표의 Decisions 관련 표현은 T10–T16에서 대체한다.
