# 작업 — 입력창 멘션과 AI 응답

모바일 앱은 apps/web을 WebView에서 표시한다. apps/mobile/README.md에 따라 제품 화면과 테스트는 웹에서 공유한다.

## 준비

- [x] T001 360·390px 정적 시안 승인 후 구현을 시작한다.

## 자동 테스트

- [x] T002 apps/web/src/components/Mentions.test.tsx에서 AS01 시트 포커스 복귀와 키보드 선택, AS02 정렬과 검색, AS03 칩 삽입·삭제와 한도를 검증한다.
- [x] T003 apps/server/src/chat/mentions.spec.ts와 apps/server/test/chat.e2e-spec.ts에서 AS06 개별 3개 허용, 4개와 혼합 거절, 전체 단독 성공, 연결·구성원 검증과 기존 정책을 확인한다.
- [x] T004 apps/server/src/chat/mentions.spec.ts에서 AS05 미확인·위조·다른 답의 확인 기록을 거절하고 같은 방·소유자·답의 확인만 전달하는지 검증한다.
- [x] T005 apps/web/src/components/Mentions.test.tsx와 AiTextRow.test.tsx에서 AS04 30초 경계와 대상별 재시도, AS05 근거별 문구를 검증한다. apps/server/test/chat.e2e-spec.ts에서 재시도 시 원문이 중복되지 않음을 검증한다.
- [x] T009 apps/web/src/pages/AgentConnectionsPage.test.tsx 및 ChatRoomPage.test.tsx에서 AS07 프로필 3단계와 저장, AS08 AI 아바타와 이름을 확인한다.
- [x] T010 apps/server/test/chat.e2e-spec.ts에서 AS07–08 타인 수정·잘못된 선택 거절, 연결 해제 시 삭제를 검증한다.

## 구현 및 마무리

- [x] T006 서버 입력 계약 실패를 확인하고 공통 계약과 서버 검증, 상태 연결을 구현한다.
- [x] T007 T006 이후 프로필 설정과 저장, 입력창, 시트, 칩과 응답 표시를 연결한다.
- [x] T008 두 폭에서 접근성과 브랜드 사용을 점검하고 lint, typecheck, test 및 독립 리뷰 결과를 확인한다.
