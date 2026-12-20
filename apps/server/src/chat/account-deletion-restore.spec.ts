import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT = join(import.meta.dirname, '../../../..');
const RESTORE = join(ROOT, 'deploy/restore.sh');
const BACKUPS = join(ROOT, 'deploy/backups');
const DAY_MS = 24 * 60 * 60 * 1000;

function backupStamp(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

function makeBackup(dir: string, name: string): string {
  const path = join(dir, name);
  writeFileSync(path, gzipSync(Buffer.from('SELECT 1;\n')));
  return path;
}

function executable(path: string, body: string): void {
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

describe('deploy/restore.sh backup age validation', () => {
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
    const result = spawnSync('bash', ['-n', RESTORE], { encoding: 'utf8' });
    expect(result.status).toBe(0);
  });

  it('rejects a backup older than seven days without stopping or opening services', () => {
    const backup = makeBackup(work, `dadeul-${backupStamp(Date.now() - 8 * DAY_MS)}.sql.gz`);
    const result = run(backup);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('older than 7 days');
    expect(existsSync(dockerLog)).toBe(false);
  });

  it('rejects a backup whose creation time cannot be parsed from its name', () => {
    for (const name of ['restore-latest.sql.gz', 'dadeul-20261340T256199Z.sql.gz']) {
      const backup = makeBackup(work, name);
      const result = run(backup);
      expect(result.status, name).toBe(1);
      expect(result.stderr, name).toContain('cannot verify backup creation time');
      expect(existsSync(dockerLog), name).toBe(false);
    }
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
    const backup = makeBackup(work, `dadeul-${backupStamp(Date.now() - DAY_MS)}.sql.gz`);
    const result = run(backup);
    expect(result.status).toBe(1);
    const output = `${result.stdout}\n${result.stderr}`;
    expect(output).toContain('could not preserve the deletion ledger');
    expect(output).not.toContain(secretHash);
    expect(output).not.toContain(secretEmail);
  });
});
