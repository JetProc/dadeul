#!/usr/bin/env sh
# Dump the staging database to deploy/backups/ and keep the newest 14 dumps.
#   ./deploy/backup.sh            (cron: 0 4 * * * cd ~/dadeul && ./deploy/backup.sh)
# Restore:
#   gunzip -c deploy/backups/<file>.sql.gz | docker compose -f deploy/compose.yaml exec -T postgres psql -U dadeul dadeul
set -eu
cd "$(dirname "$0")"
mkdir -p backups
file="backups/dadeul-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
docker compose exec -T postgres pg_dump -U dadeul --clean --if-exists dadeul | gzip > "$file"
ls -1t backups/dadeul-*.sql.gz | tail -n +15 | xargs -r rm -f
echo "backup: $file"
