# 작업 — 승인 요약 재확인

명세가 병합된 뒤 구현 PR에서 수행한다. 수용 시나리오별 검증을 통과한 작업만 체크한다.

- [x] T001 US1.1 — `apps/server/test/mcp.e2e-spec.ts`, `apps/server/test/scheduling.e2e-spec.ts` — 동일 요약 순차 및 병렬 요청이 같은 ID를 반환하고 주인 조회의 만료 시각이 유지되며 대기 행은 하나인지 검사한다.
- [x] T002 US1.2 — `apps/server/test/scheduling.e2e-spec.ts` — A의 대기 및 승인 상태 각각에서 B가 새 ID로 대기하고, A 결정 및 B 실행이 거부되는지 검사한다. A→B→A가 이전 승인 ID를 되살리지 않는지 검사한다.
- [x] T003 US1.3 — `apps/server/test/scheduling.e2e-spec.ts` — 다른 두 요약, 변경과 승인, 변경과 소비 경합에서 한 순서로 처리된다. 커밋 후 현재 요약에 대한 유효 요청은 하나이며 이미 실행한 행동을 되돌리지 않는다.
- [x] T004 US1.4 — `apps/server/test/scheduling.e2e-spec.ts`, `apps/server/test/mcp.e2e-spec.ts` — 가짜 시계로 기한 직전·정각과 잠금 대기 후 경계를 확인한다. 주인·방·행동 종류·요청 ID 격리와 비구성원·교차 방 요청 ID 거부를 확인한다.
- [x] T005 US1.5 — `apps/server/test/mcp.e2e-spec.ts`, `apps/server/test/proxy.e2e-spec.ts` — 최초·재시도의 텍스트 및 구조화 응답과 다른 주인의 조회에서 요약이 빠지고 본인 화면에는 있는지 확인한다. 방 메시지·이벤트·허용 목록 로그·푸시 본문에 합성 요약이 없는지 확인한다.
- [x] T006 US1.6 — `apps/server/test/scheduling.e2e-spec.ts` — 캘린더 공식 요약·확정 후보를 대조해 옛 승인으로 바뀐 내용을 다운로드하지 못한다. 같은 내용의 정상 다운로드와 017 S-08의 주인 재요청 경로·상한·기존 종결 승인 보호를 확인한다.
- [x] T007 US2.1 — `apps/server/test/mention-all.e2e-spec.ts` — 상시 규칙이 있는 확정 질문과 혼합 멘션에서 주인 전용 맡기기만 열리고 개인 승인, 방 안내 및 비공개 값 노출은 0건인지 확인한다.
- [x] T008 US2.2 — `apps/server/test/proxy.e2e-spec.ts` — 같은 가짜 카드의 개인 멘션은 실제 종류에 맞는 승인과 기존 고정 안내를 생성한다. 같은 요약은 합치고 수정된 요약은 직접 재확인해야 한다.
- [x] T009 서버 승인 범위·현재 요약·동시성·만료 검증을 구현하고 T001–T006을 통과시킨다.
- [x] T010 @모두와 개인 멘션 승인 분기 및 노출 경계를 검증하고 T007–T008을 통과시킨다.
- [x] T011 격리 DB에서 마이그레이션 정합성과 승인·스케줄링·MCP·대리인·@모두 관련 통합 테스트를 실행한다. `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`도 확인한다.

## 근거 보완

구현 병합 뒤 시나리오와 테스트를 다시 대조해 비어 있던 근거를 채웠다. 제품 동작은 바꾸지 않았다.

- [x] T012 US1.2·US1.3·US1.4·US1.5 — `apps/server/test/scheduling.e2e-spec.ts` — 방 잠금 대기 순서를 고정해 승인과 변경이 어느 쪽부터 커밋돼도 A→B→A에서 예전 승인 ID가 살아나지 않는지 확인한다. 승인된 일정의 ICS 소비가 기한 1ms 전에는 성공하고 정각에는 거부되며 만료된 행이 다시 쓰이지 않는지 확인한다. 승인 요약이 실시간 이벤트·로그·방 메시지에 없는지 확인한다.
