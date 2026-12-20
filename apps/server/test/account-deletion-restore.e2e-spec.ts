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

  restore(backup: string) {
    return spawnSync('bash', [RESTORE, backup], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...this.pgEnv,
        PATH: `${this.bin}:${this.pgEnv.PATH ?? ''}`,
        TMPDIR: this.work,
        TEST_PRIMARY_DB: this.primary,
        FAKE_DOCKER_LOG: this.dockerLog,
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

const FAKE_DOCKER = String.raw`
const { appendFileSync } = require('node:fs');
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
if (args[0] !== 'compose') process.exit(2);
const command = args[1];
if (command === 'stop') {
  record('stop');
  process.exit(0);
}
if (command === 'run') {
  record('migrate');
  process.exit(0);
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
  process.exit(0);
}
if (command === 'exec') {
  const at = args.indexOf('psql');
  if (at === -1) process.exit(2);
  const input = args.slice(at + 1);
  const out = [];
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
      out.push('-c', sql.replace(/\bdadeul\b/g, primary));
      i += 1;
    } else {
      out.push(arg);
    }
  }
  record('sql');
  const result = spawnSync('psql', out, { env: process.env, stdio: 'inherit' });
  process.exit(result.status ?? 1);
}
process.exit(2);
`;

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
      fixture.psql(fixture.primary, SCHEMA);
    });

    afterAll(() => {
      fixture?.drop();
      if (work) rmSync(work, { recursive: true, force: true });
    });

    it('reconciles both ledgers, preserves valid timestamps, removes expired rows before opening, and is idempotent', () => {
      const base = Date.now();
      const hashOf = (id: string) => createHash('sha256').update(id, 'utf8').digest('hex');
      const stamp = (ms: number) =>
        new Date(ms)
          .toISOString()
          .replace(/[-:]/g, '')
          .replace(/\.\d{3}Z$/, 'Z');
      const liveValidTime = new Date(base - 5 * DAY_MS);
      const liveUnderTime = new Date(base - (30 * DAY_MS - 60_000));
      const liveExpiredTime = new Date(base - 30 * DAY_MS);
      const dumpValidTime = new Date(base - 10 * DAY_MS);
      const dumpExpiredExactTime = new Date(base - 30 * DAY_MS);
      const dumpExpiredOldTime = new Date(base - (30 * DAY_MS + 60_000));

      const liveValid = hashOf('live-valid-user');
      const liveUnder = hashOf('live-under-user');
      const liveExpired = hashOf('live-expired-user');
      const dumpValid = hashOf('dump-valid-user');
      const dumpExpiredExact = hashOf('dump-expired-exact-user');
      const dumpExpiredOld = hashOf('dump-expired-old-user');

      fixture.psql(
        fixture.primary,
        `INSERT INTO account_deletions (account_hash, deleted_at) VALUES
          ('${liveValid}', '${liveValidTime.toISOString()}'),
          ('${liveUnder}', '${liveUnderTime.toISOString()}'),
          ('${liveExpired}', '${liveExpiredTime.toISOString()}');`,
      );

      const dumpSql = `
${SCHEMA}
INSERT INTO users (id) VALUES
  ('dump-active-user'),
  ('dump-valid-user'),
  ('dump-expired-exact-user'),
  ('dump-expired-old-user'),
  ('live-valid-user'),
  ('live-under-user'),
  ('live-expired-user');
INSERT INTO account_deletions (account_hash, deleted_at) VALUES
  ('${dumpValid}', '${dumpValidTime.toISOString()}'),
  ('${dumpExpiredExact}', '${dumpExpiredExactTime.toISOString()}'),
  ('${dumpExpiredOld}', '${dumpExpiredOldTime.toISOString()}');
`;
      const backup = join(work, `dadeul-${stamp(base - DAY_MS)}.sql.gz`);
      writeFileSync(backup, gzipSync(Buffer.from(dumpSql)));

      const expectedLedger = [
        `${dumpValid}|${dumpValidTime.toISOString()}`,
        `${liveValid}|${liveValidTime.toISOString()}`,
        `${liveUnder}|${liveUnderTime.toISOString()}`,
      ].sort();
      const expectedUsers = [
        'dump-active-user',
        'dump-expired-exact-user',
        'dump-expired-old-user',
        'live-expired-user',
      ].sort();

      const first = fixture.restore(backup);
      expect(first.status, first.stderr).toBe(0);
      for (const secret of [
        liveValid,
        liveUnder,
        liveExpired,
        dumpValid,
        dumpExpiredExact,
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
  },
);
