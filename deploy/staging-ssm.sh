#!/usr/bin/env bash
set -euo pipefail

# Run Command runs as root, matching the existing Compose deployment.
cd /opt/dadeul
exec 9>/run/lock/dadeul-staging-deploy.lock
flock -n 9

GIT_TERMINAL_PROMPT=0 git -c credential.helper= fetch --depth=1 https://github.com/JetProc/dadeul.git main
git checkout --detach FETCH_HEAD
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
  docker container prune -f >/dev/null 2>&1 || true
}
trap cleanup_build_cache EXIT

# Free old build layers and dangling images before rebuilding; never touch volumes/Postgres data.
cleanup_build_cache
docker compose up -d --build

for attempt in {1..4}; do
  if REQUIRE_OAUTH=1 ./check.sh https://dadeul.app >/dev/null 2>&1; then
    echo 'Staging check passed (REQUIRE_OAUTH=1).'
    exit 0
  fi
  if (( attempt < 4 )); then
    sleep 5
  fi
done

echo 'Staging check failed (REQUIRE_OAUTH=1).' >&2
exit 1
