#!/usr/bin/env bash
# Restore a trusted staging backup while preserving withdrawals and photo deletions made after it.
# Every sign-in and AI connection in the backup is dropped, so access ended since cannot return.
set -euo pipefail
cd "$(dirname "$0")"
backup=${1:?usage: restore.sh backups/dadeul-TIMESTAMP.sql.gz}
fail() { echo "restore: $1" >&2; exit 1; }

to_epoch() {
  local iso=$1 value
  if value=$(date -u -d "$iso" +%s 2>/dev/null); then
    printf '%s\n' "$value"
    return 0
  fi
  if value=$(date -u -j -f "%Y-%m-%d %H:%M:%S" "$iso" +%s 2>/dev/null); then
    printf '%s\n' "$value"
    return 0
  fi
  return 1
}

format_compact() {
  local epoch=$1
  date -u -d "@$epoch" +%Y%m%dT%H%M%SZ 2>/dev/null || date -u -r "$epoch" +%Y%m%dT%H%M%SZ 2>/dev/null
}

# Check the file name format before taking the lock, then validate a private snapshot.
backup_name=${backup##*/}
if [[ ! $backup_name =~ ^dadeul-([0-9]{8}T[0-9]{6}Z)\.sql\.gz$ ]]; then
  fail "cannot verify backup creation time"
fi
stamp=${BASH_REMATCH[1]}
iso="${stamp:0:4}-${stamp:4:2}-${stamp:6:2} ${stamp:9:2}:${stamp:11:2}:${stamp:13:2}"
if ! created=$(to_epoch "$iso"); then
  fail "cannot verify backup creation time"
fi
if ! compact=$(format_compact "$created") || [[ $compact != "$stamp" ]]; then
  fail "cannot verify backup creation time"
fi
expected_created_at="${stamp:0:4}-${stamp:4:2}-${stamp:6:2}T${stamp:9:2}:${stamp:11:2}:${stamp:13:2}Z"

exec 9>backups/.maintenance.lock
flock -x 9
umask 077
work=$(mktemp -d "${TMPDIR:-/tmp}/dadeul-restore.XXXXXX")
trap 'rm -rf "$work"' EXIT
snapshot="$work/backup.sql.gz"
if ! cp -- "$backup" "$snapshot" > /dev/null 2>&1; then
  fail "could not read backup archive"
fi

if ! gzip -t -- "$snapshot" > /dev/null 2>&1; then
  fail "invalid backup archive"
fi
if ! gzip -dc -- "$snapshot" 2> "$work/gzip.err" | sed -n '1,20p' > "$work/header"; then
  fail "invalid backup archive"
fi
header=$(awk '
  /^-- dadeul-backup-created-at: / {
    count++
    value = substr($0, length("-- dadeul-backup-created-at: ") + 1)
  }
  END {
    if (count == 1) print value
  }
' "$work/header")
if [[ ! $header =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]]; then
  fail "cannot verify backup creation time"
fi
if [[ $header != "$expected_created_at" ]]; then
  fail "backup creation time does not match file name"
fi
age=$(( $(date -u +%s) - created ))
if (( age < 0 )); then
  fail "backup creation time is in the future"
fi
if (( age > 7 * 24 * 60 * 60 )); then
  fail "backup is older than 7 days"
fi

sql() { docker compose exec -T postgres psql -X -q -v ON_ERROR_STOP=1 -U dadeul "$@"; }
candidate="dadeul_restore_$$"
if ! docker compose stop web server > /dev/null 2> "$work/docker.err"; then
  fail "could not stop services"
fi
# An unavailable original ledger is a hard failure; never substitute one from an older dump.
if ! sql -d dadeul -c "COPY account_deletions TO STDOUT" > "$work/ledger" 2> "$work/psql.err"; then
  fail "could not preserve the deletion ledger"
fi
if [[ ! -r "$work/ledger" ]]; then
  fail "could not read preserved deletion ledger"
fi
if ! sql -d dadeul -c "COPY profile_photo_deletions TO STDOUT" > "$work/photo-ledger" 2> "$work/psql.err"; then
  fail "could not preserve the photo deletion ledger"
fi
reconcile="$work/reconcile.sql"
if ! cat > "$reconcile" <<'SQL'
BEGIN;
CREATE TEMP TABLE latest_deletions (LIKE account_deletions);
COPY latest_deletions FROM STDIN;
SQL
then
  fail "could not build deletion ledger restore"
fi
if ! cat "$work/ledger" >> "$reconcile"; then
  fail "could not read preserved deletion ledger"
fi
if ! cat >> "$reconcile" <<'SQL'
\.
CREATE TEMP TABLE latest_photo_deletions (LIKE profile_photo_deletions);
COPY latest_photo_deletions FROM STDIN;
SQL
then
  fail "could not build deletion ledger restore"
fi
if ! cat "$work/photo-ledger" >> "$reconcile"; then
  fail "could not read preserved photo deletion ledger"
fi
if ! cat >> "$reconcile" <<'SQL'
\.
DELETE FROM account_deletions
 WHERE deleted_at <= now() - interval '30 days';
INSERT INTO account_deletions (account_hash, deleted_at)
 SELECT account_hash, deleted_at FROM latest_deletions
  WHERE deleted_at > now() - interval '30 days'
 ON CONFLICT (account_hash) DO NOTHING;
DELETE FROM users u USING account_deletions d
 WHERE encode(sha256(convert_to(u.id, 'UTF8')), 'hex') = d.account_hash;
-- Restorable backups are at most 7 days old; entries are kept one day longer.
DELETE FROM profile_photo_deletions
 WHERE deleted_at <= now() - interval '8 days';
-- Overwrite entries the withdrawal cascade above just added, keeping the original times.
INSERT INTO profile_photo_deletions (photo_hash, deleted_at)
 SELECT photo_hash, deleted_at FROM latest_photo_deletions
  WHERE deleted_at > now() - interval '8 days'
 ON CONFLICT (photo_hash) DO UPDATE SET deleted_at = EXCLUDED.deleted_at;
DELETE FROM profile_photos p USING profile_photo_deletions d
 WHERE encode(sha256(convert_to(p.id, 'UTF8')), 'hex') = d.photo_hash;
-- Spec 057: grants cascade to their tokens, authorization codes and room permissions.
DELETE FROM sessions;
DELETE FROM agent_grants;
DELETE FROM pairing_codes;
DELETE FROM connection_links;
DELETE FROM reply_prepares;
DELETE FROM pending_oauth_codes;
DELETE FROM social_auth_flows;
DELETE FROM email_challenges;
DELETE FROM account_migration_proofs;
DELETE FROM native_handoffs;
-- An approved row would answer a reconnected AI without asking the owner again.
UPDATE approvals SET status = 'expired' WHERE status IN ('pending', 'approved');
COMMIT;
SQL
then
  fail "could not build deletion ledger restore"
fi
# Bind the identity at CREATE, not by looking up a possibly reused name afterwards.
# PostgreSQL 17 accepts a user OID >= 16384 and rejects collisions.
if ! identity=$(sql -d dadeul -At -c "SELECT oid, replace(gen_random_uuid()::text, '-', '')
  FROM pg_database WHERE datname = current_database()" 2> "$work/psql.err") ||
  [[ ! $identity =~ ^([0-9]+)\|([0-9a-f]{32})$ ]]; then
  fail "could not identify current database"
fi
original_oid=${BASH_REMATCH[1]}
nonce=${BASH_REMATCH[2]}
candidate_oid=$((16384 + 16#${nonce:0:7}))
previous="dadeul_previous_$nonce"

# Check after RENAME while PostgreSQL still holds the locks. A name reused by
# another process must roll back the rename, never become a DROP target.
verify_pair() {
  printf '%s' "DO \$\$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_database WHERE datname = '$1' AND oid = $original_oid)
    OR NOT EXISTS (SELECT FROM pg_database WHERE datname = '$2' AND oid = $candidate_oid)
    THEN RAISE EXCEPTION 'unexpected database identity'; END IF;
  END \$\$;"
}

cleanup_candidate() {
  local status=$? discard="dadeul_discard_$nonce"
  # DROP cannot run in a transaction. Only drop the private name claimed
  # in the verified transaction, never the reusable process-id name.
  if ! sql -d postgres -c "BEGIN; ALTER DATABASE $candidate RENAME TO $discard;
    $(verify_pair dadeul "$discard") COMMIT;" -c "DROP DATABASE $discard" \
    > /dev/null 2> "$work/cleanup.err"; then
    echo "restore: could not clean up restore database; inspect residual databases" >&2
  fi
  rm -rf "$work" || :
  exit "$status"
}

if ! sql -d postgres -c "CREATE DATABASE $candidate OID $candidate_oid" > /dev/null 2> "$work/psql.err"; then
  fail "could not create restore database; inspect residual databases"
fi
trap cleanup_candidate EXIT
if ! gzip -dc -- "$snapshot" 2> "$work/gzip.err" | sql -d "$candidate" > /dev/null 2> "$work/psql.err"; then
  fail "could not load backup"
fi
if ! docker compose run --rm --no-deps -e RESTORE_DB="$candidate" server sh -ec '
  export DATABASE_URL="${DATABASE_URL%/*}/$RESTORE_DB"
  ./node_modules/.bin/prisma migrate deploy' > /dev/null 2> "$work/migrate.err"; then
  fail "could not migrate restore database"
fi
if ! sql -d "$candidate" -f - < "$reconcile" > /dev/null 2> "$work/psql.err"; then
  fail "could not reconcile the deletion ledger"
fi
# Once the swap is sent, a lost response cannot tell us whether it committed.
trap 'rm -rf "$work"' EXIT
if ! sql -d postgres -c "BEGIN; ALTER DATABASE dadeul RENAME TO $previous; ALTER DATABASE $candidate RENAME TO dadeul; $(verify_pair "$previous" dadeul) COMMIT;" > /dev/null 2> "$work/psql.err"; then
  fail "could not swap restore database; inspect residual databases"
fi
if ! sql -d postgres -c "DROP DATABASE $previous" > /dev/null 2> "$work/psql.err"; then
  fail "could not drop previous database"
fi
if ! docker compose up -d server web > /dev/null 2> "$work/docker.err"; then
  fail "could not start services"
fi
