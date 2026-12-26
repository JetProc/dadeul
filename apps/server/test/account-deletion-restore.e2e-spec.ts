import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { hasDatabase } from './helpers.js';

const ROOT = join(import.meta.dirname, '../../..');
const RESTORE = join(ROOT, 'deploy/restore.sh');
const BACKUPS = join(ROOT, 'deploy/backups');
const DAY_MS = 24 * 60 * 60 * 1000;

const psqlAvailable = spawnSync('psql', ['--version']).status === 0;

class RestoreFixture {
  readonly primary = `dadeul_test_${randomBytes(6).toString('hex')}`;
  readonly candidate = `${this.primary}_restore`;
  private readonly owned = new Map<string, string>();
  readonly work: string;
  readonly bin: string;
  readonly dockerLog: string;
  readonly pgEnv: NodeJS.ProcessEnv;

  constructor(work: string) {
    this.work = work;
    this.bin = join(work, 'bin');
    this.dockerLog = join(work, 'docker.log');
    mkdirSync(this.bin);
    const url = new URL(process.env.DATABASE_URL ?? '');
    this.pgEnv = {
      ...process.env,
      PGHOST: url.hostname,
      PGPORT: url.port || '5432',
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
    };
    writeFileSync(
      join(this.bin, 'docker'),
      `#!/usr/bin/env bash\nexec node "${join(this.bin, 'fake-docker.cjs')}" "$@"\n`,
    );
    writeFileSync(join(this.bin, 'flock'), '#!/usr/bin/env bash\nexit 0\n');
    writeFileSync(join(this.bin, 'fake-docker.cjs'), FAKE_DOCKER);
    for (const file of ['docker', 'flock']) chmodSync(join(this.bin, file), 0o755);
  }

  psql(db: string, sql: string): string {
    return execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', db], {
      env: this.pgEnv,
      input: sql,
      encoding: 'utf8',
    });
  }

  query(db: string, sql: string): string {
    return execFileSync('psql', ['-X', '-q', '-At', '-d', db, '-c', sql], {
      env: this.pgEnv,
      encoding: 'utf8',
    }).trim();
  }

  restore(backup: string, extraEnv: Record<string, string> = {}) {
    const log = extraEnv.FAKE_DOCKER_LOG ?? this.dockerLog;
    const offset = existsSync(log) ? readFileSync(log, 'utf8').length : 0;
    const result = spawnSync('bash', [RESTORE, backup], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...this.pgEnv,
        PATH: `${this.bin}:${this.pgEnv.PATH ?? ''}`,
        TMPDIR: this.work,
        TEST_PRIMARY_DB: this.primary,
        FAKE_DOCKER_LOG: this.dockerLog,
        TEST_PENDING_MIGRATIONS: FROM_PHOTO_LEDGER,
        ...extraEnv,
      },
    });
    const events = existsSync(log) ? readFileSync(log, 'utf8').slice(offset) : '';
    const oid = /^created (\d+)$/m.exec(events)?.[1];
    if (oid) {
      this.owned.set(this.candidate, oid);
      if (events.includes('swapped')) this.owned.set(this.primary, oid);
      if (events.includes('moved')) this.owned.set(`${this.primary}_moved`, oid);
      const discard = /^discard (dadeul_discard_[a-f0-9]{32})$/m.exec(events)?.[1];
      if (discard) this.owned.set(discard, oid);
    }
    return result;
  }

  writeBackup(body: string, ageMs = DAY_MS): string {
    const iso = `${new Date(Date.now() - ageMs).toISOString().slice(0, 19)}Z`;
    const path = join(this.work, `dadeul-${iso.replace(/[-:]/g, '')}.sql.gz`);
    writeFileSync(path, gzipSync(Buffer.from(`-- dadeul-backup-created-at: ${iso}\n${body}`)));
    return path;
  }

  create(name = this.primary, renamedTo?: string): void {
    const oid = String(randomInt(16384, 2 ** 31));
    this.psql('postgres', `CREATE DATABASE ${name} OID ${oid}`);
    this.owned.set(name, oid);
    if (renamedTo) this.owned.set(renamedTo, oid);
  }

  oid(name: string): string {
    return this.query('postgres', `SELECT oid FROM pg_database WHERE datname = '${name}'`);
  }

  drop(): void {
    for (const [name, oid] of this.owned) {
      if (this.oid(name) !== oid) continue;
      // Recheck under the rename lock. A concurrent replacement must roll back.
      const trash = `dadeul_test_drop_${randomBytes(12).toString('hex')}`;
      this.psql(
        'postgres',
        `
        BEGIN;
        ALTER DATABASE ${name} RENAME TO ${trash};
        DO $$ BEGIN
          IF NOT EXISTS (SELECT FROM pg_database WHERE datname = '${trash}' AND oid = ${oid})
          THEN RAISE EXCEPTION 'fixture ownership changed'; END IF;
        END $$;
        COMMIT;
        DROP DATABASE ${trash};`,
      );
    }
    this.owned.clear();
  }
}

