# 035 확인 방법

```sh
pnpm install
DATABASE_URL=postgresql://jetproc@localhost:5432/dadeul_035_impl pnpm --filter @dadeul/server exec prisma migrate deploy
DATABASE_URL=postgresql://jetproc@localhost:5432/dadeul_035_impl pnpm --filter @dadeul/server db:check
DATABASE_URL=postgresql://jetproc@localhost:5432/dadeul_035_impl pnpm test
pnpm lint
pnpm typecheck
```

새 e2e는 `connection-links`, `join-onboarding`, `join-readonly`, `join-security`, `join-permissions`이며, 모두 가상 값과 `FakeClock`을 쓴다. 화면 테스트는 `apps/web/src/features/connect` 아래에 있다. 수동 확인 매트릭스 M-01–M-06은 실제 외부 서비스 계정이 필요한 항목으로 남겨 두었다.
