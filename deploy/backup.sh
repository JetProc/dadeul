#!/usr/bin/env bash
# Create a complete dump atomically and expire dumps after seven days.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p backups
exec 9>backups/.maintenance.lock
flock -x 9
umask 077
ts=$(date -u +%Y%m%dT%H%M%SZ)
created_at="${ts:0:4}-${ts:4:2}-${ts:6:2}T${ts:9:2}:${ts:11:2}:${ts:13:2}Z"
file="backups/dadeul-$ts.sql.gz"
tmp=$(mktemp backups/.dump.XXXXXX)
trap 'rm -f "$tmp"' EXIT
{
  printf -- '-- dadeul-backup-created-at: %s\n' "$created_at"
  docker compose exec -T postgres pg_dump -U dadeul dadeul
} | gzip > "$tmp"
mv "$tmp" "$file"
find backups -type f -name 'dadeul-*.sql.gz' -mmin +10079 -delete
echo "backup: $file"
