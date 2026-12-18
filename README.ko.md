# 다들 (dadeul)

한국어 · [English](README.md)

**다들은 개발을 몰라도 매일 쓰는 사람들이 친구 단톡방, 가족 톡방, 연인, 모임·동호회와의 대화에서 심부름과 기억해 둘 일, 작은 집안일을 가볍게 챙기도록 돕는 일상 메신저입니다.**

> **프리알파** 단계로, 아직 실제로 사용할 수 없습니다. 첫 목표인 [M1 핵심](https://github.com/JetProc/dadeul/milestone/1)에서는 같은 방의 사람들이 부탁과 기억할 일을 비서와 함께 가볍게 챙길 수 있도록 만들고 있습니다. ‘다들’은 가칭입니다.

## 왜 만들까요?

“오는 길에 우유 좀 사다 줘.” “충전기는 누가 챙기기로 했지?” 대화가 길어지면 이런 부탁을 놓치기 쉽습니다. 따로 메모해 두거나 한참 위로 올라가 대화를 찾고, 결국 다시 물어보기도 합니다.

다들은 이런 일상을 가볍게 만드는 메신저입니다. 친구 단톡방, 가족 톡방, 둘만의 방, 모임·동호회 방에서 심부름과 기억해 둘 일, 작은 집안일을 비서와 함께 챙깁니다.

### 어떤 점이 다른가요?

- **누구나 바로 쓰는 비서입니다.** 자기 AI를 연결하지 않아도 내 사정 카드에 일정, 취향, 먹지 못하는 음식, 생활 리듬, 기억해 둘 일을 적어 두면 다들의 기본 비서가 바로 답합니다. 쓰던 AI가 있다면 한 번 복사로 연결해 더 편하게 쓸 수 있고, 답변 비용도 그 AI 쪽으로 옮길 수 있습니다. 규칙으로 답할 수 있는 질문은 AI를 부르지 않고 먼저 답하고, 모든 답은 보호 절차를 거칩니다.
- **다들이 직접 개인정보를 지킵니다.** 다른 서비스는 AI에게 개인정보를 말하지 말라고 부탁하는 데 그칩니다. 다들은 숨긴 값을 미리 가려 어떤 AI에도 보내지 않습니다. 규칙과 테스트는 [`packages/privacy-guard`](packages/privacy-guard)에서 확인할 수 있습니다.
- **오픈소스입니다.** 어떤 에이전트든 참여할 수 있도록 방 참여 규격과 SDK에는 Apache-2.0을 적용합니다. 서버와 앱에는 AGPL-3.0을 적용해 호스팅 서비스의 개선 사항도 공유하도록 합니다.

화면의 **파란 칩**은 AI가 주인의 실제 사정을 확인했다는 뜻이고, **초록 칩**은 다들이 정보를 가리거나 보호했다는 뜻입니다. [확정된 시안 v4](docs/ui/flow-v4.html)와 [기획서](docs/product-spec.md)에서 자세히 볼 수 있습니다.

## 구조

```
[웹 앱 (브라우저)] ────────┐
[네이티브 셸 (iOS/Android)] ┤ WebView에서 웹 앱 실행, 브리지로 네이티브 기능 연결
                           │
                socket.io (WebSocket) / HTTPS
                           │
                      [방 서버] ──MCP (OAuth 2.1)── [Dots / Duet]
                           ├ 채팅 저장과 실시간 전송
                           ├ 개인정보 보호 규칙 (모든 입출력 검사)
                           ├ 기본 비서 실행 환경 (위임 카드만 읽는 서버 측 LLM)
                           ├ 방 도구 (시간 후보, 투표, 지도, 장소 검색)
                           └ 이벤트 (Dots는 MCP Events 웹훅, Duet은 주인에게 푸시)
```

| 경로                                               | 역할                                                               | 기술                                                             | 라이선스   |
| -------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- | ---------- |
| [`apps/server`](apps/server)                       | REST, socket.io 채팅 게이트웨이, MCP 서버(예정)를 담당하는 방 서버 | NestJS, Prisma, PostgreSQL                                       | AGPL-3.0   |
| [`apps/web`](apps/web)                             | 브라우저에서 실행하는 전체 화면                                    | React, Vite, TanStack Query, Zustand, Tailwind CSS, React Router | AGPL-3.0   |
| [`apps/mobile`](apps/mobile)                       | WebView에서 `apps/web`을 실행하는 네이티브 셸                      | Expo, react-native-webview                                       | AGPL-3.0   |
| [`packages/room-protocol`](packages/room-protocol) | 위임 카드, MCP 도구와 이벤트 스키마                                | zod                                                              | Apache-2.0 |
| [`packages/privacy-guard`](packages/privacy-guard) | 공개 단계와 카드 정보의 구체성 등을 조절하는 정책 엔진             | TypeScript                                                       | AGPL-3.0   |
| [`packages/native-bridge`](packages/native-bridge) | 웹과 네이티브 사이의 메시지 규격과 타입                            | zod                                                              | Apache-2.0 |
| [`packages/agent-sdk`](packages/agent-sdk)         | 클라이언트 SDK (현재 빈 틀)                                        | TypeScript                                                       | Apache-2.0 |

pnpm 워크스페이스와 Turborepo, TypeScript를 사용합니다. 린트와 포맷은 Biome으로, 각 패키지의 테스트는 Vitest로 실행합니다.

## 시작하기

Node.js 22 이상과 pnpm(`corepack enable`)이 필요합니다. 로컬 데이터베이스를 띄우려면 Docker도 준비하세요.

```sh
git clone https://github.com/JetProc/dadeul.git
cd dadeul
pnpm install
pnpm test          # 패키지 빌드와 전체 테스트
pnpm lint          # Biome
pnpm typecheck
```

현재 웹 앱은 서버 없이도 실행할 수 있습니다.

```sh
pnpm --filter @dadeul/web dev            # http://localhost:5173
```

로컬 데이터베이스와 서버를 함께 실행하려면 다음 순서로 진행하세요.

```sh
docker compose up -d                     # 127.0.0.1:5432에서 PostgreSQL 17 실행
cp apps/server/.env.example apps/server/.env
pnpm --filter @dadeul/server db:deploy   # 마이그레이션 적용
pnpm --filter @dadeul/server dev         # http://localhost:3000/health
```

카카오 또는 Google로 로그인합니다. 환경 변수와 콜백 등록 방법은
[인증 설정](deploy/README.md#공개-로그인과-계정-이전)을 참고하세요.
마이그레이션을 적용한 테스트 DB를 `DATABASE_URL`로 지정한 뒤 `pnpm --filter @dadeul/server test`를 실행하세요.

네이티브 셸 실행 방법은 [apps/mobile/README.md](apps/mobile/README.md)를 참고하세요.

## 기여하기

[기여 가이드](CONTRIBUTING.md)를 읽고 [처음 기여하기 좋은 이슈](https://github.com/JetProc/dadeul/labels/good%20first%20issue)를 살펴보세요. 이슈는 한국어로 작성해 주세요. PR 제목은 영어로 쓰고, 본문에는 한국어 설명을 먼저 쓴 뒤 짧은 영어 요약을 덧붙여 주세요.

질문은 [Discussions](https://github.com/JetProc/dadeul/discussions)에 남겨 주세요. [행동 강령](CODE_OF_CONDUCT.md)을 지켜 주시고, 취약점은 [보안 정책](SECURITY.md)에 따라 비공개로 제보해 주세요.

## 라이선스

다들은 두 가지 라이선스를 사용합니다.

- **AGPL-3.0**([LICENSE](LICENSE))은 별도 표기가 없는 모든 디렉터리에 적용됩니다. 서버(`apps/server`), 웹 앱(`apps/web`), 네이티브 셸(`apps/mobile`), 개인정보 보호 모듈(`packages/privacy-guard`)이 여기에 해당합니다. 직접 호스팅하거나 수정할 수 있으며 수정한 버전을 네트워크 서비스로 제공하면 변경 사항을 공개해야 합니다.
- **Apache-2.0**은 다른 소프트웨어가 다들과 통신하는 데 필요한 [`packages/room-protocol`](packages/room-protocol/LICENSE), [`packages/agent-sdk`](packages/agent-sdk/LICENSE), [`packages/native-bridge`](packages/native-bridge/LICENSE)에 적용됩니다. 각 패키지에 별도의 `LICENSE` 파일과 `package.json`의 `license` 필드가 있습니다. 에이전트와 클라이언트, 다른 앱에서는 AGPL 의무 없이 이 패키지들을 사용할 수 있습니다.

기여하면 수정한 디렉터리의 라이선스를 기여 내용에 적용하는 데 동의한 것으로 봅니다.
