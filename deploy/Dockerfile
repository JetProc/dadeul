# Staging images for dadeul. Build from the repo root:
#   docker build -f deploy/Dockerfile --target server .
#   docker build -f deploy/Dockerfile --target web .
FROM node:22-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --filter '@dadeul/server...' --filter '@dadeul/web...'
# Same-origin API prefix; Caddy strips /api before proxying to the server.
ARG VITE_API_URL=/api
ENV VITE_API_URL=$VITE_API_URL
RUN pnpm turbo run build --filter=@dadeul/server --filter=@dadeul/web --concurrency=1

FROM node:22-bookworm-slim AS server
ENV NODE_ENV=production PORT=3000
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /app /app
USER node
WORKDIR /app/apps/server
EXPOSE 3000
# Apply pending migrations, then start the room server.
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && exec node dist/main.js"]

FROM caddy:2 AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv

# dadeul.app/hello intro page and email pre-signup (spec 025). No dependencies and no build step;
# signups live in the hello-data volume, never in the app's PostgreSQL.
FROM node:22-bookworm-slim AS hello
ENV NODE_ENV=production PORT=3100 HELLO_DB_PATH=/data/hello.db
WORKDIR /app
COPY --chown=node:node apps/hello/package.json ./
COPY --chown=node:node apps/hello/src ./src
COPY --chown=node:node apps/hello/public ./public
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3100
CMD ["node", "--no-warnings=ExperimentalWarning", "src/main.mjs"]
