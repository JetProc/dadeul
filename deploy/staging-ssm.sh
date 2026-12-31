#!/usr/bin/env bash
set -euo pipefail

# Run Command runs as root, matching the existing Compose deployment.
cd /opt/dadeul
exec 9>/run/lock/dadeul-staging-deploy.lock
flock -n 9

approved_sha=${1:?Missing approved commit}
[[ "$approved_sha" =~ ^[0-9a-f]{40}$ ]] || exit 1
git diff --quiet HEAD --
GIT_TERMINAL_PROMPT=0 git -c credential.helper= fetch --depth=1 https://github.com/JetProc/dadeul.git "$approved_sha"
[[ "$(git rev-parse FETCH_HEAD)" == "$approved_sha" ]] || exit 1
git checkout --detach "$approved_sha"
[[ "$(git rev-parse HEAD)" == "$approved_sha" ]] || exit 1
git diff --quiet HEAD --
echo "Deploying verified commit $approved_sha"
cd deploy

# Docker Compose mounts the staging journal namespace socket into each container. After a reboot
# the socket unit may need starting before containers can be created; fail clearly if missing.
if [ ! -S /run/systemd/journal.dadeul/dev-log ] && command -v systemctl >/dev/null 2>&1; then
  systemctl start systemd-journald@dadeul.socket >/dev/null 2>&1 || true
fi
if [ ! -S /run/systemd/journal.dadeul/dev-log ]; then
  echo 'Staging journal socket /run/systemd/journal.dadeul/dev-log is missing. Run deploy/setup-logs.sh.' >&2
  exit 1
fi

# Always reclaim build cache on exit so repeated builds cannot fill the 20 GiB EC2 disk.
cleanup_build_cache() {
  docker builder prune -af >/dev/null 2>&1 || true
  docker image prune -f >/dev/null 2>&1 || true
}
trap cleanup_build_cache EXIT

# Probe the local TLS listener directly. Never send cookies, authorization, a real ID or a body.
probe() {
  curl -q --noproxy '*' --resolve dadeul.app:443:127.0.0.1 --max-time 4 -sS \
    -X "$1" -D - -o /dev/null "https://dadeul.app$2" |
    awk '{ sub(/\r$/, "") } /^HTTP\// { code=$2 } tolower($1)=="x-dadeul-link-cancel:" { marker=$2 }
         END { print code ":" marker }'
}

routes_ready() {
  local phase=$1 prefix result
  for prefix in '' /api; do
    result=$(probe DELETE "$prefix/pair/links/current") || return 1
    # An old unguarded server also returns 401. Require the proxy marker on both paths.
    [[ $result == 401:retired || ( $phase == guard && $result == 410:retired ) ]] || return 1
    if [[ $phase == ready ]]; then
      result=$(probe POST "$prefix/pair/links/probe/cancel") || return 1
      [[ $result == 401: ]] || return 1
    fi
  done
}

wait_routes() {
  local attempt
  for ((attempt=0; attempt<10; attempt++)); do
    if routes_ready "$1"; then return 0; fi
    sleep 2
  done
  return 1
}

# Persist the guard on pre-060 containers before reloading in place. A stale read-only
# bind mount cannot be replaced in place; recreate with the same static assets below.
reload_guard() {
  docker compose exec -T web sh -ec '
    cfg=/etc/caddy/Caddyfile
    next=$(mktemp /etc/caddy/guard.XXXXXX)
    trap "rm -f $next" EXIT
    cat > "$next"
    caddy validate --config "$next" --adapter caddyfile
    if ! cmp -s "$next" "$cfg"; then mv "$next" "$cfg"; fi
    caddy reload --config "$cfg" --adapter caddyfile
  ' < Caddyfile
}

