# 063 받은편지함 화면 확인

2027-01-01, 로컬 서버와 PostgreSQL에 합성 계정 두 개를 만들고 빌드한 웹을 Playwright 1.62.0의 Chromium과 WebKit으로 조작했습니다.
즉시 답 모델과 게시 전 검사는 가짜 구현이고, 외부 AI 앱 주소는 브라우저에서 빈 화면으로 대신했습니다.

## 조작 결과

두 브라우저에서 아래 흐름이 모두 통과했습니다.

| 확인한 것 | 결과 | 화면 |
| --- | --- | --- |
| 첫 화면에서 개수를 보고 한 번 눌러 열기 | 통과 | [home](home.png) |
| `@모두` 질문이 10초 뒤 새로고침 없이 맡길 수 있게 바뀜 | 통과 | [waiting](waiting.png) |
| 키보드로 맡기기. 방과 메시지 ID, 안내문만 복사하고 게시와 AI 읽기는 0건 | 통과 | [handed-off](handed-off.png) |
| 답이 보류되면 '내 확인 필요'. '확인하기'를 누르면 '확인할 것' 제목에 초점 | 통과 | [needs-review](needs-review.png), [pending-focus](pending-focus.png) |
| 승인하면 '답변 게시됨' | 통과 | [access-off](access-off.png) |
| 치우기. 실패하면 항목이 남고, 성공하면 초점이 안내로 이동 | 통과 | [dismissed](dismissed.png) |
| 방 접근을 끄면 질문과 방 이름이 사라짐 | 통과 | [access-off](access-off.png) |
| 다시 켠 방에서 이전 질문의 맡기기만 사라짐 | 통과 | [room-setting](room-setting.png), [room-after-reenable](room-after-reenable.png) |
| 불러오기 실패, 연결 끊김, 빈 목록을 구별 | 통과 | [load-failed](load-failed.png), [disconnected](disconnected.png), [empty](empty.png) |

## 배치 측정

Chromium과 WebKit의 값이 같습니다. 긴 방 이름, 긴 질문, 공백 없는 주소를 넣었습니다.

| 조건 | 가로 넘침 | 44px 미만 조작 대상 | 겹침 | 화면 밖 | 화면 |
| --- | --- | --- | --- | --- | --- |
| 390px | 0 | 0 | 0 | 0 | [webkit](webkit-390.png) |
| 320px | 0 | 0 | 0 | 0 | [chromium](chromium-320.png), [webkit](webkit-320.png) |
| 1280px | 0 | 0 | 0 | 0 | [chromium](chromium-1280.png) |
| 1280px의 200% 확대 | 0 | 0 | 0 | 0 | [chromium](chromium-1280-zoom-200.png) |
| 1280px의 400% 확대 | 0 | 0 | 0 | 0 | |
| 390px, 글자 200% | 0 | 0 | 0 | 0 | [chromium](chromium-390-text-200.png) |
| 1280px, 글자 200% | 0 | 0 | 0 | 0 | |

- 목록 끝은 하단 탭보다 24px 위에서 끝납니다.
- 질문은 세 줄까지 보이고 전체는 방에서 봅니다. 자동 복사가 실패할 때 나오는 복사용 입력칸은 안에서 스크롤합니다.
- 확대는 화면 너비와 픽셀 배율을 바꿔 재현했고, 글자 200%는 계산된 글자 크기와 줄 높이를 두 배로 늘려 재현했습니다.

## 확인하지 않은 것

- VoiceOver와 TalkBack 등 실제 화면 읽기 도구. 접근성 트리에서 이름, 역할, 알림 영역만 확인했습니다.
- 실제 iPhone과 Android 기기, 브라우저 메뉴의 확대와 글자 크기 설정.
- 실제 Claude와 ChatGPT에 붙여 넣어 답을 받는 과정.
