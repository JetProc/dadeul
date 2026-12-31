# dadeul 스테이징 배포 (EC2 한 대 + Docker)

서버, PostgreSQL, 웹을 AWS EC2 인스턴스 한 대에서 `docker compose`로 돌린다.

```
브라우저 ──HTTPS──▶ Caddy (web)  ─┬─ /            → Vite 빌드 정적 파일 (SPA)
                                  ├─ /api/*       → server:3000 (접두사 제거, socket.io 포함)
                                  ├─ /mcp, /oauth/*, /.well-known/*, /pair/*, /agent/*, /join, /llms.txt → server:3000
                                  ├─ /r/* → SPA 확인 화면 (API는 /api/r/* → server:3000)
                                  └─ /hello, /hello/* → hello:3100 (소개 페이지·사전 신청, 025)
                   server (NestJS) ──▶ postgres (볼륨 postgres-data)
```

- 웹, API, WebSocket이 모두 같은 출처라서 세션 쿠키가 1st-party로 동작하고 브라우저 CORS 문제가 없다.
- HTTPS 인증서는 Caddy가 Let's Encrypt에서 자동으로 받고 갱신한다. 주소는 도메인을 사지 않고
  `sslip.io`를 쓴다. `dadeul.3-35-10-20.sslip.io`는 `3.35.10.20`으로 풀린다.
- 웹은 `VITE_API_URL=/api`로 빌드되고 socket.io는 `/api/socket.io` 경로로 연결한다.
- 링크·요약·답장 경로(`/join*`, `/llms.txt`, `/r/*`, `/api/join*`, `/api/llms.txt`, `/api/r/*`)는 Caddy 첫 진입에서 접근 로그를 남기지 않고 `Referrer-Policy: no-referrer`를 붙인다. 클라이언트가 보낸 거친 네트워크/지역 헤더는 Caddy가 제거한다.

| 파일           | 내용                                                                           |
| -------------- | ------------------------------------------------------------------------------ |
| `compose.yaml` | postgres, server, web(Caddy) 서비스와 메모리 한도                              |
| `Dockerfile`   | `server`, `web` 두 타깃. 서버는 기동 시 `prisma migrate deploy`를 먼저 실행    |
| `Caddyfile`    | HTTPS, 정적 파일, 프록시 규칙                                                  |
| `.env.example` | 비밀값 예시. 실제 값은 `deploy/.env`에만 둔다 (커밋 금지, `.gitignore`에 있음) |
| `check.sh`     | 배포 후 HTTPS, API, WebSocket, OAuth 메타데이터 점검                           |
| `backup.sh`    | `pg_dump` 백업 (7일 보관)                                                      |

## 1. 주인이 직접 할 일 (AWS 콘솔)

1. **AWS 가입**: <https://aws.amazon.com/free> 에서 가입하고 **무료 플랜(Free plan)**을 고른다.
   크레딧(최대 $200)은 6개월 동안 쓸 수 있고, 무료 플랜은 크레딧을 다 쓰거나 기간이 끝나면 계정이 닫힌다
   (유료 플랜으로 올리지 않는 한 요금이 청구되지 않는다). 루트 계정에 MFA를 켠다.
2. **결제 알림**: Billing and Cost Management → Budgets → "Zero spend budget"과 월 $20 정도의
   비용 예산을 만들고 알림 이메일을 등록한다. 크레딧 잔액은 Billing → Credits에서 본다.
3. **리전**: 시드니 `ap-southeast-2` (AWS 관리형 SCP가 `ap-southeast-2`만 허용하는 AWS "project" free plan).
4. **키 페어**: EC2 → Key Pairs → 만들기 (ED25519, `.pem`). 받은 파일은 `chmod 400 dadeul.pem`.
5. **EC2 인스턴스 만들기**
   - AMI: Ubuntu Server 24.04 LTS (**64-bit Arm**)
   - 인스턴스 유형: **`t4g.small`** (2 vCPU, 2 GiB, 무료 플랜 대상). 크레딧 기준 월 약 $12 + 디스크라
     6개월 써도 $200 안에 든다. 더 아끼려면 `t4g.micro`(1 GiB)도 되지만 이미지 빌드가 느리고
     스왑에 크게 기댄다.
   - 스토리지: gp3 **20 GiB**
   - 키 페어: 위에서 만든 것
6. **보안 그룹** (인바운드):
   | 포트                                                                                           | 소스            | 용도                                 |
   | ---------------------------------------------------------------------------------------------- | --------------- | ------------------------------------ |
   | 22/tcp                                                                                         | **내 IP만**     | SSH                                  |
   | 80/tcp                                                                                         | 0.0.0.0/0, ::/0 | 인증서 발급(HTTP-01), HTTPS 리디렉션 |
   | 443/tcp                                                                                        | 0.0.0.0/0, ::/0 | HTTPS                                |
   | 5432(PostgreSQL)와 3000(서버)은 **열지 않는다**. compose는 두 포트를 호스트에 노출하지 않는다. |
