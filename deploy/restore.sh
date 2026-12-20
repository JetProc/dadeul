#!/usr/bin/env bash
# Restore a trusted staging backup while preserving withdrawals made after that backup.
set -euo pipefail
cd "$(dirname "$0")"
backup=${1:?usage: restore.sh backups/dadeul-TIMESTAMP.sql.gz}
gzip -t -- "$backup"

# Refuse backups older than seven days, or whose creation time cannot be verified.
backup_name=${backup##*/}
if [[ ! $backup_name =~ ^dadeul-([0-9]{8}T[0-9]{6}Z)\.sql\.gz$ ]]; then
  echo "restore: cannot verify backup creation time" >&2
  exit 1
fi
stamp=${BASH_REMATCH[1]}
iso="${stamp:0:4}-${stamp:4:2}-${stamp:6:2} ${stamp:9:2}:${stamp:11:2}:${stamp:13:2}"
if created=$(date -u -d "$iso" +%s 2>/dev/null); then
  :
elif created=$(date -u -j -f "%Y-%m-%d %H:%M:%S" "$iso" +%s 2>/dev/null); then
  :
else
  echo "restore: cannot verify backup creation time" >&2
  exit 1
fi
normalized=$(date -u -d "@$created" +%Y%m%dT%H%M%SZ 2>/dev/null || date -u -r "$created" +%Y%m%dT%H%M%SZ 2>/dev/null || true)
if [[ $normalized != "$stamp" ]]; then
  echo "restore: cannot verify backup creation time" >&2
  exit 1
fi
age=$(( $(date -u +%s) - created ))
if (( age > 7 * 24 * 60 * 60 )); then
  echo "restore: backup is older than 7 days" >&2
  exit 1
fi

exec 9>backups/.maintenance.lock
flock -x 9
umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fail() { echo "restore: $1" >&2; exit 1; }
sql() { docker compose exec -T postgres psql -X -q -v ON_ERROR_STOP=1 -U dadeul "$@"; }
candidate="dadeul_restore_$$"
previous="dadeul_previous_$$"
if ! docker compose stop web server > /dev/null 2> "$work/docker.err"; then
  fail "could not stop services"
fi
# An unavailable original ledger is a hard failure; never substitute one from an older dump.
if ! sql -d dadeul -c "COPY account_deletions TO STDOUT" > "$work/ledger" 2> "$work/psql.err"; then
  fail "could not preserve the deletion ledger"
fi
if ! sql -d postgres -c "CREATE DATABASE $candidate" > /dev/null 2> "$work/psql.err"; then
  fail "could not create restore database"
fi
if ! gzip -dc -- "$backup" 2> "$work/gzip.err" | sql -d "$candidate" > /dev/null 2> "$work/psql.err"; then
  fail "could not load backup"
fi
if ! docker compose run --rm --no-deps -e RESTORE_DB="$candidate" server sh -ec '
  export DATABASE_URL="${DATABASE_URL%/*}/$RESTORE_DB"
  ./node_modules/.bin/prisma migrate deploy' > /dev/null 2> "$work/migrate.err"; then
  fail "could not migrate restore database"
fi
if ! {
  cat <<'SQL'
BEGIN;
CREATE TEMP TABLE latest_deletions (LIKE account_deletions);
COPY latest_deletions FROM STDIN;
SQL
  cat "$work/ledger"
  cat <<'SQL'
\.
DELETE FROM account_deletions
 WHERE deleted_at <= now() - interval '30 days';
INSERT INTO account_deletions (account_hash, deleted_at)
 SELECT account_hash, deleted_at FROM latest_deletions
  WHERE deleted_at > now() - interval '30 days'
 ON CONFLICT (account_hash) DO NOTHING;
DELETE FROM users u USING account_deletions d
 WHERE encode(sha256(convert_to(u.id, 'UTF8')), 'hex') = d.account_hash;
COMMIT;
SQL
} | sql -d "$candidate" > /dev/null 2> "$work/psql.err"; then
  fail "could not reconcile the deletion ledger"
fi
if ! sql -d postgres -c "BEGIN; ALTER DATABASE dadeul RENAME TO $previous; ALTER DATABASE $candidate RENAME TO dadeul; COMMIT;" > /dev/null 2> "$work/psql.err"; then
  fail "could not swap restore database"
fi
if ! sql -d postgres -c "DROP DATABASE $previous" > /dev/null 2> "$work/psql.err"; then
  fail "could not drop previous database"
fi
if ! docker compose up -d server web > /dev/null 2> "$work/docker.err"; then
  fail "could not start services"
fi
