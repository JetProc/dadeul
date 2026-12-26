# 작업 — 053 프로필 사진과 아바타 색

구현은 PR #257에 병합됐다. 체크는 2026-12-24에 코드나 테스트 파일에서 근거를 확인한 것이다. 테스트를 이번에 다시 실행하지는 않았다.

## 병합된 구현

- [x] T001 `apps/server/prisma`의 `profile_photos`, `users.avatar_color` 마이그레이션(FR-003, FR-007)
- [x] T002 `apps/server/src/auth/profile-photo.controller.ts`의 업로드, 삭제, 읽기(FR-001~004)
- [x] T003 `auth.controller.ts`, `auth.schemas.ts`, `rooms.service.ts`의 사진 ID와 색 전달(US2.3, US3.1)
- [x] T004 `apps/web/src/components/ProfilePhotoEditor.tsx`, `ProfilePhoto.tsx`, `Avatar.tsx`(FR-005, FR-006)

## 자동 테스트

- [x] T005 US1.1, US1.3, US1.4 — `apps/server/test/profile-photo.e2e-spec.ts`(크기, WebP, EXIF 없음, 교체와 삭제 뒤 404)
- [ ] T006 US1.2 — 그림이 아닌 파일, SVG, 10MB 초과는 같은 e2e에 있다. 움직이는 그림과 2500만 화소 초과 테스트가 없다
- [ ] T007 US1.5 — 심사 계정의 업로드와 삭제 403 테스트가 없다
- [x] T008 US1.6 — `apps/web/src/components/ProfilePhotoEditor.test.tsx`
- [x] T028 US1.5 화면 — 심사 세션은 올리기 전에 바꿀 수 없다고 알리고, 오류 코드 없는 403은 다시 시도 대신 같은 문구를 보인다. CSRF 거부와 일반 계정은 그대로다 — `apps/web/src/components/ProfilePhotoEditor.test.tsx`. 서버 403 테스트는 T007에 남는다
- [x] T009 US2.1~US2.3 — `profile-photo.e2e-spec.ts`(401, 방 참여 전후와 퇴장 뒤 404)
- [ ] T010 US2.4 — e2e가 `no-store`만 확인한다. `nosniff` 단언이 없다
- [x] T011 US3.1, US3.2 — `apps/server/test/auth.e2e-spec.ts`(색 저장, 9는 400, 구성원 응답)
- [x] T012 US3.3 — `apps/web/src/api/live-room-api.test.ts`에서 8색 전체 배정, 사용자별 일관성, 직접 고른 색 유지를 확인했다(2026-12-26).
- [x] T013 US4.1 — `profile-photo.e2e-spec.ts`의 탈퇴 뒤 행 없음
- [ ] T014 AI 연결 토큰으로 사진 주소를 읽지 못하는지 확인하는 테스트가 없다

## 백업 복원 뒤 사진 재삭제

T016의 해결 방법이다. 모두 구현하고 확인하면 T016도 체크한다.

- [x] T023 `apps/server/prisma`에 `profile_photo_deletions`와 삭제, 교체 트리거 마이그레이션을 더하고, 삭제, 교체, 탈퇴마다 해시와 시각만 남는지 `apps/server/test/profile-photo.e2e-spec.ts`로 확인한다(FR-010)
- [x] T024 `deploy/restore.sh`가 사진 기록을 확보하고 다시 적용한다. 실제 스크립트로 US5.1~US5.6을 `apps/server/test/account-deletion-restore.e2e-spec.ts`에서 확인한다(FR-011, FR-012, FR-013)
- [x] T025 8일이 지난 기록의 자동 정리와 경계, 로그를 `apps/server/test/account-deletion.e2e-spec.ts`와 `apps/server/src/chat/account-deletion-purge.spec.ts`로 확인한다(US5.7, FR-012, FR-013)
- [x] T026 `deploy/README.md`의 복구 안내에 사진 삭제 기록을 적는다
- [ ] T027 공개 개인정보 처리방침에 사진 삭제 기록의 항목과 보관 기간을 적을지, 문구를 어떻게 할지 정한다(주인 결정)

## 남은 일

해결 방법은 여기서 정하지 않는다. 동작을 바꾸면 이 명세를 함께 고친다.

- [x] T015 사진 업로드와 삭제에 035 FR-017의 세션 변경 보호를 적용하고 거부와 허용을 시험한다(US1.7, FR-008) — `apps/server/test/profile-photo.e2e-spec.ts`, 웹이 토큰을 보내는지는 `apps/web/src/components/ProfilePhotoEditor.test.tsx`
- [x] T016 백업 뒤에 지우거나 바꾼 사진이 복원으로 되살아나는 문제를 정한다. T023~T026으로 해결했다
- [x] T017 업로드 횟수를 한 사람당 1분에 10번으로 제한한다(US1.8, FR-009) — `apps/server/test/profile-photo.e2e-spec.ts`
- [ ] T018 부적절한 사진이나 남의 얼굴 사진을 신고하고 내리는 방법을 정한다(현재 없음, 주인 결정)
- [ ] T019 고른 아바타 색을 기본 색으로 되돌리는 방법이 필요한지 정한다
- [ ] T020 다른 사람이 사진이나 색을 바꿔도 실시간 알림이 없다. 다음 방 조회 때 반영되는 지금 동작을 유지할지 정한다
- [ ] T021 `PATCH /auth/me`(이름, 아바타 색)에도 세션 변경 보호를 적용할지 정하고 시험한다(T015에서 나눔)
- [ ] T022 서버 전체에서 동시에 처리하는 이미지 수를 제한할지 정한다(T017에서 나눔)
