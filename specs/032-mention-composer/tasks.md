# 작업 — 입력창 멘션과 AI 응답

## 준비

- [ ] T001 360·390px 정적 시안 승인 후 구현을 시작한다.

## 자동 테스트

- [ ] T002 apps/mobile/src/mentions.test.ts 및 apps/web/src/mentions.test.ts에서 AS01 포커스 복귀와 키보드 선택, AS02 세 검색어와 빈 칸, AS03 칩 접근성 이름과 한 번 삭제, 한도 복원을 검증한다.
- [ ] T003 apps/server/test/mentions.spec.ts에서 AS06 개별 3개 성공, 4개와 혼합 거절, 전체 단독 성공, 권한 상실 거절과 기존 015·021·028 정책 유지를 검증한다.
- [ ] T004 apps/server/test/mention-evidence.spec.ts에서 AS05 미확인·위조·다른 요청 기록은 표시 근거 없음, 실제 확인과 일정 확인은 각각 올바른 종류 반환을 검증한다.
- [ ] T005 apps/mobile/src/replies.test.ts 및 apps/web/src/replies.test.ts에서 AS04 단계 미상과 29·30초 경계, 부분 완료, 실패 재시도와 늦은 답 중복 방지, AS05 카드 설명과 근거별 문구를 검증한다.

- [ ] T009 apps/web/src/profile.test.ts 및 apps/mobile/src/profile.test.ts에서 AS07 연결 확인 후 배경색 8가지·같은 말풍선 윤곽의 표정 8가지와 이름 저장, AS08 화면별 동일 아바타와 상세 전용 공급자 표시, AS01–02 입력창 좌표 유지와 그룹 순서 및 독립 선택을 검증한다.
- [ ] T010 apps/server/test/profile.spec.ts에서 AS07–08 타인 수정·잘못된 선택 거절, 연결 해제 시 삭제 및 추가 연결 미생성을 검증한다.

## 구현 및 마무리

- [ ] T006 T002–005 및 T009–010 실패 확인 후 공통 계약과 서버 검증, 상태 연결을 구현한다.
- [ ] T007 T006 이후 프로필 설정과 저장, 입력창, 시트, 칩과 응답 표시를 연결한다.
- [ ] T008 두 폭에서 접근성과 브랜드 사용을 점검하고 lint, typecheck, test 및 독립 리뷰 결과를 확인한다.