7. **Elastic IP**: EC2 → Elastic IPs → 할당 → 인스턴스에 연결. 인스턴스를 재시작해도 주소(=sslip.io
   호스트 이름과 인증서)가 바뀌지 않는다. 연결된 상태로 두고, 인스턴스를 지우면 Elastic IP도 해제한다
   (공인 IPv4는 시간당 과금되며 크레딧에서 빠진다).
8. **SSH 접속**: `ssh -i dadeul.pem ubuntu@<ELASTIC_IP>`

## 2. 서버 준비 (SSH 접속 후 한 번)

```sh
# 스왑 2 GiB (빌드와 메모리 급증 대비)
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-swap.conf && sudo sysctl --system

# Docker Engine + compose 플러그인
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu && exit   # 다시 SSH 접속해서 그룹 반영

# 코드
git clone https://github.com/JetProc/dadeul.git ~/dadeul
```

운영 로그 전용 저널은 배포 전 서버에서 `sudo ./deploy/setup-logs.sh`로 설정한다. 로그는 `journalctl --namespace=dadeul`로 조회한다. 전용 저널은 매일 회전하며 최대 30일 보관한다.

## 3. 비밀값 설정

```sh
cd ~/dadeul/deploy
cp .env.example .env && chmod 600 .env
openssl rand -hex 24          # POSTGRES_PASSWORD 에 넣는다
nano .env
```

- `SITE_ADDRESS`: `dadeul.<IP의 점을 대시로>.sslip.io` (예: `dadeul.3-35-10-20.sslip.io`)
- `PUBLIC_ORIGIN`: `https://` + 위 주소. 서버의 CORS·소켓·CSRF 허용 출처(`WEB_ORIGINS`)로 쓰인다.
- `POSTGRES_PASSWORD`: 위에서 만든 값. **첫 기동 뒤에 바꾸면** 볼륨 안 DB 비밀번호는 그대로라 접속이
  실패한다. 바꾸려면 `ALTER USER dadeul PASSWORD '...'`도 함께 실행한다.

### 공개 로그인과 계정 이전

카카오 개발자 콘솔에서 `KAKAO_CLIENT_ID`(REST API 키)와 `KAKAO_CLIENT_SECRET`를 설정하고, Google 웹 OAuth 클라이언트의 `GOOGLE_CLIENT_ID`와 `GOOGLE_CLIENT_SECRET`를 설정한다. 각 콘솔에는 `PUBLIC_ORIGIN`에 아래 경로를 더한 전체 콜백 URL을 등록한다.

- 카카오 `/api/auth/kakao/callback`
- Google `/api/auth/google/callback`

웹과 네이티브의 시스템 브라우저 모두 이 콜백을 사용한다. 애플리케이션과 프록시에서 콜백 쿼리와 인증 응답 헤더를 기록하지 않는다. 로컬 단일 기기에서 등록 가능한 콜백을 쓰려면 `PUBLIC_BASE_URL`의 루프백 주소가 `/api`를 제거해 서버에 전달하도록 프록시를 구성한다.

기존 이메일 계정 이전을 열려면 `EMAIL_MIGRATION_START_AT`과 `PUBLIC_LAUNCH_AT`에 타임존을 포함한 ISO 8601 시각을 설정한다. 두 값이 있을 때 시작 시각부터 30일 또는 공개 시각 중 먼저 도래하는 시각까지 이전을 허용한다. `SMTP_URL`과 `MAIL_FROM`은 이전 코드 발송에 사용한다.

### AI 응답 보호 검사 (spec 039)

AI 답변의 입력·출력 검사는 결정론적 TypeScript 규칙 → OpenAI Moderation(무보관) → AWS Bedrock Guardrails ApplyGuardrail 순서로 동작합니다. Bedrock 가드레일 정의와 최소 권한 정책은 `infra/bedrock-guardrail.yaml`에 있으며, 이 저장소의 CI나 배포 자동화는 AWS에 적용하지 않습니다.

