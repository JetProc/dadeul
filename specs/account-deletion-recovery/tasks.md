# 작업 — 서버 안내 문장 속 이름과 탈퇴한 사람의 열린 투표 (#335)

[명세](spec.md)의 "서버 안내 문장과 열린 투표" 시나리오 번호를 따른다. 이전 작업(#130, #241)은 소급해 적지 않는다.

- [x] T001 이름이 든 안내 문장에 대상 계정을 저장하고, 탈퇴할 때 이름을 지우고, 확정할 사람이 없는 요청을 취소하는 마이그레이션 `apps/server/prisma/migrations/`
- [x] T002 안내 문장을 저장하는 서버 코드에서 대상 계정을 넘긴다 `apps/server/src/proxy/`, `apps/server/src/privacy/`, `apps/server/src/scheduling/`
- [x] T003 탈퇴와 방장 퇴장 때 취소 안내와 상태를 열린 화면에 보낸다 `apps/server/src/chat/`
- [x] T004 시나리오 1, 2 자동 테스트: 다섯 문장의 이름이 바뀌고 응답 항목, 사람과 AI의 글, 이름이 같은 사람의 문장은 그대로다 `apps/server/test/withdrawn-name-notice.e2e-spec.ts`
- [x] T005 시나리오 3 자동 테스트: 적용 전 문장은 확실한 것만 바뀐다 `apps/server/test/withdrawn-name-notice.e2e-spec.ts`
- [x] T006 시나리오 4, 5 자동 테스트: 방장이 있으면 남고, 확정할 사람이 없으면 취소된다 `apps/server/test/withdrawn-name-notice.e2e-spec.ts`
- [x] T007 시나리오 6 자동 테스트: 실제 `deploy/restore.sh`로 두 번 복구해도 결과가 같다 `apps/server/test/withdrawn-name-notice.e2e-spec.ts`
- [x] T008 `deploy/README.md`의 복구 설명에 반영한다
