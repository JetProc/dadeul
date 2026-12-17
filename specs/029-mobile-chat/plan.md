# 구현 계획

기존 웹의 목록, 메시지 행, 대화 로그, 카드와 입력창을 조정한다. Expo WebView의 화면과 웹은 같은 컴포넌트를 사용한다. 시간과 날짜는 기존 sentAt과 이용자 현지 시간대를 사용한다. 시스템 알림과 날짜 구분이 중복되지 않게 확인한다.

## 디자인 판단 기준

- [Impeccable](https://github.com/pbakaus/impeccable)을 우선한다. 360px에서 제목과 동작의 충돌, 말풍선 대비, 터치 영역, 카드의 긴 내용 순으로 점검한다.
- [unslop-anything](https://github.com/erkamyaman/unslop-anything)의 모바일 목록 점검을 적용해 대화 행의 제목과 미리보기를 먼저 읽을 수 있도록 한다.
- [Hallmark](https://github.com/Nutlope/hallmark)의 접근성 기준을 적용해 키보드 포커스와 좁은 화면에서 실제 동작에 도달하는지 확인한다.
- [Anthropic frontend-design](https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md)의 콘텐츠 위계 원칙을 카드에 적용한다. 카드의 결정 대상과 가능한 행동을 구분한다.

## 헌법 점검

외부 스킬의 설치나 런타임 의존성 없이 적용한다. 사용자 식별, 공개 범위, 위임 승인, 카드 저장 계약은 기존 경로를 사용한다.

멘션 제안은 기존 소유자 ID 전송 경로를 사용한다. 운영 방 상세에는 사람 목록만 있으므로 다른 사람의 현재 AI 연결 여부를 과거 발언으로 추정하지 않는다. 캘린더 승인 기록은 현재 계정의 기존 승인 응답을 사용한다. 대화에 공개된 시스템 메시지와 개인 승인·연결 화면의 상태를 각각 원래 공개 범위 안에서 표시한다.