- 가드레일은 시드니(`ap-southeast-2`)의 Standard tier와 APAC 교차 리전 프로필 `apac.guardrail.v1:0`을 사용하며, 목적 리전(`ap-south-1`, `ap-northeast-3`, `ap-northeast-2`, `ap-southeast-1`, `ap-southeast-2`, `ap-northeast-1`)에서 처리될 수 있습니다. 검사 요청과 응답은 보관하지 않으며, 이 사실은 개인정보 처리방침과 서비스 안내에 공개합니다.
- 스테이징 EC2 인스턴스 역할에는 `infra/README.md`의 절차로 런타임 정책을 연결합니다. 정책은 시드니 source 가드레일 ARN과 `apac.guardrail.v1:0` guardrail-profile ARN의 source·목적 리전 리소스에만 `bedrock:ApplyGuardrail`을 허용합니다.
- 서버 컨테이너가 EC2 인스턴스 역할 자격 증명을 받도록 인스턴스 메타데이터에서 `HttpTokens=required`, `HttpPutResponseHopLimit=2`를 설정합니다. `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`은 `deploy/.env`와 Compose 환경에 넣지 않습니다.
- `deploy/.env`에는 `AI_GUARD_BEDROCK_GUARDRAIL_ID`, `AI_GUARD_BEDROCK_GUARDRAIL_VERSION`(게시된 숫자 버전, `DRAFT` 금지), 필요 시 `AI_GUARD_BEDROCK_REGION`(기본 `ap-southeast-2`)과 `AI_GUARD_GUARDRAIL_COST_USD`를 설정합니다. `AI_GUARD_PROVIDER_APPROVED=true`이고 위 설정이 모두 있을 때만 외부 Bedrock 호출이 열리며, 없으면 fail-closed로 모델·검사 호출 없이 방에 “지금은 답변을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.”를 질문당 한 번 표시합니다.

## 4. 기동과 점검

```sh
cd ~/dadeul/deploy
docker compose up -d --build        # 첫 빌드는 t4g.small에서 몇 분 걸린다
docker compose ps
docker compose logs -f server       # 마이그레이션과 "Nest application successfully started" 확인
./check.sh https://dadeul.3-35-10-20.sslip.io
```

`check.sh`가 보는 것: 인증서 유효성, HTTP→HTTPS 리디렉션, HSTS, `/`와 SPA 딥링크, `/api/health`,
인증 가드(401), 공개 로그인 설정(200), socket.io 핸드셰이크, WebSocket 업그레이드(101),
`/.well-known/oauth-protected-resource`·`oauth-authorization-server`.
OAuth 메타데이터는 013이 들어오기 전까지 경고만 낸다(서버까지 도달하는지는 확인한다).
013 배포 뒤에는 `REQUIRE_OAUTH=1 ./check.sh ...`로 실패 처리한다.

인증서 발급이 실패하면 `docker compose logs web`을 보고, 80/443 보안 그룹과 Elastic IP가 맞는지 확인한다.
Let's Encrypt는 같은 이름에 주 5회 발급 제한이 있으니 `caddy-data` 볼륨을 지우지 않는다.

## 5. 업데이트

팀 스테이징은 `gh workflow run deploy-staging.yml --ref main --repo JetProc/dadeul`로 배포한다.
Actions 탭의 **Deploy staging** 실행이 성공하면 EC2의 Compose 빌드와
`REQUIRE_OAUTH=1 ./check.sh https://dadeul.app`가 모두 통과한 것이다.
실패하면 실행 로그의 SSM 명령 ID로 Run Command 상태를 확인한다. 배포 스크립트는 컨테이너를 만들기 전에 `systemd-journald@dadeul.socket`을 확인하고, 20GiB 디스크가 차지 않도록 Docker 빌드 캐시와 댕글링 이미지만 정리한다(컨테이너·볼륨·PostgreSQL 데이터는 건드리지 않는다).

### 팀 스테이징 초기 설정

1. 시드니(`ap-southeast-2`)의 `dadeul-staging`에 `AmazonSSMManagedInstanceCore`만
   부여한 EC2 인스턴스 프로파일(`dadeul-staging-ssm`)을 연결한다. Systems Manager에서
   인스턴스의 SSM Agent 상태가 `Online`인지 확인한다.
2. IAM에 `https://token.actions.githubusercontent.com` OIDC 공급자를 등록하고
   `dadeul-staging-github-ssm` 역할을 만든다. 신뢰 정책에는
   `sts:AssumeRoleWithWebIdentity`, audience `sts.amazonaws.com`, 이 저장소의
   `main` subject를 지정한다. GitHub의
   `GET /repos/JetProc/dadeul/actions/oidc/customization/sub`에 표시되는
   `sub_claim_prefix` 뒤에 `:ref:refs/heads/main`을 붙인다.
3. 역할의 `ssm:SendCommand`에 대상 인스턴스 ARN과
   `arn:aws:ssm:ap-southeast-2::document/AWS-RunShellScript`만 허용한다.
   `ssm:GetCommandInvocation`은 리소스 수준 제한을 지원하지 않으므로
   `Resource: "*"`에 `aws:RequestedRegion: ap-southeast-2` 조건을 붙인다.
4. Actions 저장소 변수 `STAGING_SSM_ROLE_ARN`과 `STAGING_SSM_INSTANCE_ID`에
   배포 역할 ARN과 대상 EC2 ID를 지정한다. GitHub OIDC의 임시 자격 증명을 사용한다.

