# dadeul 스테이징 배포 (EC2 한 대 + Docker)

서버, PostgreSQL, 웹을 AWS EC2 인스턴스 한 대에서 `docker compose`로 돌린다.

```
브라우저 ──HTTPS──▶ Caddy (web)  ─┬─ /            → Vite 빌드 정적 파일 (SPA)
                                  ├─ /api/*       → server:3000 (접두사 제거, socket.io 포함)
                                  ├─ /mcp, /oauth/*, /.well-known/* → server:3000 (그대로)
                                  └─ /hello, /hello/* → hello:3100 (소개 페이지·사전 신청, 025)
                   server (NestJS) ──▶ postgres (볼륨 postgres-data)
```

- 웹, API, WebSocket이 모두 같은 출처라서 세션 쿠키가 1st-party로 동작하고 브라우저 CORS 문제가 없다.
- HTTPS 인증서는 Caddy가 Let's Encrypt에서 자동으로 받고 갱신한다. 주소는 도메인을 사지 않고
  `sslip.io`를 쓴다. `dadeul.3-35-10-20.sslip.io`는 `3.35.10.20`으로 풀린다.
- 웹은 `VITE_API_URL=/api`로 빌드되고 socket.io는 `/api/socket.io` 경로로 연결한다.

| 파일           | 내용                                                                           |
| -------------- | ------------------------------------------------------------------------------ |
| `compose.yaml` | postgres, server, web(Caddy) 서비스와 메모리 한도                              |
| `Dockerfile`   | `server`, `web` 두 타깃. 서버는 기동 시 `prisma migrate deploy`를 먼저 실행    |
| `Caddyfile`    | HTTPS, 정적 파일, 프록시 규칙                                                  |
| `.env.example` | 비밀값 예시. 실제 값은 `deploy/.env`에만 둔다 (커밋 금지, `.gitignore`에 있음) |
| `check.sh`     | 배포 후 HTTPS, API, WebSocket, OAuth 메타데이터 점검                           |
| `backup.sh`    | `pg_dump` 백업 (최근 14개 유지)                                                |

## 1. 주인이 직접 할 일 (AWS 콘솔)

1. **AWS 가입**: <https://aws.amazon.com/free> 에서 가입하고 **무료 플랜(Free plan)**을 고른다.
   크레딧(최대 $200)은 6개월 동안 쓸 수 있고, 무료 플랜은 크레딧을 다 쓰거나 기간이 끝나면 계정이 닫힌다
   (유료 플랜으로 올리지 않는 한 요금이 청구되지 않는다). 루트 계정에 MFA를 켠다.
2. **결제 알림**: Billing and Cost Management → Budgets → "Zero spend budget"과 월 $20 정도의
   비용 예산을 만들고 알림 이메일을 등록한다. 크레딧 잔액은 Billing → Credits에서 본다.
3. **리전**: 서울 `ap-northeast-2`.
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

### 이메일 발송 (로그인 코드)

스테이징은 `DEV_AUTH`를 끈다(compose에서 `DEV_AUTH=0`, `NODE_ENV=production`이라 서버도 무시한다).
그래서 **SMTP를 설정하지 않으면 로그인 코드가 나가지 않아 아무도 로그인할 수 없다.**

- `SMTP_URL`: `smtps://사용자:비밀번호@호스트:465` 형식 (nodemailer URL). 사용자 이름의 `@`는 `%40`으로 쓴다.
- `MAIL_FROM`: 보내는 사람, 예: `"dadeul staging <you@gmail.com>"`

가장 쉬운 방법은 Gmail 앱 비밀번호다: Google 계정 2단계 인증 → 앱 비밀번호 생성 →
`SMTP_URL=smtps://you%40gmail.com:앱비밀번호16자@smtp.gmail.com:465`.
(AWS SES를 쓰려면 도메인 검증과 샌드박스 해제가 필요해 스테이징에는 권하지 않는다.)
AWS는 EC2의 25번 포트 외부 발송을 막으므로 465(또는 587, `smtp://`)를 쓴다.

## 4. 기동과 점검

```sh
cd ~/dadeul/deploy
docker compose up -d --build        # 첫 빌드는 t4g.small에서 몇 분 걸린다
docker compose ps
docker compose logs -f server       # 마이그레이션과 "Nest application successfully started" 확인
./check.sh https://dadeul.3-35-10-20.sslip.io
```

`check.sh`가 보는 것: 인증서 유효성, HTTP→HTTPS 리디렉션, HSTS, `/`와 SPA 딥링크, `/api/health`,
인증 가드(401), dev outbox 꺼짐(404), socket.io 핸드셰이크, WebSocket 업그레이드(101),
`/.well-known/oauth-protected-resource`·`oauth-authorization-server`.
OAuth 메타데이터는 013이 들어오기 전까지 경고만 낸다(서버까지 도달하는지는 확인한다).
013 배포 뒤에는 `REQUIRE_OAUTH=1 ./check.sh ...`로 실패 처리한다.

인증서 발급이 실패하면 `docker compose logs web`을 보고, 80/443 보안 그룹과 Elastic IP가 맞는지 확인한다.
Let's Encrypt는 같은 이름에 주 5회 발급 제한이 있으니 `caddy-data` 볼륨을 지우지 않는다.

## 5. 업데이트

```sh
cd ~/dadeul && git pull
cd deploy && docker compose up -d --build
docker image prune -f
./check.sh https://<SITE_ADDRESS>
```

## 6. 백업과 복구

DB 데이터는 `dadeul-staging_postgres-data` 볼륨에 있다. `docker compose down`은 볼륨을 남기지만
**`down -v`는 DB를 지운다.**

```sh
./backup.sh                                     # deploy/backups/dadeul-<시각>.sql.gz
crontab -e                                      # 매일 04:00 UTC
0 4 * * * cd /home/ubuntu/dadeul/deploy && ./backup.sh >> backups/cron.log 2>&1

# 복구
gunzip -c backups/<파일>.sql.gz | docker compose exec -T postgres psql -U dadeul dadeul
```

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
