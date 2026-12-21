# 구현 계획 — 다들 소개와 첫 웹 출시 안내

## 요약과 기술 환경

기존 apps/hello의 정적 HTML·CSS·JavaScript, Node HTTP와 SQLite, apps/web의 정적 파일 배포를 이용한다. 새 의존성은 없다. 047을 병합한 main이 기준이며 구현 직전에 병행 화면 변경과 충돌 여부를 다시 확인한다.

## 프로젝트 구조

- apps/hello/public/index.html과 assets/reel.js에서 여섯 비서의 표기·연결 시연·가상 대화를 맞춘다. 자체 자산만 사용하고 대응 아이콘이 없으면 이름 기반 표식을 쓴다. 연결 방식 안내는 선택 UI와 구분한다. 기존 GitHub 외부 호스트 금지 검사는 저장소와 라이선스의 정확한 링크만 예외로 두고 리소스와 CSP는 자체 출처를 유지한다.
- canonical·og:url은 https://dadeul.app/hello, og:type은 website, og:image는 /hello/assets 아래 자체 PNG의 절대 주소다. og:image:width·height는 1200·630, 이미지 설명과 twitter:card=summary_large_image, twitter:image를 설정한다. 제목·설명과 이미지 카피를 맞춘다.
- apps/web/public/robots.txt와 sitemap.xml은 빌드 결과 루트에 포함한다. deploy/Caddyfile의 기존 try_files가 실제 파일을 먼저 선택하는지 확인하고 필요할 때만 정확한 두 경로를 추가한다. robots에 절대 Sitemap 주소를 넣고 사이트맵에 개인 경로, 초대, 토큰, API는 넣지 않는다. /hello 프록시와 SPA 경로를 함께 검증한다.
- assets/fonts.css 기준선은 279,738바이트, 372개 선언, 고유 WOFF2 주소 124개다. 동일 파일의 실제 지원 굵기와 문자 범위를 확인한 뒤 중복을 통합한다. HTML·스크립트로 표시하는 글자와 동적 입력의 대체 글꼴을 검사한다. OFL 고지를 유지한다.

## 신청 계약과 이전 데이터

- public/assets/hello.js는 상태 응답 전, 접수 열림, 닫힘, 조회 오류를 구분한다. 선택값과 별도 동의가 모두 있을 때만 POST /hello/api/signup에 assistant와 assistantConsent: true를 추가한다. 기존 요청도 계속 받는다.
- src/app.mjs는 선택값을 pickle, keyring, dots, muse, duet, spark 중 하나로만 받는다. 허용 목록 밖 값, 동의 없는 값, 값 없는 선택 동의는 400이며 저장하지 않는다. 필수 동의, 요청 크기, 출처, 허니팟, 속도 제한, 중복 동일 응답은 025를 유지한다.
- 기존 signups에 nullable assistant 열을 멱등하게 추가한다. 기존 행은 NULL이고 과거 consent_version과 만료일을 보존한다. 새 선택값은 명시적 동의와 갱신된 동의 버전이 있을 때만 저장한다. 배포 설정 deploy/compose.yaml의 HELLO_CONSENT_VERSION과 처리방침 시행일을 일치시킨다. 새 버전 미설정 시 선택 수집을 열지 않는다.
- src/admin.mjs에 선택 응답만 지우는 운영 명령과 비서별 건수 확인을 둔다. 이메일·선택값 조합을 출력하지 않는다. 신청 삭제·만료·발송 후 전체 삭제는 같은 행에 적용한다. 이전 버전으로 돌아가도 기존 열과 신청을 유지하고 DB를 초기화하지 않는다.

## 헌법 점검

공개 소개와 신청은 방·에이전트 입력 경로에서 분리되어 있다. packages/privacy-guard의 공개 판정과 에이전트 권한은 바꾸지 않는다. 선택 수집 변경에 privacy 라벨과 허용·차단 검사를 적용한다. 개인정보 처리방침과 선택 동의 범위는 명세 독립 검토 및 병합 후 구현한다. 제3자 텔레메트리와 외부 글꼴, 실제 연결·발송을 추가하지 않는다.

## 검증

기존 신청 DB 사본 대신 가상 이전 스키마로 이전·재시작·삭제를 확인한다. 로컬 상태 응답을 지연·실패시켜 화면 전환을 확인한다. 웹 빌드와 정적 서빙에서 Content-Type, 본문, 상태 코드와 기존 경로 응답을 확인한다. 같은 브라우저·폭·빈 캐시에서 글꼴 비용을 비교하고 1440·390 전체 PNG를 첨부한다.