Run Command는 기존 EC2에서 추가 요금 없이 사용할 수 있다.
Actions는 실행이 승인된 `main` 커밋과 체크아웃한 SHA가 같은지 확인해 SSM에 전달한다. 인스턴스는 그 SHA만 가져와 가져온 커밋과 체크아웃 결과를 모두 대조한다. 추적 파일이 변경됐거나 커밋이 일치하지 않으면 빌드 전에 중단한다.
`deploy/.env`와 심사 영상이 있는 `/opt/dadeul-review` 경로는 배포 대상에서 제외한다.

### 직접 설치한 인스턴스 업데이트

060 이전 버전에서 전환하는 경우 아래의 차단 규칙을 먼저 적용하고 검증한다. 적용할 수 없다면 전환이 끝날 때까지 외부 트래픽에서 제외한다.

```sh
cd ~/dadeul && git pull
cd deploy && docker compose up -d --build
docker image prune -f
./check.sh https://<SITE_ADDRESS>
```

### 연결 요청 취소 경로를 전환하거나 되돌릴 때 (060)

팀 스테이징 업데이트는 웹과 DB가 실행 중인 상태에서 시작한다. 최초 설치에는 앞의 초기 설정 절차를 사용한다. 서버 포트는 직접 공개하지 않는다.

1. 기존 웹 이미지를 `dadeul-staging-web:rollback-060`으로 보존한다. 실행 중인 웹 컨테이너에 차단 설정을 저장하고 Caddy를 다시 로드한다. 읽기 전용 마운트 때문에 파일이 다르거나 적용을 확인할 수 없으면 같은 웹 이미지와 현재 차단 설정으로 웹만 다시 만든다.
2. 인스턴스 안에서 로컬 TLS 리스너의 루트와 `/api`를 모두 확인한다. 쿠키·인증 헤더·사용자 데이터 없이 구형 취소를 호출해 `X-Dadeul-Link-Cancel: retired` 헤더와 410(이전 서버) 또는 401(현재 서버)을 함께 확인한다. 401만으로는 차단을 입증할 수 없다. 인증된 구형 웹에는 410과 갱신 안내가 표시되며 새로고침 전까지 복사 문장이 남을 수 있다.
3. 빌드 후 차단을 재검사하고 서버를 교체한다. 두 경로에서 차단 헤더와 401, 새 취소 경로의 무인증 401까지 확인한 뒤에만 웹을 전환한다. 웹 교체 뒤 같은 검사와 전체 상태 검사를 반복한다.

**실패 시 복구**

- 빌드나 서버 준비가 실패하면 새 웹을 내보내지 않는다. 차단을 유지한 채 실패한 서버를 복구하고 검증한 커밋으로 업데이트를 다시 실행한다. 서버를 되돌릴 때도 웹의 현재 Caddyfile과 Compose 마운트를 유지한다.
- 웹 교체나 최종 점검이 실패하면 이전 웹 이미지에 현재 차단 설정을 마운트해 복구한다. 차단을 다시 확인하지 못하면 웹을 중지한다. 이때 기존 컨테이너를 그대로 시작하지 않는다.
- 웹이 중지됐다면 외부 유입을 차단하고 `deploy`에서 아래 명령으로 보호된 웹만 복구한다. 위 2단계의 양쪽 검사를 통과한 뒤에만 트래픽을 다시 허용한다. 실패하면 `docker compose stop web`으로 중지 상태를 유지한다.

```sh
docker compose -f compose.yaml -f - up -d --no-build --no-deps --pull never --force-recreate web <<'YAML'
services:
  web:
    image: dadeul-staging-web:rollback-060
YAML
```

저장소 루트에서 `node --test scripts/staging-rollout.test.mjs`로 승인 SHA와 전환·복구 순서를 시험한다. Caddy 2가 설치된 환경에서는 `node --test deploy/link-cancel.test.mjs`로 구형 취소 차단과 기존 조회·읽기 권한 철회를 확인한다.

### 이전 버전으로 되돌릴 때 (055)

055(이번만 보내기) 이전 서버는 `messages.owner_confirmed`를 모르기 때문에, 주인이 확인하고 보낸 비공개 문장을 연결한 AI의 방 읽기, 이벤트, 요약에 그대로 넣는다. 055를 배포한 뒤에는 그 이전 버전으로 되돌리지 말고 고친 버전을 새로 배포한다.

## 6. 백업과 복구

DB 데이터는 `dadeul-staging_postgres-data` 볼륨에 있다. `docker compose down`은 볼륨을 남기지만
**`down -v`는 DB를 지운다.**

```sh
./backup.sh                                     # deploy/backups/dadeul-YYYYMMDDTHHMMSSZ.sql.gz

# 복구 전 아래의 배포·외부 DDL 중단과 OID 기록을 먼저 마친다.
./restore.sh backups/<파일>.sql.gz
```

