# 작업 — 모바일 셸과 네이티브 브리지

**입력** — [기능 명세](./spec.md), [구현 계획](./plan.md)

## 선행 조건

- [ ] T001 명세 병합 뒤 작업한다. 웹 라우팅 소유 범위를 조율한다. 모듈 도입이나 외부 검증이 필요한 작업은 해당 권한을 확인한다.

## 사용자 이야기 1 — 모바일에서 웹 앱 열기

- [x] T002 [US1] US1.1 — `apps/mobile/src/config.test.ts`, `apps/mobile/src/Shell.test.tsx` — 빌드 설정 주소, 개발 주소, 같은 출처 로드와 외부 이동을 확인한다.
- [x] T003 [US1] US1.2 — `apps/mobile/src/Shell.test.tsx` — 최초 로딩, 연결 오류, 재시도, 로드 성공 뒤 웹 복귀를 확인한다.
- [x] T004 [US1] US1.3 — `apps/mobile/src/Shell.test.tsx` — Android에서 이력이 있으면 `goBack`을 호출하며, 없으면 시스템 기본 동작이 가능한지 확인한다.
- [x] T005 [US1] US1.4 — `apps/mobile/src/Shell.test.tsx`, `apps/web/src/layout-regression.test.tsx` — 대표 상·하단 안전 여백에 대해 셸의 전체 화면 구성과 웹 입력 영역의 여백 규칙을 확인한다. 실제 화면 검증은 T017에서 수행한다.
- [x] T006 [US1] US1.5 — `apps/mobile/test/build-profiles.test.ts` — `eas.json`의 개발·프리뷰·운영 프로필을 파싱하고 자격 증명 값이 포함되지 않았는지 확인한다.
- [x] T007 [US1] 앱 설정, 셸 상태·이력 처리·안전 여백 구성과 빌드 프로필을 구현하고 T002–T006을 검증한다.

## 사용자 이야기 2 — 방 링크로 돌아오기

- [x] T008 [US2] US2.1 — `apps/mobile/src/Shell.test.tsx`, `apps/web/src/native-deeplink.test.tsx` — 실행 중 링크와 최초 링크를 각각 전달하면 앱이 준비된 뒤 같은 방으로 이동하는지 확인한다.
- [x] T009 [US2] US2.2 — `apps/mobile/src/Shell.test.tsx`, `apps/web/src/native-deeplink.test.tsx` — OAuth → 방 이벤트 제외, 형식 오류 → 이동 없음, 비구성원 → 기존 접근 거절을 확인한다.
- [x] T010 [US2] 셸 이벤트를 기존 웹 라우팅 및 방 접근 검사에 연결하고 T008–T009를 검증한다.

## 사용자 이야기 3 — 네이티브 알림 받기

- [ ] T011 [US3] US3.1 — `apps/mobile/src/native-handlers.test.ts` — 권한 승인과 토큰 반환, 권한 거절·토큰 부재와 `null`, 플랫폼 값과 모듈 오류를 확인한다.
- [x] T012 [US3] US3.2 — `apps/mobile/src/Shell.test.tsx` — 합성 수신·탭 이벤트를 각각 `opened: false`와 `opened: true`로 전달하고 셸 해제 시 구독을 제거하는지 확인한다.
- [ ] T013 [US3] 승인된 모듈 도입과 토큰 제공 방식이 준비되면 T011–T012의 실패를 확인한 뒤 네이티브 알림 경계를 연결한다.

권한 조회·요청, 미지원과 권한 오류, 토큰 부재 응답은 자동 검증했다. 토큰 제공 방식이 승인되면 T011의 토큰 반환 및 발급 오류와 T013의 실제 토큰 획득을 검증한다.

## 사용자 이야기 4 — 햅틱 피드백 받기

- [ ] T014 [US4] US4.1 — `apps/mobile/src/native-handlers.test.ts` — 충격 강도 세 가지와 알림 유형 세 가지가 각 네이티브 호출로 매핑되는지 확인한다.
- [ ] T015 [US4] 모듈 도입 승인 뒤 T014의 실패를 확인하고 햅틱 처리기를 연결한다. 햅틱 지원 iOS·Android 기기에서 실제 피드백을 확인한다.

## 통합 검증

- [x] T016 모바일·브리지·관련 웹 테스트와 `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`를 실행한다. Expo 설정 확인 및 iOS·Android 로컬 export를 수행한다.
- [ ] T017 iOS·Android에서 로컬 웹 서버, 외부 브라우저 전환, 오프라인 복구, 앱 링크와 안전 여백을 확인한다. Android 뒤로 가기를 확인하고 실제 확인한 항목과 미확인 항목을 구현 PR에 기록한다.

셸의 URL과 출처 경계를 먼저 검증한다. 방 이동과 알림은 안정된 브리지 수신 경계 위에 연결한다. 햅틱은 모듈 도입 승인 뒤 독립적으로 검증할 수 있다.
