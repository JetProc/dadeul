# 구현 계획 — 053 프로필 사진과 아바타 색

PR #257에서 병합된 구현의 기록이다. 새 코드는 없다.

## 구현 방식

| 영역               | 위치                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| 업로드, 삭제, 읽기 | `apps/server/src/auth/profile-photo.controller.ts` (`PUT`/`DELETE /auth/me/photo`, `GET /profile-photos/:id?size=thumb`) |
| 내 정보와 색 저장  | `apps/server/src/auth/auth.controller.ts`, `auth.schemas.ts` (`GET`/`PATCH /auth/me`)                                    |
| 방 구성원 응답     | `apps/server/src/chat/rooms.service.ts`, `packages/room-protocol/src/chat.ts` (`photo_id`, `avatar_color`)               |
| 저장               | `apps/server/prisma/migrations/20261227000000_profile_photos`, `20261228000000_avatar_color`                             |
| 화면               | `apps/web/src/components/ProfilePhotoEditor.tsx`, `ProfilePhoto.tsx`, `Avatar.tsx`                                       |

- 새 의존성: 서버 `sharp` 0.35.6(Apache-2.0, 함께 설치되는 libvips는 LGPL-3.0-or-later), 웹 `react-easy-crop`(MIT). #257의 다른 새 의존성은 이 기능 범위가 아니다.
- 이미지는 데이터베이스 `BYTEA`에 둔다. 객체 저장소나 외부 CDN을 쓰지 않는다.
- 웹은 인증 요청으로 받은 바이트를 객체 URL로 보여 주고 조회 캐시를 남기지 않는다(`gcTime: 0`). 창으로 돌아올 때 다시 확인한다.

## 헌법 점검

| 원칙  | 결과                                                                                          |
| ----- | --------------------------------------------------------------------------------------------- |
| I, V  | 사진과 색은 AI 전달 경로에 없다. privacy-guard 변경 없음                                      |
| II    | 위임 카드의 공개 필드가 아니다. 올리기 전에 볼 수 있는 사람을 화면에 알린다                   |
| VIII  | 원본과 EXIF를 저장하지 않는다. 백업 복원 시 재삭제는 남은 일(T016)                            |
| IX, X | 제3자 텔레메트리 없음. 사진 내용을 기록하지 않는다                                            |
| XI    | 아래 보안 검토. 사진 업로드와 삭제는 CSRF 검사를 한다(T015). `PATCH /auth/me`는 남은 일(T021) |
| XII   | 개인정보 guard 변경 아님. 허용과 차단 e2e가 있다                                              |

## 보안 검토

#257은 `apps/server/src/auth`를 바꿨지만 보안 검토 절이 없었다. 2026-12-24에 코드를 읽고 적는다.

- [x] 비밀 값: 새 비밀 값이나 환경 변수가 없다.
- [x] 인증 정보 저장: 새 인증 정보를 저장하지 않는다.
- [x] 로그: 컨트롤러가 사진 바이트나 파일 이름을 기록하지 않는다.
- [x] 접근 통제: 전역 `AuthGuard`로 로그인을 요구하고 읽기는 본인과 같은 방 사람으로 제한한다. 없는 ID와 권한 없는 ID는 같은 404다.
- [x] 입력 검증: 크기, 화소, 형식, 장 수를 제한하고 다시 인코딩한다. 색은 zod로 1~8을 검사한다.
- [x] 세션 변경 보호(사진): `PUT`/`DELETE /auth/me/photo`는 035 FR-017의 `assertSessionWrite`(CSRF 토큰과 정확한 Origin)를 부른다.
- [ ] 세션 변경 보호(이름과 색): `PATCH /auth/me`는 `assertSessionWrite`를 부르지 않는다. 쿠키 요청은 `AuthGuard`가 허용 목록 밖 Origin만 거부하고 Origin이 없으면 통과시킨다(T021).
- [x] 업로드 횟수: 기존 `RateLimiter`(메모리, 1분 창)로 한 사람당 1분에 10번이다. 서버 프로세스가 하나라는 전제는 기존 사용처와 같다.
- [ ] 동시 이미지 처리 수의 제한이 없다(T022).
- [x] 통신과 텔레메트리: 새 통신 구간이 없고 기존 TLS 경로를 쓴다.
