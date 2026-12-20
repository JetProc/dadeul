import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

const ROOT = join(import.meta.dirname, '../../../..');
const RESTORE = join(ROOT, 'deploy/restore.sh');
const BACKUP = join(ROOT, 'deploy/backup.sh');
const BACKUPS = join(ROOT, 'deploy/backups');
const DAY_MS = 24 * 60 * 60 * 1000;

function compactStamp(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

function isoFromCompact(stamp: string): string {
  return `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`;
}

function makeBackup(
  dir: string,
  stamp: string,
  options: { headerStamp?: string | null; body?: string } = {},
): string {
  const path = join(dir, `dadeul-${stamp}.sql.gz`);
  const headerStamp = options.headerStamp === undefined ? stamp : options.headerStamp;
  const header =
    headerStamp === null ? '' : `-- dadeul-backup-created-at: ${isoFromCompact(headerStamp)}\n`;
  writeFileSync(path, gzipSync(Buffer.from(`${header}${options.body ?? 'SELECT 1;\n'}`)));
  return path;
}

function executable(path: string, body: string): void {
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

describe('deploy backup and restore validation', () => {
  let work: string;
  let bin: string;
  let dockerLog: string;

  beforeEach(() => {
    mkdirSync(BACKUPS, { recursive: true });
    work = mkdtempSync(join(BACKUPS, '.spec-'));
    bin = join(work, 'bin');
    mkdirSync(bin);
    dockerLog = join(work, 'docker.log');
    executable(join(bin, 'flock'), '#!/usr/bin/env bash\nexit 0\n');
    executable(
      join(bin, 'docker'),
      '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$FAKE_DOCKER_LOG"\nexit 0\n',
    );
  });

  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  function run(backup: string, extraEnv: Record<string, string> = {}) {
    return spawnSync('bash', [RESTORE, backup], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        TMPDIR: work,
        FAKE_DOCKER_LOG: dockerLog,
        ...extraEnv,
      },
    });
  }

  it('has valid shell syntax', () => {
    for (const script of [BACKUP, RESTORE]) {
      const result = spawnSync('bash', ['-n', script], { encoding: 'utf8' });
      expect(result.status, script).toBe(0);
    }
  });

  it('backup.sh writes a matching created-at header at the start of the dump', () => {
    const copyDir = join(work, 'deploy-copy');
    mkdirSync(copyDir);
    copyFileSync(BACKUP, join(copyDir, 'backup.sh'));
    executable(join(bin, 'docker'), '#!/usr/bin/env bash\nprintf "SELECT 1;\\n"\nexit 0\n');
    const result = spawnSync('bash', [join(copyDir, 'backup.sh')], {
      cwd: copyDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        FAKE_DOCKER_LOG: dockerLog,
      },
    });
    expect(result.status, result.stderr).toBe(0);
    const file = result.stdout.trim().replace(/^backup: /, '');
    const match = /^backups\/dadeul-([0-9]{8}T[0-9]{6}Z)\.sql\.gz$/.exec(file);
    expect(match).not.toBeNull();
    const stamp = match?.[1] ?? '';
    const dump = gunzipSync(readFileSync(join(copyDir, file))).toString('utf8');
    expect(dump.split('\n')[0]).toBe(`-- dadeul-backup-created-at: ${isoFromCompact(stamp)}`);
  });

  it('rejects a backup older than seven days without stopping or opening services', () => {
    const backup = makeBackup(work, compactStamp(Date.now() - 8 * DAY_MS));
    const result = run(backup);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('older than 7 days');
    expect(existsSync(dockerLog)).toBe(false);
  });

  it('rejects a future backup timestamp', () => {
    const backup = makeBackup(work, '20990101T000000Z');
    const result = run(backup);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('future');
    expect(existsSync(dockerLog)).toBe(false);
  });

  it('rejects a backup whose creation time cannot be parsed from its name', () => {
    for (const name of ['restore-latest.sql.gz', 'dadeul-20261340T256199Z.sql.gz']) {
      const path = join(work, name);
      writeFileSync(path, gzipSync(Buffer.from('SELECT 1;\n')));
      const result = run(path);
      expect(result.status, name).toBe(1);
      expect(result.stderr, name).toContain('cannot verify backup creation time');
      expect(existsSync(dockerLog), name).toBe(false);
    }
  });

  it('rejects an old created-at header hidden behind a recent file name', () => {
    const backup = makeBackup(work, compactStamp(Date.now() - DAY_MS), {
      headerStamp: compactStamp(Date.now() - 8 * DAY_MS),
    });
    const result = run(backup);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('does not match file name');
    expect(existsSync(dockerLog)).toBe(false);
  });

  it('rejects a dump without a created-at header', () => {
    const backup = makeBackup(work, compactStamp(Date.now() - DAY_MS), { headerStamp: null });
    const result = run(backup);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('cannot verify backup creation time');
    expect(existsSync(dockerLog)).toBe(false);
  });

  it('validates the private snapshot so a dump swapped while waiting for the lock is rejected', () => {
    const backup = makeBackup(work, compactStamp(Date.now() - DAY_MS));
    const oldDump = join(work, 'old-dump.sql.gz');
    const oldHeader = `-- dadeul-backup-created-at: ${isoFromCompact(
      compactStamp(Date.now() - 40 * DAY_MS),
    )}\nSELECT 1;\n`;
    writeFileSync(oldDump, gzipSync(Buffer.from(oldHeader)));
    executable(
      join(bin, 'flock'),
      '#!/usr/bin/env bash\ncp -- "$SWAP_SOURCE" "$SWAP_TARGET"\nexit 0\n',
    );
    const result = run(backup, { SWAP_SOURCE: oldDump, SWAP_TARGET: backup });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('does not match file name');
    expect(existsSync(dockerLog)).toBe(false);
  });

  it('hides paths and emails from invalid archive errors', () => {
    const email = 'synthetic.person@example.test';
    const dir = join(work, email);
    mkdirSync(dir);
    const backup = join(dir, `dadeul-${compactStamp(Date.now() - DAY_MS)}.sql.gz`);
    writeFileSync(backup, 'not a gzip archive');
    const result = run(backup);
    expect(result.status).toBe(1);
    const output = `${result.stdout}\n${result.stderr}`;
    expect(output).toContain('invalid backup archive');
    expect(output).not.toContain(email);
    expect(output).not.toContain(work);
    expect(existsSync(dockerLog)).toBe(false);
  });

  it('suppresses database error details so failure logs keep hashes and personal data out', () => {
    const secretHash = 'b'.repeat(64);
    const secretEmail = 'synthetic.person@example.test';
    executable(
      join(bin, 'docker'),
      `#!/usr/bin/env bash
case "$1 $2" in
  "compose stop") exit 0 ;;
  "compose exec") printf '%s\\n' "${secretHash} ${secretEmail}" >&2; exit 1 ;;
  *) exit 1 ;;
esac
`,
    );
    const backup = makeBackup(work, compactStamp(Date.now() - DAY_MS));
    const result = run(backup);
    expect(result.status).toBe(1);
    const output = `${result.stdout}\n${result.stderr}`;
    expect(output).toContain('could not preserve the deletion ledger');
    expect(output).not.toContain(secretHash);
    expect(output).not.toContain(secretEmail);
  });
});
