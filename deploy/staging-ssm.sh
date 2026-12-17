#!/usr/bin/env bash
set -euo pipefail

# Run Command runs as root, matching the existing Compose deployment.
cd /opt/dadeul
exec 9>/run/lock/dadeul-staging-deploy.lock
flock -n 9

GIT_TERMINAL_PROMPT=0 git -c credential.helper= fetch --depth=1 https://github.com/JetProc/dadeul.git main
git checkout --detach FETCH_HEAD
cd deploy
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
