#!/usr/bin/env bash
# Create a complete dump atomically and expire dumps after seven days.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p backups
exec 9>backups/.maintenance.lock
flock -x 9
umask 077
file="backups/dadeul-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
tmp=$(mktemp backups/.dump.XXXXXX)
trap 'rm -f "$tmp"' EXIT
docker compose exec -T postgres pg_dump -U dadeul dadeul | gzip > "$tmp"
mv "$tmp" "$file"
find backups -type f -name 'dadeul-*.sql.gz' -mmin +10079 -delete
echo "backup: $file"
