#!/usr/bin/env bash
# Restore a trusted staging backup while preserving withdrawals made after that backup.
set -euo pipefail
cd "$(dirname "$0")"
backup=${1:?usage: restore.sh backups/dadeul-TIMESTAMP.sql.gz}
gzip -t -- "$backup"
exec 9>backups/.maintenance.lock
flock -x 9
umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
sql() { docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U dadeul "$@"; }
candidate="dadeul_restore_$$"
previous="dadeul_previous_$$"
docker compose stop web server
# An unavailable original ledger is a hard failure; never substitute one from an older dump.
sql -d dadeul -c "COPY account_deletions TO STDOUT" > "$work/ledger"
sql -d postgres -c "CREATE DATABASE $candidate"
gzip -dc -- "$backup" | sql -d "$candidate" > /dev/null
docker compose run --rm --no-deps -e RESTORE_DB="$candidate" server sh -ec '
  export DATABASE_URL="${DATABASE_URL%/*}/$RESTORE_DB"
  ./node_modules/.bin/prisma migrate deploy'
{
  cat <<'SQL'
BEGIN;
CREATE TEMP TABLE latest_deletions (LIKE account_deletions);
COPY latest_deletions FROM STDIN;
SQL
  cat "$work/ledger"
  cat <<'SQL'
\.
INSERT INTO account_deletions SELECT * FROM latest_deletions ON CONFLICT DO NOTHING;
DELETE FROM users u USING account_deletions d
 WHERE encode(sha256(convert_to(u.id, 'UTF8')), 'hex') = d.account_hash;
COMMIT;
SQL
} | sql -d "$candidate"
sql -d postgres -c "BEGIN; ALTER DATABASE dadeul RENAME TO $previous; ALTER DATABASE $candidate RENAME TO dadeul; COMMIT;"
sql -d postgres -c "DROP DATABASE $previous"
docker compose up -d server web