restore_guarded_web() {
  # Keep the current Compose file and its read-only guard even when restoring old assets.
  if docker compose -f compose.yaml -f - up -d --no-build --no-deps --pull never --force-recreate web <<'YAML' && wait_routes guard
services:
  web:
    image: dadeul-staging-web:rollback-060
YAML
  then
    return 0
  fi
  echo 'Cannot verify legacy cancellation guard. Stopping public ingress.' >&2
  docker compose stop web
  return 1
}

# Run only under the approved checkout and deployment lock. Do not source the
# host environment, put keys in arguments or replace an existing assignment.
prepare_reply_key() (
  set +x
  umask 077
  [[ -f .env && ! -L .env && -r .env && -s .env ]] || exit 1
  [[ -z ${REPLY_INTENT_SECRET+x} && -z ${REPLY_INTENT_SECRET_PREVIOUS+x} ]] || exit 1
  # Accept simple, single assignments only. Ambiguous settings require operator review.
  state=$(awk '
    /^[[:space:]]*#/ { next }
    /^[[:space:]]*(export[[:space:]]+)?REPLY_INTENT_SECRET(_PREVIOUS)?[[:space:]=:]/ {
      if ($0 !~ /^REPLY_INTENT_SECRET(_PREVIOUS)?=[A-Za-z0-9_+.\/=\-]*$/) exit 1
      value = substr($0, index($0, "=") + 1)
      if (length(value) && length(value) < 32) exit 1
      if (/^REPLY_INTENT_SECRET=/) { count++; current = length(value) }
      else { oldCount++; previous = length(value) }
    }
    END {
      if (count > 1 || oldCount > 1 || (!current && previous)) exit 1
      print current ? "ready" : "missing"
    }' .env)
  [[ $state != ready ]] || exit 0
  next=$(mktemp .env.reply.XXXXXXXX)
  trap 'rm -f "$next"' EXIT
  sed '/^REPLY_INTENT_SECRET=$/d' .env > "$next"
  value=$(openssl rand -hex 32)
  [[ $value =~ ^[0-9a-f]{64}$ ]] || exit 1
  printf '\nREPLY_INTENT_SECRET=%s\n' "$value" >> "$next"
  chown --reference=.env "$next"
  chmod 600 "$next"
  mv "$next" .env
)

# Check the running container against the host without printing either value.
verify_reply_key() (
  set +x
  sed -n 's/^REPLY_INTENT_SECRET=//p' .env |
    docker compose exec -T server node --input-type=module -e '
      import {readFileSync} from "node:fs";
      import {replyDigest} from "./dist/mcp/mention-reply-retry.js";
      const expected = readFileSync(0, "utf8").trim();
      if (expected !== process.env.REPLY_INTENT_SECRET ||
          !replyDigest("probe", "room", {reply_to: "message", text: "probe"})) process.exit(1);
    '
)

# The staging workflow upgrades a running stack, never bootstraps it.
web_id=$(docker compose ps -q web)
[[ -n "$web_id" ]] || exit 1
docker tag "$(docker inspect --format '{{.Image}}' "$web_id")" dadeul-staging-web:rollback-060
if ! reload_guard || ! routes_ready guard; then
  restore_guarded_web
fi

cleanup_build_cache
docker compose build server hello web
routes_ready guard || { restore_guarded_web; exit 1; }
prepare_reply_key
docker compose up -d --no-build --no-deps server hello
if ! wait_routes ready || ! verify_reply_key; then
  routes_ready guard || restore_guarded_web
  echo 'Server routes or reply preparation are not ready. Keeping the guarded web.' >&2
  exit 1
fi

if docker compose up -d --no-build --no-deps web && wait_routes ready; then
  for attempt in {1..4}; do
    if REQUIRE_OAUTH=1 ./check.sh https://dadeul.app >/dev/null 2>&1; then
      echo 'Staging check passed (REQUIRE_OAUTH=1).'
      exit 0
    fi
    sleep 5
  done
fi

echo 'Web switch failed. Restoring previous assets with the cancellation guard.' >&2
restore_guarded_web
exit 1