**복구 전 필수 확인**

1. `staging-ssm.sh` 배포 예약과 수동 배포를 중지하고 진행 중인 배포가 끝났는지 확인한다. 배포 잠금(`/run/lock/dadeul-staging-deploy.lock`)은 백업·복구 잠금(`backups/.maintenance.lock`)과 별개라서 복구 중에도 배포가 서비스를 다시 열 수 있다. 다른 복구와 외부 DDL(특히 DB 생성·이름 변경·삭제)도 중단한다. 사본 정리와 서비스 확인이 끝날 때까지 이 상태를 유지한다. DROP은 이름 변경 트랜잭션 밖에서 실행되므로 외부 작업을 통제할 수 없으면 복구를 시작하지 않는다.
2. `deploy/`에서 다음 조회 결과와 작업 시작 시각, 실행 계정, 임시 경로(`TMPDIR` 기본값 `/tmp`)를 접근이 제한된 작업 기록에 남긴다. 원본 `dadeul`의 OID와 기존 사본을 구별하지 못하면 진행하지 않는다.

   ```sh
   docker compose exec -T postgres psql -X -U dadeul -d postgres -c "
     SELECT datname, oid FROM pg_database
     WHERE datname = 'dadeul' OR datname ~ '^dadeul_(restore|discard|previous)_'
     ORDER BY datname;"
   ```

`backup.sh`는 덤프 선두에 같은 UTC 시각을 `-- dadeul-backup-created-at: YYYY-MM-DDTHH:MM:SSZ` 헤더로 기록한다. 복구는 잠금을 획득한 뒤 백업을 비공개 임시 사본으로 한 번만 복사하고, 파일 이름과 덤프 헤더의 생성 시각이 모두 유효하고 서로 일치하며 나이가 0일 이상 7일 이하인 사본만 허용한다. 7일을 초과했거나, 미래 시각이거나, 생성 시각을 확인할 수 없는 백업은 서비스 중지와 복구 전에 거부하고 중단한다.

팀 스테이징은 root crontab에 `backup.sh`를 매일 한 번 등록한다. 서버 시간대는 UTC이므로 KST 04:00은 `0 19 * * *`이다. `sudo crontab -e`로 `0 19 * * * /opt/dadeul/deploy/backup.sh >> /var/log/dadeul-backup.log 2>&1` 한 줄을 추가하고 `sudo crontab -l`로 확인한다. 스크립트가 자기 디렉터리로 이동하므로 작업 경로를 따로 지정하지 않는다. 같은 실행에서 7일이 지난 덤프를 지운다. 등록 직후 같은 명령을 한 번 수동 실행해 새 덤프와 로그의 `backup:` 줄을 확인한다.

복구는 현 DB의 최신 삭제 대장과 덤프의 대장 양쪽에서 30일이 지나지 않은 행만 원래 `deleted_at` 시각 그대로 보존·재적용하고, 30일 이상 지난 행은 서비스를 개방하기 전에 제거한다. 다시 탈퇴한 계정은 평소 탈퇴와 똑같이 서버 안내 문장에서 이름이 지워지고 확정할 사람이 없는 열린 약속 투표가 취소된다. 새 DB에서 마이그레이션과 삭제 재적용이 끝난 후 교체하며, 대장이 없으면 서비스는 중지 상태로 남는다. 호스트 전체 손실 시에는 최신 대장을 별도로 확보하기 전까지 공개하지 않는다. 새 복구 스크립트는 빈 DB에 적재할 수 있는 덤프를 요구한다.

삭제 대장(`account_deletions`) 항목은 `deleted_at` 기준 30일이 지나면 서버가 기동 시 1회 및 주기적으로 자동 파기한다. 파기와 복구 기록에는 계정 해시나 개인정보를 남기지 않는다.

사진 삭제 기록(`profile_photo_deletions`)도 복구할 때 같은 방식으로 확보하고 다시 적용한다. 지우거나 바꾸거나 탈퇴로 삭제된 사진 ID의 해시와 시각만 있으며, `deleted_at` 기준 8일(백업 7일에 하루를 더한 기간)이 지나면 자동 파기한다. 현 DB에 이 테이블이 없거나 읽을 수 없으면 복구를 멈춘다. 백업 뒤에 바꾼 사진은 이전 사진과 새 사진이 모두 없는 상태가 되므로 이용자가 다시 올려야 한다.

복구하면 백업에 든 모든 로그인, AI 연결과 토큰, 방의 AI 허용, 진행 중인 연결 코드와 인증 상태를 지우고, 기다리거나 이미 한 승인은 만료시킨다(057). 백업 뒤에 로그아웃한 기기나 해제한 AI가 다시 접근하지 못하게 하기 위해서다. 건너뛰는 방법은 없고, 실패하면 DB를 교체하지 않으며 서비스는 중지 상태로 남는다.