const MIGRATIONS = join(ROOT, 'apps/server/prisma/migrations');
const migrations = readdirSync(MIGRATIONS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
const migrationSql = (names: string[]) =>
  names.map((name) => readFileSync(join(MIGRATIONS, name, 'migration.sql'), 'utf8')).join('\n');
const ledgerAt = migrations.indexOf('20261229000000_profile_photo_deletions');
const BEFORE_PHOTO_LEDGER = migrationSql(migrations.slice(0, ledgerAt));
const FROM_PHOTO_LEDGER = migrationSql(migrations.slice(ledgerAt));

const FULL_SCHEMA = `${BEFORE_PHOTO_LEDGER}\n${FROM_PHOTO_LEDGER}\n`;

const FAKE_DOCKER = String.raw`
const { appendFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const primary = process.env.TEST_PRIMARY_DB;
const log = process.env.FAKE_DOCKER_LOG;
const candidate = primary + '_restore';
const scoped = (arg) => arg.replace(/\bdadeul_restore_\d+\b/g, candidate).replace(/\bdadeul\b/g, primary);
const record = (line) => appendFileSync(log, line + '\n');
const psqlQuery = (db, sql) =>
  spawnSync('psql', ['-X', '-q', '-At', '-d', db, '-c', sql], {
    env: process.env,
    encoding: 'utf8',
  });
const findLedger = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findLedger(path);
      if (found) return found;
    } else if (entry.name === 'ledger') {
      return path;
    }
  }
  return null;
};
if (args[0] !== 'compose') process.exit(2);
const command = args[1];
if (command === 'stop') {
  record('stop');
  process.exit(0);
}
if (command === 'run') {
  record('migrate');
  const setting = args.find((arg) => arg.startsWith('RESTORE_DB='));
  if (scoped(setting.slice('RESTORE_DB='.length)) !== candidate) process.exit(2);
  if (process.env.TEST_FAULT === 'reuse') {
    if (psqlQuery('postgres', 'ALTER DATABASE ' + candidate + ' RENAME TO ' + primary + '_moved').status !== 0) process.exit(2);
    record('moved');
    if (psqlQuery('postgres', 'ALTER DATABASE ' + process.env.TEST_OTHER + ' RENAME TO ' + candidate).status !== 0) process.exit(2);
    record('replacement');
    process.exit(1);
  }
  if (process.env.TEST_FAULT === 'drop') process.exit(1);
  const ledger = psqlQuery(candidate, "SELECT to_regclass('profile_photo_deletions')");
  if (ledger.status !== 0) process.exit(ledger.status ?? 1);
  if (ledger.stdout.trim()) process.exit(0);
  const migrated = spawnSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', candidate], {
    env: process.env,
    input: process.env.TEST_PENDING_MIGRATIONS,
  });
  process.exit(migrated.status ?? 1);
}
if (command === 'up') {
  const ledger = psqlQuery(
    primary,
    "SELECT account_hash || '|' || to_char(deleted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') FROM account_deletions ORDER BY account_hash",
  );
  if (ledger.status !== 0) process.exit(ledger.status ?? 1);
  record('up-ledger ' + ledger.stdout.trim().replace(/\n/g, ','));
  const users = psqlQuery(primary, 'SELECT id FROM users ORDER BY id');
  if (users.status !== 0) process.exit(users.status ?? 1);
  record('up-users ' + users.stdout.trim().replace(/\n/g, ','));
  const photos = psqlQuery(primary, 'SELECT id FROM profile_photos ORDER BY id');
  if (photos.status !== 0) process.exit(photos.status ?? 1);
  record('up-photos ' + photos.stdout.trim().replace(/\n/g, ','));
  if (process.env.TEST_UP_SQL) {
    const checked = psqlQuery(primary, process.env.TEST_UP_SQL);
    if (checked.status !== 0) process.exit(checked.status ?? 1);
    record('up-check ' + checked.stdout.trim().replace(/\n/g, ','));
  }
  process.exit(0);
}
if (command === 'exec') {
  const at = args.indexOf('psql');
  if (at === -1) process.exit(2);
  const input = args.slice(at + 1);
  const out = [];
  const commands = [];
  for (let i = 0; i < input.length; i += 1) {
    const arg = input[i];
    if (arg === '-U') {
      i += 1;
    } else if (arg === '-d') {
      const db = input[i + 1];
      out.push('-d', scoped(db));
      i += 1;
    } else if (arg === '-c') {
      const sql = input[i + 1];
      commands.push(sql);
      out.push('-c', scoped(sql));
      i += 1;
    } else {
      out.push(arg);
    }
  }
  const sqlText = commands.join(' ');
  if (sqlText.includes('COPY account_deletions TO STDOUT')) {
    record('sql-ledger');
    if (process.env.FAKE_DOCKER_BREAK_LEDGER === '1' && process.env.TMPDIR) {
      const ledger = findLedger(process.env.TMPDIR);
      if (ledger && existsSync(ledger)) {
        unlinkSync(ledger);
        mkdirSync(ledger);
      }
    }
  } else if (sqlText.includes('DROP DATABASE dadeul_discard_')) {
    record('sql-cleanup');
    record('discard ' + sqlText.match(/DROP DATABASE (dadeul_discard_[a-f0-9]+)/)[1]);
    // PostgreSQL rejects DROP DATABASE inside a transaction, after the rename committed.
    if (process.env.TEST_FAULT === 'drop') out.splice(-2, 0, '-c', 'BEGIN');
  } else if (sqlText.includes('ALTER DATABASE')) {
    record('sql-rename');
    if (process.env.TEST_FAULT === 'swap') process.exit(1);
  } else if (sqlText.includes('CREATE DATABASE')) {
    record('sql-create');
  } else if (sqlText.includes('DROP DATABASE')) {
    record('sql-drop');
  } else {
    record('sql');
  }
  const result = spawnSync('psql', out, { env: process.env, stdio: 'inherit' });
  if (result.status === 0 && sqlText.includes('ALTER DATABASE dadeul RENAME')) record('swapped');
  const created = /^CREATE DATABASE (\w+) OID (\d+)$/.exec(sqlText);
  if (created && result.status === 0) record('created ' + created[2]);
  process.exit(result.status ?? 1);
}
process.exit(2);
`;

const hashOf = (id: string) => createHash('sha256').update(id, 'utf8').digest('hex');

describe.skipIf(!hasDatabase || !psqlAvailable)(
  'profile photo deletion restore (e2e, database, fake docker)',
  () => {
    let fixture: RestoreFixture;
    let work: string;

    const PEOPLE = ['keep', 'removed', 'replaced', 'withdrawn'];
    const DATA = PEOPLE.map(
      (name) => `INSERT INTO users (id) VALUES ('user-${name}');
INSERT INTO profile_photos (user_id, id, image, thumbnail)
  VALUES ('user-${name}', 'photo-${name}', 'image-${name}', 'thumb-${name}');`,
    ).join('\n');
    const photosSql = 'SELECT id FROM profile_photos ORDER BY id';
    const ledgerSql = 'SELECT photo_hash FROM profile_photo_deletions ORDER BY photo_hash';
    const rows = (sql: string) => fixture.query(fixture.primary, sql).split('\n').filter(Boolean);

    beforeEach(() => {
      mkdirSync(BACKUPS, { recursive: true });
      work = mkdtempSync(join(BACKUPS, '.restore-photo-e2e-'));
      fixture = new RestoreFixture(work);
      fixture.create();
      fixture.psql(fixture.primary, `${FULL_SCHEMA}${DATA}`);
    });

    afterEach(() => {
      fixture?.drop();
      if (work) rmSync(work, { recursive: true, force: true });
    });

    function changePhotosAfterBackup(): void {
      fixture.psql(
        fixture.primary,
        `DELETE FROM profile_photos WHERE id = 'photo-removed';
UPDATE profile_photos SET id = 'photo-new', image = 'image-new', thumbnail = 'thumb-new'
  WHERE id = 'photo-replaced';
DELETE FROM users WHERE id = 'user-withdrawn';`,
      );
    }

    it('keeps removed, replaced and withdrawn photos deleted, also when restoring again', () => {
      const backup = fixture.writeBackup(`${FULL_SCHEMA}${DATA}`);
      const beforeLedger = fixture.writeBackup(`${BEFORE_PHOTO_LEDGER}\n${DATA}`, 2 * DAY_MS);
      changePhotosAfterBackup();
      const gone = ['photo-removed', 'photo-replaced', 'photo-withdrawn'].map(hashOf).sort();
      const timesSql = `SELECT photo_hash || deleted_at::text FROM profile_photo_deletions
        ORDER BY photo_hash`;
      const recorded = rows(timesSql);

      // The same backup twice, then one taken before the ledger table existed.
      for (const path of [backup, backup, beforeLedger]) {
        const result = fixture.restore(path);
        expect(result.status, result.stderr).toBe(0);
        expect(rows(photosSql)).toEqual(['photo-keep']);
        expect(rows('SELECT id FROM users ORDER BY id')).toEqual([
          'user-keep',
          'user-removed',
          'user-replaced',
        ]);
        expect(rows(ledgerSql)).toEqual(gone);
        expect(rows(timesSql)).toEqual(recorded);
        for (const secret of [...gone, 'photo-', 'user-'])
          expect(`${result.stdout}${result.stderr}`).not.toContain(secret);
      }
      const opened = readFileSync(fixture.dockerLog, 'utf8')
        .split('\n')
        .filter((line) => line.startsWith('up-photos '));
      expect(opened).toEqual(Array(3).fill('up-photos photo-keep'));
    });

    it('merges both ledgers and drops entries 8 days old before opening', () => {
      const entry = (id: string, age: string) =>
        `INSERT INTO profile_photo_deletions VALUES ('${hashOf(id)}', now() - interval '${age}');\n`;
      const backup = fixture.writeBackup(
        `${FULL_SCHEMA}${DATA}${entry('dump-valid', '6 days')}${entry('dump-expired', '8 days')}`,
      );
      fixture.psql(
        fixture.primary,
        entry('photo-removed', '7 days 23 hours') + entry('photo-keep', '8 days'),
      );
      const result = fixture.restore(backup);
      expect(result.status, result.stderr).toBe(0);
      expect(rows(ledgerSql)).toEqual(['photo-removed', 'dump-valid'].map(hashOf).sort());
      expect(rows(photosSql)).toEqual(['photo-keep', 'photo-replaced', 'photo-withdrawn']);
    });

    it('stops before creating or swapping databases when the photo ledger is missing', () => {
      const backup = fixture.writeBackup(`${FULL_SCHEMA}${DATA}`);
      fixture.psql(fixture.primary, 'DROP TABLE profile_photo_deletions');
      const result = fixture.restore(backup);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('could not preserve the photo deletion ledger');
      const lines = readFileSync(fixture.dockerLog, 'utf8').split('\n');
      expect(lines).toContain('stop');
      expect(lines.some((line) => /^(sql-create|sql-rename|sql-drop|up-)/.test(line))).toBe(false);
      expect(rows(photosSql)).toHaveLength(4);
    });
  },
);

/** Spec 057: what must be empty when the service opens, with the tables a grant cascades to. */
const ACCESS_TABLES = [
  'sessions',
  'agent_grants',
  'oauth_tokens',
  'oauth_codes',
  'agent_room_bindings',
  'pairing_codes',
  'connection_links',
  'reply_prepares',
  'pending_oauth_codes',
  'social_auth_flows',
  'email_challenges',
  'account_migration_proofs',
  'native_handoffs',
];
const KEPT_TABLES = [
  'users',
  'auth_identities',
  'rooms',
  'room_members',
  'messages',
  'delegation_cards',
  'memory_items',
  'oauth_clients',
];
const SECRET = 'synthetic-secret';
const LATER = "now() + interval '30 days'";
const ACCESS = `
INSERT INTO sessions (id, user_id, token_hash, expires_at)
  VALUES ('s-1', 'user-a', '${SECRET}-session', ${LATER});
INSERT INTO agent_grants (id, user_id, client_id, provider, transport, scopes)
  VALUES ('grant-a', 'user-a', 'client-1', 'claude', 'mcp_oauth', '{}'),
    ('grant-b', 'user-b', NULL, 'chatgpt', 'pairing_code', '{}'),
    ('grant-c', 'user-c', NULL, 'claude', 'connection_link', '{}');
INSERT INTO oauth_tokens (id, token_hash, grant_id, kind, family_id, resource, expires_at)
  SELECT 't-' || id, '${SECRET}-' || id, id, 'refresh', 'family', 'mcp', ${LATER} FROM agent_grants;
INSERT INTO oauth_codes
  (id, code_hash, grant_id, code_challenge, redirect_uri, resource, expires_at)
  VALUES ('c-1', '${SECRET}-code', 'grant-a', 'x', 'x', 'mcp', ${LATER});
INSERT INTO agent_room_bindings (id, grant_id, user_id, room_id)
  VALUES ('b-1', 'grant-a', 'user-a', 'room-1');
INSERT INTO pairing_codes (id, user_id, provider, code_hash, expires_at)
  VALUES ('p-1', 'user-a', 'claude', '${SECRET}-pairing', ${LATER});
INSERT INTO connection_links (id, user_id, room_id, secret_hash, expires_at, status)
  VALUES ('l-1', 'user-a', 'room-1', '${SECRET}-link', ${LATER}, 'issued'),
    ('l-2', 'user-b', 'room-1', '${SECRET}-read', ${LATER}, 'read_only_approved');
INSERT INTO reply_prepares (id, link_id, reply_ref_hash, session_id, owner_id, room_id,
  approval_version, display_hash, nonce_hash, expires_at)
  VALUES ('r-1', 'l-2', 'x', 's-1', 'user-b', 'room-1', 1, 'x', '${SECRET}-nonce', ${LATER});
INSERT INTO pending_oauth_codes (code_hash, user_id, client_id, provider, scopes, strict_scope,
  poppy_required, resources, code_challenge, redirect_uri, expires_at)
  VALUES ('${SECRET}-pending', 'user-a', 'client-1', 'poppy', '{}', true, true, '{}', 'x', 'x',
    ${LATER});
INSERT INTO social_auth_flows
  (state_hash, browser_hash, provider, purpose, origin, next_path, expires_at)
  VALUES ('${SECRET}-state', 'x', 'google', 'login', 'x', '/', ${LATER});
INSERT INTO email_challenges (id, email, code_hash, expires_at)
  VALUES ('e-1', 'synthetic@example.test', '${SECRET}-email', ${LATER});
INSERT INTO account_migration_proofs (proof_hash, user_id, expires_at)
  VALUES ('${SECRET}-proof', 'user-a', ${LATER});
INSERT INTO native_handoffs (id, user_id, code_hash, code_challenge, expires_at)
  VALUES ('n-1', 'user-a', '${SECRET}-handoff', 'x', ${LATER});
`;
const CONTENT = `
INSERT INTO users (id) VALUES ('user-a'), ('user-b'), ('user-c');
INSERT INTO auth_identities (id, user_id, provider, subject)
  VALUES ('i-1', 'user-a', 'google', 'synthetic-subject');
INSERT INTO rooms (id, name, invite_code) VALUES ('room-1', 'room', 'synthetic-invite');
INSERT INTO room_members (room_id, user_id) VALUES ('room-1', 'user-a'), ('room-1', 'user-b');
INSERT INTO messages (id, room_id, user_id, author_kind, text)
  VALUES ('m-1', 'room-1', 'user-a', 'human', 'hello');
INSERT INTO delegation_cards (room_id, user_id, public_part, private_part, updated_at)
  VALUES ('room-1', 'user-a', '{}', '{}', now());
INSERT INTO memory_items
  (id, owner_id, category, public_field, field_level, content, source, updated_at)
  VALUES ('memory-1', 'user-a', 'food', 'food', 'none', 'noodles', 'owner', now());
INSERT INTO oauth_clients (id, kind, client_id, name, redirect_uris)
  VALUES ('client-1', 'dcr', 'synthetic-client', 'app', '{}');
INSERT INTO approvals (id, owner_id, room_id, kind, summary, status, expires_at)
  SELECT status, 'user-a', 'room-1', 'payment', status, status::"ApprovalStatus", ${LATER}
  FROM unnest(ARRAY['pending', 'approved', 'rejected', 'consumed', 'expired']) AS status;
`;
const countSql = (tables: string[]) =>
  tables.map((table) => `SELECT '${table}=' || count(*) FROM ${table}`).join(' UNION ALL ');

describe.skipIf(!hasDatabase || !psqlAvailable)(
  'restore signs everyone out (spec 057, e2e, database, fake docker)',
  () => {
    let fixture: RestoreFixture;
    let work: string;
    const rows = (sql: string) => fixture.query(fixture.primary, sql).split('\n').filter(Boolean);
    const none = ACCESS_TABLES.map((table) => `${table}=0`);

    beforeEach(() => {
      mkdirSync(BACKUPS, { recursive: true });
      work = mkdtempSync(join(BACKUPS, '.restore-access-e2e-'));
      fixture = new RestoreFixture(work);
      fixture.create();
      fixture.psql(fixture.primary, FULL_SCHEMA + CONTENT);
    });

    afterEach(() => {
      fixture?.drop();
      if (work) rmSync(work, { recursive: true, force: true });
    });

    it('US1.1-US1.4, US1.6, US1.8: drops all access before opening, keeps the rest, and repeats safely', () => {
      const backup = fixture.writeBackup(FULL_SCHEMA + CONTENT + ACCESS);
      const kept = rows(countSql(KEPT_TABLES));
      expect(kept.filter((row) => row.endsWith('=0'))).toEqual([]);

      for (let run = 0; run < 2; run += 1) {
        // The second run starts from people who signed in and connected again after the first.
        fixture.psql(fixture.primary, ACCESS);
        expect(rows(countSql(ACCESS_TABLES)).filter((row) => row.endsWith('=0'))).toEqual([]);

        const result = fixture.restore(backup, { TEST_UP_SQL: countSql(ACCESS_TABLES) });
        expect(result.status, result.stderr).toBe(0);
        expect(`${result.stdout}${result.stderr}`).not.toContain(SECRET);
        expect(rows(countSql(ACCESS_TABLES))).toEqual(none);
        expect(rows(countSql(KEPT_TABLES))).toEqual(kept);
        expect(rows("SELECT id || '=' || status FROM approvals ORDER BY id")).toEqual([
          'approved=expired',
          'consumed=consumed',
          'expired=expired',
          'pending=expired',
          'rejected=rejected',
        ]);
      }
      const opened = readFileSync(fixture.dockerLog, 'utf8')
        .split('\n')
        .filter((line) => line.startsWith('up-check '));
      expect(opened).toEqual(Array(2).fill(`up-check ${none.join(',')}`));
    });

    it.each(['create', 'reuse', 'swap', 'drop'])(
      'US1.5: never drops an unproven database (%s)',
      (fault) => {
        const other = new RestoreFixture(mkdtempSync(join(work, 'other-')));
        if (fault === 'create') other.create(fixture.candidate);
        if (fault === 'reuse') other.create(other.primary, fixture.candidate);
        const before = fixture.oid(fault === 'reuse' ? other.primary : fixture.candidate);
        const result = fixture.restore(fixture.writeBackup(FULL_SCHEMA + CONTENT), {
          TEST_FAULT: fault,
          TEST_OTHER: other.primary,
        });
        const lines = readFileSync(fixture.dockerLog, 'utf8').split('\n');
        const candidateOid = lines.find((line) => line.startsWith('created '))?.split(' ')[1];
        try {
          expect(result.status).toBe(1);
          expect(result.stderr).toContain('inspect residual databases');
          expect(lines.some((line) => /^(sql-drop|up-)/.test(line))).toBe(false);
          expect(lines.includes('sql-cleanup')).toBe(fault === 'reuse' || fault === 'drop');
          if (fault === 'create') {
            expect(candidateOid).toBeUndefined();
            expect(before).toMatch(/^\d+$/);
            fixture.drop();
            expect(other.oid(fixture.candidate)).toBe(before);
          } else if (fault === 'swap') {
            expect(lines).toContain('sql-rename');
            expect(fixture.oid(fixture.candidate)).toBe(candidateOid);
          } else {
            expect(result.stderr.trim().split('\n')).toEqual([
              'restore: could not migrate restore database',
              'restore: could not clean up restore database; inspect residual databases',
            ]);
            if (fault === 'reuse') {
              expect(lines).toContain('replacement');
              expect(before).toMatch(/^\d+$/);
              expect(before).not.toBe(candidateOid);
              fixture.drop();
              expect(other.oid(fixture.candidate)).toBe(before);
            } else {
              expect(candidateOid).toMatch(/^\d+$/);
              const remaining = fixture.query(
                'postgres',
                `SELECT datname FROM pg_database WHERE oid = ${candidateOid}`,
              );
              expect(remaining).toMatch(/^dadeul_discard_/);
              fixture.drop();
              expect(fixture.oid(remaining)).toBe('');
            }
          }
        } finally {
          other.drop();
        }
      },
    );

    it('does not clean up an existing database after a failed CREATE', () => {
      const other = new RestoreFixture(mkdtempSync(join(work, 'collision-')));
      fixture.create(other.primary);
      const oid = fixture.oid(other.primary);
      expect(() => other.create()).toThrow();
      other.drop();
      expect(fixture.oid(other.primary)).toBe(oid);
    });

    it('US1.5: keeps the current database and stays closed when dropping access fails', () => {
      const backup = fixture.writeBackup(
        `${FULL_SCHEMA}${CONTENT}${ACCESS}
CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '%', OLD.code_hash;
END;
$$;
CREATE TRIGGER refuse BEFORE DELETE ON native_handoffs FOR EACH ROW EXECUTE FUNCTION refuse();`,
      );
      fixture.psql(fixture.primary, `${ACCESS}INSERT INTO users (id) VALUES ('user-current');`);
      const result = fixture.restore(backup);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('could not reconcile the deletion ledger');
      expect(`${result.stdout}${result.stderr}`).not.toContain(SECRET);
      expect(rows("SELECT id FROM users WHERE id = 'user-current'")).toEqual(['user-current']);
      expect(rows('SELECT id FROM sessions')).toEqual(['s-1']);
      expect(
        fixture.query(
          'postgres',
          `SELECT count(*) FROM pg_database WHERE datname = '${fixture.candidate}'`,
        ),
      ).toBe('0');
      const lines = readFileSync(fixture.dockerLog, 'utf8').split('\n');
      expect(lines).toContain('stop');
      const oid = lines.find((line) => line.startsWith('created '))?.split(' ')[1];
      expect(oid).toMatch(/^\d+$/);
      expect(fixture.query('postgres', `SELECT count(*) FROM pg_database WHERE oid = ${oid}`)).toBe(
        '0',
      );
      expect(lines).toContain('sql-cleanup');
      expect(lines.some((line) => /^(sql-rename|up-)/.test(line))).toBe(false);
    });
  },
);

describe.skipIf(!hasDatabase || !psqlAvailable)(
  'account deletion ledger restore (e2e, database, fake docker)',
  () => {
    let fixture: RestoreFixture;
    let work: string;

    beforeAll(() => {
      mkdirSync(BACKUPS, { recursive: true });
      work = mkdtempSync(join(BACKUPS, '.restore-e2e-'));
      fixture = new RestoreFixture(work);
      fixture.create();
      fixture.psql(fixture.primary, FULL_SCHEMA);
    });

    afterAll(() => {
      fixture?.drop();
      if (work) rmSync(work, { recursive: true, force: true });
    });

    it('reconciles both ledgers, preserves valid timestamps, removes expired rows before opening, and is idempotent', () => {
      const base = Date.now();
      const stamp = (ms: number) =>
        new Date(ms)
          .toISOString()
          .replace(/[-:]/g, '')
          .replace(/\.\d{3}Z$/, 'Z');
      const createdAt = (compact: string) =>
        `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}T${compact.slice(9, 11)}:${compact.slice(11, 13)}:${compact.slice(13, 15)}Z`;
      const backupStamp = stamp(base - DAY_MS);
      const liveValidTime = new Date(base - 5 * DAY_MS);
      const liveUnderTime = new Date(base - (30 * DAY_MS - 60_000));
      const liveExpiredTime = new Date(base - (30 * DAY_MS + 60_000));
      const dumpValidTime = new Date(base - 10 * DAY_MS);
      const dumpExpiredTime = new Date(base - (30 * DAY_MS + 60_000));
      const dumpExpiredOldTime = new Date(base - 31 * DAY_MS);

      const liveValid = hashOf('live-valid-user');
      const liveUnder = hashOf('live-under-user');
      const liveExpired = hashOf('live-expired-user');
      const dumpValid = hashOf('dump-valid-user');
      const dumpExpired = hashOf('dump-expired-user');
      const dumpExpiredOld = hashOf('dump-expired-old-user');

      fixture.psql(
        fixture.primary,
        `INSERT INTO account_deletions (account_hash, deleted_at) VALUES
          ('${liveValid}', '${liveValidTime.toISOString()}'),
          ('${liveUnder}', '${liveUnderTime.toISOString()}'),
          ('${liveExpired}', '${liveExpiredTime.toISOString()}');`,
      );

      const dumpSql = `-- dadeul-backup-created-at: ${createdAt(backupStamp)}
${FULL_SCHEMA}
INSERT INTO users (id) VALUES
  ('dump-active-user'),
  ('dump-valid-user'),
  ('dump-expired-user'),
  ('dump-expired-old-user'),
  ('live-valid-user'),
  ('live-under-user'),
  ('live-expired-user');
INSERT INTO account_deletions (account_hash, deleted_at) VALUES
  ('${dumpValid}', '${dumpValidTime.toISOString()}'),
  ('${dumpExpired}', '${dumpExpiredTime.toISOString()}'),
  ('${dumpExpiredOld}', '${dumpExpiredOldTime.toISOString()}');
`;
      const backup = join(work, `dadeul-${backupStamp}.sql.gz`);
      writeFileSync(backup, gzipSync(Buffer.from(dumpSql)));

      const expectedLedger = [
        `${dumpValid}|${dumpValidTime.toISOString()}`,
        `${liveValid}|${liveValidTime.toISOString()}`,
        `${liveUnder}|${liveUnderTime.toISOString()}`,
      ].sort();
      const expectedUsers = [
        'dump-active-user',
        'dump-expired-old-user',
        'dump-expired-user',
        'live-expired-user',
      ].sort();

      const first = fixture.restore(backup);
      expect(first.status, first.stderr).toBe(0);
      for (const secret of [
        liveValid,
        liveUnder,
        liveExpired,
        dumpValid,
        dumpExpired,
        dumpExpiredOld,
      ]) {
        expect(`${first.stdout}${first.stderr}`).not.toContain(secret);
      }

      const ledgerSql =
        "SELECT account_hash || '|' || to_char(deleted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') FROM account_deletions ORDER BY account_hash";
      const usersSql = 'SELECT id FROM users ORDER BY id';
      expect(fixture.query(fixture.primary, ledgerSql).split('\n').filter(Boolean)).toEqual(
        expectedLedger,
      );
      expect(fixture.query(fixture.primary, usersSql).split('\n').filter(Boolean)).toEqual(
        expectedUsers,
      );

      const firstLog = readFileSync(fixture.dockerLog, 'utf8').trim().split('\n');
      const firstSnapshots = firstLog.filter((line) => line.startsWith('up-ledger '));
      expect(firstSnapshots).toEqual([`up-ledger ${expectedLedger.join(',')}`]);
      expect(firstLog).toContain(`up-users ${expectedUsers.join(',')}`);
      expect(firstLog.indexOf('stop')).toBeLessThan(
        firstLog.findIndex((line) => line.startsWith('up-ledger ')),
      );

      const second = fixture.restore(backup);
      expect(second.status, second.stderr).toBe(0);
      expect(fixture.query(fixture.primary, ledgerSql).split('\n').filter(Boolean)).toEqual(
        expectedLedger,
      );
      expect(fixture.query(fixture.primary, usersSql).split('\n').filter(Boolean)).toEqual(
        expectedUsers,
      );
      const allSnapshots = readFileSync(fixture.dockerLog, 'utf8')
        .trim()
        .split('\n')
        .filter((line) => line.startsWith('up-ledger '));
      expect(allSnapshots).toEqual([
        `up-ledger ${expectedLedger.join(',')}`,
        `up-ledger ${expectedLedger.join(',')}`,
      ]);
      for (const secret of [liveValid, liveUnder, dumpValid]) {
        expect(`${second.stdout}${second.stderr}`).not.toContain(secret);
      }
      expect(existsSync(backup)).toBe(true);
    });

    it('aborts before database swap or opening services when the ledger cannot be read', () => {
      const base = Date.now();
      const compact = new Date(base - DAY_MS)
        .toISOString()
        .replace(/[-:]/g, '')
        .replace(/\.\d{3}Z$/, 'Z');
      const createdAt = `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}T${compact.slice(9, 11)}:${compact.slice(11, 13)}:${compact.slice(13, 15)}Z`;
      const failDir = join(work, 'ledger-failure');
      mkdirSync(failDir);
      const backup = join(failDir, `dadeul-${compact}.sql.gz`);
      writeFileSync(
        backup,
        gzipSync(Buffer.from(`-- dadeul-backup-created-at: ${createdAt}\nSELECT 1;\n`)),
      );
      const failLog = join(work, 'docker-failure.log');

      const result = fixture.restore(backup, {
        FAKE_DOCKER_LOG: failLog,
        FAKE_DOCKER_BREAK_LEDGER: '1',
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('could not read preserved deletion ledger');
      const lines = readFileSync(failLog, 'utf8').trim().split('\n');
      expect(lines).toContain('stop');
      expect(lines).toContain('sql-ledger');
      expect(lines.some((line) => line.startsWith('sql-create'))).toBe(false);
      expect(lines.some((line) => line.startsWith('sql-rename'))).toBe(false);
      expect(lines.some((line) => line.startsWith('sql-drop'))).toBe(false);
      expect(lines.some((line) => line.startsWith('up-'))).toBe(false);
    });
  },
);
