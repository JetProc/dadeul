import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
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
    return spawnSync('bash', [RESTORE, backup], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...this.pgEnv,
        PATH: `${this.bin}:${this.pgEnv.PATH ?? ''}`,
        TMPDIR: this.work,
        TEST_PRIMARY_DB: this.primary,
        FAKE_DOCKER_LOG: this.dockerLog,
        TEST_PHOTO_LEDGER_MIGRATION: PHOTO_LEDGER_MIGRATION,
        ...extraEnv,
      },
    });
  }

  drop(): void {
    execFileSync(
      'psql',
      [
        '-X',
        '-q',
        '-v',
        'ON_ERROR_STOP=1',
        '-d',
        'postgres',
        '-c',
        `DROP DATABASE IF EXISTS ${this.primary} WITH (FORCE)`,
      ],
      { env: this.pgEnv, stdio: 'pipe' },
    );
  }
}

const SCHEMA = `
CREATE TABLE users (id TEXT PRIMARY KEY);
CREATE TABLE account_deletions (
  account_hash TEXT PRIMARY KEY,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE FUNCTION record_account_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO account_deletions(account_hash)
    VALUES (encode(sha256(convert_to(OLD.id, 'UTF8')), 'hex'))
    ON CONFLICT DO NOTHING;
  RETURN OLD;
END;
$$;
CREATE TRIGGER account_deletion BEFORE DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION record_account_deletion();
`;

const migration = (name: string) =>
  readFileSync(join(ROOT, 'apps/server/prisma/migrations', name, 'migration.sql'), 'utf8');
const PHOTO_SCHEMA = migration('20261227000000_profile_photos');
const PHOTO_LEDGER_MIGRATION = migration('20261229000000_profile_photo_deletions');

const FULL_SCHEMA = `${SCHEMA}${PHOTO_SCHEMA}${PHOTO_LEDGER_MIGRATION}`;

const FAKE_DOCKER = String.raw`
const { appendFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const primary = process.env.TEST_PRIMARY_DB;
const log = process.env.FAKE_DOCKER_LOG;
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
  const candidate = setting.slice('RESTORE_DB='.length);
  const ledger = psqlQuery(candidate, "SELECT to_regclass('profile_photo_deletions')");
  if (ledger.status !== 0) process.exit(ledger.status ?? 1);
  if (ledger.stdout.trim()) process.exit(0);
  const migrated = spawnSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', candidate], {
    env: process.env,
    input: process.env.TEST_PHOTO_LEDGER_MIGRATION,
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
      out.push('-d', db === 'dadeul' ? primary : db);
      i += 1;
    } else if (arg === '-c') {
      const sql = input[i + 1];
      commands.push(sql);
      out.push('-c', sql.replace(/\bdadeul\b/g, primary));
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
  } else if (sqlText.includes('ALTER DATABASE')) {
    record('sql-rename');
  } else if (sqlText.includes('CREATE DATABASE')) {
    record('sql-create');
  } else if (sqlText.includes('DROP DATABASE')) {
    record('sql-drop');
  } else {
    record('sql');
  }
  const result = spawnSync('psql', out, { env: process.env, stdio: 'inherit' });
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

    function writeBackup(body: string, ageMs = DAY_MS): string {
      const iso = `${new Date(Date.now() - ageMs).toISOString().slice(0, 19)}Z`;
      const path = join(work, `dadeul-${iso.replace(/[-:]/g, '')}.sql.gz`);
      writeFileSync(path, gzipSync(Buffer.from(`-- dadeul-backup-created-at: ${iso}\n${body}`)));
      return path;
    }

    beforeEach(() => {
      mkdirSync(BACKUPS, { recursive: true });
      work = mkdtempSync(join(BACKUPS, '.restore-photo-e2e-'));
      fixture = new RestoreFixture(work);
      execFileSync(
        'psql',
        ['-X', '-q', '-d', 'postgres', '-c', `CREATE DATABASE ${fixture.primary}`],
        {
          env: fixture.pgEnv,
          stdio: 'pipe',
        },
      );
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
      const backup = writeBackup(`${FULL_SCHEMA}${DATA}`);
      const beforeLedger = writeBackup(`${SCHEMA}${PHOTO_SCHEMA}${DATA}`, 2 * DAY_MS);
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
      const backup = writeBackup(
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
      const backup = writeBackup(`${FULL_SCHEMA}${DATA}`);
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

describe.skipIf(!hasDatabase || !psqlAvailable)(
  'account deletion ledger restore (e2e, database, fake docker)',
  () => {
    let fixture: RestoreFixture;
    let work: string;

    beforeAll(() => {
      mkdirSync(BACKUPS, { recursive: true });
      work = mkdtempSync(join(BACKUPS, '.restore-e2e-'));
      fixture = new RestoreFixture(work);
      execFileSync(
        'psql',
        [
          '-X',
          '-q',
          '-v',
          'ON_ERROR_STOP=1',
          '-d',
          'postgres',
          '-c',
          `CREATE DATABASE ${fixture.primary}`,
        ],
        { env: fixture.pgEnv, stdio: 'pipe' },
      );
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