**복구 실패 시 잔여 DB 점검**

교체 전 적재·마이그레이션·삭제 재적용이 실패하면 스크립트가 유지보수 잠금 안에서 이번 실행의 임시 DB만 제거한다. 원본과 사본의 이름·OID가 맞지 않거나 교체 명령을 이미 보냈다면 사본을 자동으로 지우지 않는다. 강제 종료나 연결 끊김으로도 사본이 남을 수 있다. 사본에는 탈퇴 계정과 로그인 정보가 남을 수 있고 백업 파일의 7일 자동 삭제가 적용되지 않는다.

1. `inspect residual databases` 경고, 교체 이후 오류 또는 비정상 종료가 있으면 서비스를 멈춘 채로 둔다. 다른 복구·백업·수동 DB 변경을 중지하고 `deploy/`에서 아래처럼 유지보수 잠금을 잡는다. 잠금 안에서 별도 셸이 열린다.

   ```sh
   flock -x backups/.maintenance.lock bash
   docker compose ps -a
   docker compose exec -T postgres psql -X -U dadeul -d postgres -c "
     SELECT d.datname, d.oid, count(a.pid) AS connections
     FROM pg_database d LEFT JOIN pg_stat_activity a ON a.datid = d.oid
     WHERE d.datname = 'dadeul' OR d.datname ~ '^dadeul_(restore|discard|previous)_'
     GROUP BY d.datname, d.oid ORDER BY d.datname;"
   ```
2. `restore_`는 적재용, `discard_`는 제거 직전, `previous_`는 교체 전 원본일 수 있다. 작업 전후의 OID와 DB 관리 기록을 대조한다. 이름이나 접속 수만 보고 지우지 않는다. 교체 여부나 소유가 불명확하면 모두 보존하고 DB 담당자에게 확인한다. 로그와 문의에는 사용자 데이터나 인증 값을 넣지 않는다.
3. 강제 종료 후에는 DB 사본 외에 실행 당시 `${TMPDIR:-/tmp}/dadeul-restore.XXXXXX` 형식의 임시 디렉터리도 확인한다. 덤프 사본과 삭제 대장, SQL, 오류 파일이 남을 수 있다. 내용을 출력하지 말고 소유자·생성 시각과 실행 기록으로 해당 작업의 파일인지 확인한다. 실행 중인 프로세스가 없고 소유가 분명한 디렉터리만 개별 제거한다. 와일드카드로 일괄 삭제하지 않는다.
4. 이번 실패의 불필요한 사본임이 확인된 경우에만 DB 담당자가 잠금 안에서 이름·OID와 접속 없음까지 다시 확인하고 해당 DB 하나만 제거한다. 강제 종료나 접두사 일괄 삭제는 하지 않는다. 조회를 반복해 원본 보존과 사본 제거를 확인하고 `exit`로 잠금을 놓은 뒤 복구를 재시도한다. 성공 후 `/api/health` 응답도 확인한다.

**복구 뒤 이용자에게 알릴 것** — 서비스를 연 직후 아래 내용을 알린다. 서비스 안에는 전체 알림 기능이 없으므로 알릴 경로는 운영자가 고른다.

- 어느 시각의 백업으로 돌아갔는지(파일 이름의 UTC 시각을 한국 시각으로 바꿔 적는다)와 그 뒤의 메시지와 변경은 없어졌다는 것
- 모두 로그아웃되었으니 다시 로그인해야 한다는 것
- AI를 다시 연결하고 방마다 다시 허용해야 하며, 그전에는 방에서 읽기만 할 수 있다는 것. 다시 연결되지 않으면 AI 앱에서 다들 연결을 지우고 새로 추가한다
- 기다리던 승인과 이미 한 승인은 만료되었으니 필요하면 다시 요청해야 한다는 것
- 그 시각 뒤에 지운 기억, 사정 카드, 기록과 나간 방이 돌아올 수 있으니 확인하고 다시 지우거나 나가야 한다는 것
- 공개 범위 같은 설정도 그 시각으로 돌아갔으니 확인해야 한다는 것
- 그 시각 뒤에 바꾼 프로필 사진은 다시 올려야 한다는 것

디렉터리 심사 계정도 로그아웃되고 연결이 끊긴다. 심사 중이면 심사 포털에 알리고, 다시 로그인해 AI를 연결하고 방의 AI 허용을 켠다.

인스턴스 자체가 사라지는 경우를 대비해 가끔 백업 파일을 로컬로 받아 둔다:
`scp -i dadeul.pem 'ubuntu@<IP>:dadeul/deploy/backups/*.sql.gz' .`
(EBS 스냅샷은 크레딧을 쓰므로 필요할 때만.)

