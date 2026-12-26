# 빈 방 안내 작업

T004는 WebKit과 Chromium의 모바일 화면에서 확인했다. iOS와 Android 실기기 및 화면 낭독기 검증은 남아 있다.

- [x] T001 `ChatRoomPage.test.tsx`에서 US1.1·2의 단독 방, 켜짐·꺼짐·미확인, 설정 복귀와 메뉴 동선을 실패 테스트로 추가한다.
- [x] T002 `RoomMembersLive.test.tsx`와 `ChatRoomReadOnly.test.tsx`에서 US1.3·4의 입장, 메시지 도착, 방 전환, 오류, 읽기 전용과 쓰기 요청 0건을 검증한다. 같은 방 ID에서 계정을 A에서 B로 바꾼 뒤 B의 조회 중과 완료 후에 A의 캐시나 늦게 도착한 응답이 안내에 반영되지 않는지 확인한다. 두 계정의 허용 상태는 서로 다르게 둔다.
- [x] T003 ChatRoomPage.tsx에 FR-001~003을 적용하고 위 테스트와 `RoomAiAccess.test.tsx`, `RoomEntryInvite.test.tsx`를 통과시킨다.
- [ ] T004 iOS와 Android에서 320·390px, 글자 200%, 키보드와 화면 낭독 순서, 메뉴 터치 영역(44pt·48dp)을 확인하고 visual-verdict로 캡처를 검토한다.
- [x] T005 pnpm lint, pnpm typecheck, pnpm test를 실행한다.
