# 구현 계획 — 방과 실시간 채팅

**기능** — `003-rooms-realtime-chat` | **날짜** — 2026-12-16 | **명세** — [spec.md](./spec.md)

## 요약

#2는 구성원 관리, 지속성 있는 전달과 발화자 구분을 다룬다. #26은 #23 위에 타입이 지정된 웹 클라이언트도 포함한다. #22 화면은 모의 구현을 쓴다. 답변자 표시와 #9 출력 검사는 남았다.

## 기술 환경

TypeScript 6과 Vitest, NestJS 12, Prisma 7, PostgreSQL, socket.io, socket.io-client, Zod를 쓴다. 두 마이그레이션으로 초대 코드와 메시지 메타데이터를 추가한다. 실시간 전달의 수치화한 지연 목표는 없다.

**보관** — FR-001에서 고유 Room.inviteCode를, FR-002에서 Message.kind와 mentions를 추가한다. 모두 방과 함께 삭제한다. [필드 목록](./spec.md#privacy-impact) 참조.

## 헌법 점검

[PR #26](https://github.com/JetProc/dadeul/pull/26)의 `cf2b1af`를 이전 기준 `b26790b`와 비교한 소급 검토다. Fail은 미충족 항목이며 승인된 예외가 아니다. 작업 목록은 근거와 남은 일을 기록하며 구현 권한을 부여하지 않는다.

| 원칙                                                   | 결과 | 근거                                                                                                   |
| ------------------------------------------------------ | ---- | ------------------------------------------------------------------------------------------------------ |
| I. 서버의 개인정보 보호 강제(예외 불가)                | Pass | 상세 조회, 내역과 게시에 구성원 여부를 확인한다. 에이전트 경로는 없다.                                 |
| II. 공개 기본값, 숨긴 값, 만료(일부 예외 불가)         | N/A  | 사람 간 채팅만 지원한다.                                                                               |
| III. 외부 행동 승인(예외 불가)                         | N/A  | 외부 작업이 없다.                                                                                      |
| IV. 카드 범위와 답변자 표시                            | Pass | 전송 필드 author_kind가 발화자를 보존한다. 이 범위에는 에이전트 UI가 없다.                             |
| V. 방 메시지의 데이터 처리와 방별 도구 권한            | N/A  | 도구 호출과 모델 프롬프트가 없다.                                                                      |
| VI. 대화 질서                                          | N/A  | 자동 대화 반복이 없다.                                                                                 |
| VII. 주인의 에이전트 입출력 확인                       | N/A  | 실제 모델 입력과 에이전트 게시가 없다. 통합 전에 감사 기록이 필요하다.                                 |
| VIII. 데이터 최소화와 보관                             | Pass | FR-001은 고유 Room.inviteCode를, FR-002는 Message.kind와 mentions를 추가한다. 모두 방과 함께 삭제한다. |
| IX. 제3자 텔레메트리 금지(예외 불가)                   | Pass | 텔레메트리 서비스를 추가하지 않았다.                                                                   |
| X. 민감 정보를 가린 구조화 로그                        | Fail | 게이트웨이 오류에 자유 형식 Logger 문자열을 쓴다.                                                      |
| XI. 보안 기준                                          | Fail | 검토 당시 PR 본문에 #27에서 요구하는 보안 검토 절이 없었다. 구현 검토 전에 작성해야 한다.              |
| XII. 개인정보 규칙 테스트(예외 불가)                   | Pass | chat.e2e-spec.ts에서 구성원과 외부인을 검증한다.                                                       |
| XIII. 오픈 소스와 에이전트 독립성                      | Pass | 디렉터리별 라이선스와 공급자에 독립적인 인터페이스를 유지한다.                                         |
| XIV. 접근성과 일관성을 갖춘 UI                         | N/A  | 렌더링한 화면이 없다.                                                                                  |
| 기술 제약                                              | Pass | 위에서 정한 기술 스택을 사용한다.                                                                      |
| 명세 규칙(개인정보 영향과 수용 시나리오별 테스트 작업) | Pass | 개인정보 표와 시나리오 작업이 있다. 기존 구현은 명세 검토 도입 전 작업이다.                            |

모든 네트워크 구간에 TLS가 필요하다. 단일 기기 로컬 개발만 예외다. 휴대전화에서 LAN으로 개발 기기에 접속할 때도 TLS가 필요하다. 배포 검증 여부는 이 기록으로 판단할 수 없다.

기능이나 동작을 변경하려면 명세를 먼저 검토·병합하고 별도 구현 PR에서 연결해야 한다. 소급 작성으로 예외를 허용하지 않는다.

## 프로젝트 구조

[PR #26](https://github.com/JetProc/dadeul/pull/26)의 `cf2b1af` 기준 소스

- `apps/server/src/chat/{rooms.service,messages.service,chat.gateway,realtime.service}.ts`
- `apps/server/src/auth/socket-auth.ts`
- `packages/room-protocol/src/chat.ts`
- `apps/web/src/api/{room-server,chat-socket}.ts`

### 설계

인증 연결 후 ready 전에 소속 방에 참여한다. POST /rooms, /rooms/join, /rooms/:id/leave는 사용자 소켓을 갱신한다. GET /rooms, /rooms/:id, /rooms/:id/messages는 호출자를 확인한다. message.send는 MessagesService.post를 거쳐 message.new로 전달된다. message.history도 같은 페이지 처리 서비스를 쓴다. 응답은 데이터 또는 invalid_input, forbidden, not_found, internal을 담는다.

## 복잡성 기록

- **X** — 게이트웨이 오류에 자유 형식 Logger 문자열을 쓴다. 예외를 요청하지 않았다.
- **XI** — 검토 당시 PR 본문에 #27이 요구한 보안 검토 절이 없었다. 구현 검토 전에 채워야 한다. 예외를 요청하지 않았다.