## 6-1. 사전 신청 데이터 (/hello, 025)

신청 이메일은 PostgreSQL이 아니라 `hello` 컨테이너의 `hello-data` 볼륨(`/data/hello.db`, SQLite)에 있다.
`backup.sh` 대상이 아니다. 신청 후 1년이 지난 행은 서버가 1시간마다 지운다. 출력은 건수뿐이다.

```sh
docker compose exec hello node src/admin.mjs count
docker compose exec hello node src/admin.mjs delete <이메일>    # 철회 요청: 즉시 삭제
docker compose exec hello node src/admin.mjs purge-all --yes    # 출시 안내 발송 직후 전부 삭제
```

접수를 잠시 닫으려면 `deploy/.env`에 `HELLO_SIGNUP_OPEN=0`을 넣고 `docker compose up -d hello`.

## 7. 메모리 예산 (2 GiB + 스왑 2 GiB)

| 컨테이너    | 한도                                 | 로컬 측정 (유휴) |
| ----------- | ------------------------------------ | ---------------- |
| postgres    | 256 MiB (`shared_buffers=64MB`)      | 약 50 MiB        |
| server      | 384 MiB (`--max-old-space-size=256`) | 약 70 MiB        |
| web (Caddy) | 128 MiB                              | 약 50 MiB        |
| hello       | 64 MiB                               | 약 15 MiB        |

## 8. 로컬에서 같은 구성 확인

```sh
cd deploy
printf 'SITE_ADDRESS=:80\nPUBLIC_ORIGIN=http://localhost:8080\nPOSTGRES_PASSWORD=local\nHTTP_PORT=8080\nHTTPS_PORT=8443\n' > .env
docker compose up -d --build && ./check.sh http://localhost:8080
docker compose down -v && rm .env
```

## 9. 정리 (크레딧 소진 전 또는 끝낼 때)

EC2 인스턴스 종료 → EBS 볼륨 삭제 확인 → Elastic IP 해제 → 남은 스냅샷 삭제.

## AI의 약속 만들기 켜기 (054)

`AI_REQUEST_CREATE_ENABLED`는 기본값이 `0`이고 정확히 `1`일 때만 켜진다. 켜면 도구 목록과 연결 안내, 동의 문구가 바뀐다. 다음 순서로 켠다.

1. ChatGPT와 Claude 디렉터리 심사가 끝났는지 확인한다. 심사 중에는 켜지 않는다.
2. "허용하면 이 방에 약속 요청과 투표가 바로 올라가요."를 보이는 웹이 배포됐는지 `/settings/agents/review`을 열어 확인한다. 이전 화면은 실행되지 않는다고 안내하므로 먼저 켜지 않는다.
3. `deploy/.env`에 `AI_REQUEST_CREATE_ENABLED=1`을 넣고 서버를 다시 시작한다.
4. 시험 계정으로 도구 목록에 `request.create`가 하나 늘었는지, 만든 투표를 취소할 수 있는지 확인한다.

되돌릴 때는 값을 `0`으로 바꾸고 서버를 다시 시작한다. 이미 만든 투표는 남고, 대기 중이던 승인은 허용해도 만들어지지 않는다.

## AI가 내 사정을 읽는 기능 켜기 (041, 040)

`AI_OWNER_CONTEXT_ENABLED`는 기본값이 `0`이고 정확히 `1`일 때만 켜진다. 켜면 도구 `context.read`와 기억 공유가 생기고 연결 안내, 동의 문구, 공개 설정 화면, AI 출력 검사가 바뀐다. 다음 순서로 켠다.

1. ChatGPT와 Claude 디렉터리 심사가 끝났는지 확인한다. 심사 중에는 켜지 않는다.
2. 공개 설정 화면의 "내 AI가 이 방에서 읽는 내용"과 기억 공유 화면이 든 웹이 배포됐는지 확인한다.
3. [바꿀 문장](../specs/041-situation-card-assistant/contracts/privacy-notice.md)대로 고친 처리방침이 시행 중인지 확인한다. 시행일 전에는 켜지 않는다.
4. `deploy/.env`에 `AI_OWNER_CONTEXT_ENABLED=1`을 넣고 서버를 다시 시작한다.
5. 시험 계정으로 도구 목록에 `context.read`가 하나 늘었는지, 공개 설정 화면에 보이는 내용과 도구가 준 내용이 같은지 확인한다.

되돌릴 때는 값을 `0`으로 바꾸고 서버를 다시 시작한다. 공유한 기억은 나만 보는 기억으로 다루고 AI가 말하지 못하게 막는다. 이미 AI에 준 내용은 되돌릴 수 없다.

## 디렉터리 심사

기존 `REVIEW_USER_ID`, `REVIEW_ROOM_ID`, `REVIEW_PASSWORD_HASH`는 Claude에 사용한다. ChatGPT는 각각 `CHATGPT_REVIEW_USER_ID`, `CHATGPT_REVIEW_ROOM_ID`, `CHATGPT_REVIEW_PASSWORD_HASH`로 다른 합성 계정과 방을 지정한다. 계정마다 전용 방 한 곳만 가입하고 서로 다른 비밀번호와 소금을 사용한다. 인증 서버에는 해시만 전달한다.

OpenAI 포털이 발급한 공개 확인 문자열은 `OPENAI_APPS_CHALLENGE`에 설정한다. 배포 후 `/.well-known/openai-apps-challenge` 응답 본문이 정확히 일치하는지 확인한다.

OpenAI 심사 포털이 표시한 정확한 OAuth 리디렉션 주소는 `CHATGPT_DIRECTORY_CALLBACK`에 설정한다. ChatGPT 동적 등록 인가 요청에서 대상이 생략되면 다들의 MCP 주소를 사용한다. 코드 교환에서도 대상만 생략된 경우 같은 클라이언트 ID, 등록 콜백, 코드에 저장된 MCP 주소와 PKCE를 검증한다. 미설정 시 기존 대상 검사를 적용한다.

### 심사 영상 접근 제한 (044)

영상 제공은 기본적으로 꺼져 있다. 승인된 검증에서만 기존 심사 링크의 정확한 경로를 프록시의 비공개 설정에 입력한다. 이 값은 브라우저 재생 URL의 경로 부분이며, 쿼리나 정적 자산 경로를 사용하지 않는다. 프록시는 정확한 요청만 내부 인증 경로로 보내고 받은 내부 헤더는 제거한다. 프록시 로그에서 요청 URI와 인증 및 리퍼러 헤더를 제외한다.

영상 제공에는 심사 로그인 활성화, 해당 제출과 같은 포털을 가리키는 `REVIEW_VIDEO_PORTAL`, 해당 심사 로그인에서 새로 발급한 웹 세션이 필요하다. 운영자는 `REVIEW_VIDEO_SOURCE`로 비공개 디렉터리를 백엔드에 읽기 전용으로 연결한다. 서버는 그 안의 `video.mp4`만 읽으며 웹의 정적 루트에는 파일을 두지 않는다.

파일 배치 전 실제 주소의 무인증 차단, 캐시 제외 및 검토 브라우저의 인증 쿠키 전달을 확인한다. 확인 실패 또는 롤백 시 `REVIEW_VIDEO_ENABLED=0`으로 영상 제공을 끄고 해당 주소의 HEAD·GET·Range에서 미디어가 반환되지 않는지 확인한다. 세션의 nullable 포털 기록을 소급 수정하거나 기존 로그인을 해제할 필요는 없다.

### 개인 지목 답장의 전송 확인

기존 스테이징 업데이트는 승인된 커밋 확인과 빌드가 끝난 뒤 배포 잠금 안에서 서버 전용 `REPLY_INTENT_SECRET`을 준비한다. 기존 환경 파일에 항목이 없거나 비어 있고 이전 키도 없을 때만 최초 생성한다. 기존 값을 자동 교체하지 않는다. 중복·해석 불가·짧은 값은 덮어쓰지 않고 배포를 중단한다. 현재 키와 이전 키는 한 줄씩 따옴표 없는 32자 이상의 임의 값으로 관리하고 다른 서비스의 키와 공유하지 않는다. 스테이징은 32바이트 난수를 16진수로 기록한다. 설정과 컨테이너 환경을 화면이나 로그에 출력하지 않는다.

서버 교체 후 실행 중인 컨테이너에서 환경 파일과 현재 값의 일치 및 전송 비교 함수의 동작을 확인한다. 실패하면 웹 전환을 멈춘다. 이 검사는 실제 방에 글을 쓰지 않는다. 직접 설치한 서버에서 값이 없으면 기존 호출은 유지되며 새 준비와 유효 식별자 처리는 사용할 수 없다.

교체 시에는 모든 호출자의 준비와 재시도를 먼저 중지한다. 기존 값을 `REPLY_INTENT_SECRET_PREVIOUS`에 보존하고 새 값을 현재 항목에 설정한 뒤 전체 서버를 같은 설정으로 전환한다. 마지막 기존 키 발급부터 최소 한 시간 동안 이전 값을 유지한다. 그 전에 다시 교체하지 않는다. 중간 경로의 헤더 전달과 로그 제외, 모든 서버의 준비 기능을 확인한 뒤 호출을 재개한다. 구버전 복귀 시에도 식별자 사용과 자동 재시도를 먼저 중지한다. 지원 서버와 이전 서버를 섞은 상태에서 기존 경로로 재전송하지 않는다.
