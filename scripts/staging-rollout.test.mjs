import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const staging = read('deploy/staging-ssm.sh');
const approved = 'a'.repeat(40);

// No host checkout, network, Docker daemon or credentials. Exercise the actual Bash control flow.
function deploy(failure = '', sha = approved, settings = 'OTHER=unchanged\n') {
  const dir = mkdtempSync(join(tmpdir(), 'staged-rollout-'));
  const env = { PATH: '/usr/bin:/bin', FAIL: failure, SHA: approved };
  const fakes = `
    trace() { echo "$*" >&2; }
    flock() { :; }
    chown() { :; }
    openssl() {
      trace generated
      [[ $FAIL != generate ]] || return 1
      printf '%064d\\n' 1
    }
    sleep() { :; }
    git() {
      trace git "$@"
      case "$1" in
        rev-parse) if [[ $FAIL == sha || ( $FAIL == checkout && $2 == HEAD ) ]]; then echo wrong; else echo "$SHA"; fi ;;
        diff) [[ $FAIL != dirty ]] ;;
      esac
    }
    docker() {
      case "$*" in
        "compose ps -q web") echo running ;;
        "inspect "*) echo sha256:old ;;
        "compose exec -T server "*) cat >/dev/null; trace verify-key; [[ $FAIL != verify ]] ;;
        "compose exec "*) cat >/dev/null; trace reload; [[ $FAIL != reload ]] ;;
        "compose -f "*) cat >/dev/null; trace guarded-rollback ;;
        "compose build "*) trace build; [[ $FAIL != build ]] ;;
        "compose up "*" server"*) trace server; touch server ;;
        "compose up "*" web") trace web; touch web; [[ $FAIL != web ]] ;;
        "compose stop web") trace stop ;;
        *) trace docker "$@" ;;
      esac
    }
    curl() {
      trace curl "$@"
      [[ "$*" == *--resolve* && "$*" == *--noproxy* && "$*" != *Cookie* && "$*" != *Authorization* ]] || return 1
      local code=401
      if [[ $* == *DELETE* ]]; then
        if [[ ! -f server ]]; then code=410; fi
        if [[ "$FAIL" == marker || ( "$FAIL" == rollback && -f web ) || ( "$FAIL" == lost && -f server ) ]]; then
          printf 'HTTP/2 401\\r\\n\\r\\n'
          return
        fi
        printf 'X-Dadeul-Link-Cancel: retired\\r\\n'
      elif [[ $* == *POST* && $FAIL == readiness ]]; then code=404
      elif [[ $* == *health* ]]; then code=200
      fi
      printf 'HTTP/2 %s\\r\\n\\r\\n' "$code"
    }
  `;
  try {
    writeFileSync(join(dir, '.env'), settings, { mode: 0o600 });
    writeFileSync(join(dir, 'Caddyfile'), 'fixture');
    writeFileSync(join(dir, 'check.sh'), '#!/bin/sh\n[ "$FAIL" != smoke ]\n', { mode: 0o700 });
    const script = staging
      .replace('cd /opt/dadeul', 'cd .')
      .replace('/run/lock/dadeul-staging-deploy.lock', './deploy.lock')
      .replace('cd deploy', 'cd .')
      .replaceAll('! -S /run/systemd/journal.dadeul/dev-log', '1 == 0');
    const result = spawnSync('bash', ['-s', '--', sha], {
      cwd: dir,
      env,
      input: fakes + script,
      encoding: 'utf8',
      timeout: 5000,
    });
    return {
      status: result.status,
      log: result.stderr + result.stdout,
      settings: readFileSync(join(dir, '.env'), 'utf8'),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('staging pins the approved workflow commit before building', () => {
  const workflow = read('.github/workflows/deploy-staging.yml');
  assert.match(workflow, /github\.sha/);
  assert.match(workflow, /bash -s -- /);
  for (const result of [deploy('sha'), deploy('checkout'), deploy('dirty'), deploy('', 'main')]) {
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.log, /reload|build|^server$/m);
  }
});

test('both entry points must be guarded before switching the server and ready before the web', () => {
  const { status, log } = deploy();
  assert.equal(status, 0, log);
  assert.match(log, new RegExp(`fetch .*${approved}`));
  assert.match(
    log,
    /reload[\s\S]*DELETE .*\/pair\/links\/current[\s\S]*DELETE .*\/api\/pair\/links\/current[\s\S]*\nserver\n[\s\S]*POST .*\/pair\/links\/probe\/cancel[\s\S]*POST .*\/api\/pair\/links\/probe\/cancel[\s\S]*\nweb\n/,
  );
});

test('a missing guard never admits a server, including after recovery', () => {
  const failed = deploy('marker');
  assert.notEqual(failed.status, 0);
  assert.match(failed.log, /guarded-rollback[\s\S]*\nstop\n/);
  assert.doesNotMatch(failed.log, /^server$|^web$/m);
  const lost = deploy('lost');
  assert.notEqual(lost.status, 0);
  assert.match(lost.log, /\nserver\n[\s\S]*guarded-rollback[\s\S]*\nstop\n/);
  assert.doesNotMatch(lost.log, /^web$/m);
  const recovered = deploy('reload');
  assert.equal(recovered.status, 0, recovered.log);
  assert.match(recovered.log, /guarded-rollback[\s\S]*\nserver\n/);
});

test('build and readiness failures keep the guarded web, and failed switches restore only guarded images', () => {
  for (const failure of ['build', 'readiness']) {
    const result = deploy(failure);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.log, /^web$|^stop$/m);
  }
  for (const failure of ['web', 'smoke', 'rollback']) {
    const result = deploy(failure);
    assert.notEqual(result.status, 0);
    assert.match(result.log, /\nweb\n[\s\S]*guarded-rollback/);
    if (failure === 'rollback') assert.match(result.log, /^stop$/m);
  }
});

test('only an approved rollout initializes a missing reply key and keeps it across retries', () => {
  const marker = 'OTHER=unchanged\n';
  const fake = '1'.padStart(64, '0');
  for (const initial of [marker, marker + 'REPLY_INTENT_SECRET=\n']) {
    const first = deploy('', approved, initial);
    assert.equal(first.status, 0);
    assert.ok(first.settings.startsWith(marker));
    assert.ok(first.settings.includes('REPLY_INTENT_SECRET=' + fake));
    assert.ok(!first.log.includes(fake));
    assert.match(first.log, /build[\s\S]*generated[\s\S]*server[\s\S]*verify-key[\s\S]*web/);
    const again = deploy('', approved, first.settings);
    assert.equal(again.status, 0);
    assert.doesNotMatch(again.log, /generated/);
    assert.ok(again.settings === first.settings);
    assert.ok(!again.log.includes(fake));
  }
  const existing =
    marker +
    'REPLY_INTENT_SECRET=' +
    'x'.repeat(64) +
    '\nREPLY_INTENT_SECRET_PREVIOUS=' +
    'y'.repeat(64) +
    '\n';
  const kept = deploy('', approved, existing);
  assert.equal(kept.status, 0);
  assert.ok(kept.settings === existing);
  assert.doesNotMatch(kept.log, /generated|x{32}|y{32}/);
});

test('reply preparation fails closed on rollout faults without revealing or rotating existing values', () => {
  for (const failure of ['checkout', 'build', 'generate']) {
    const result = deploy(failure);
    assert.notEqual(result.status, 0);
    assert.equal(result.settings, 'OTHER=unchanged\n');
    assert.doesNotMatch(result.log, /^server$/m);
  }
  for (const initial of [
    'REPLY_INTENT_SECRET=short\n',
    'REPLY_INTENT_SECRET=\nREPLY_INTENT_SECRET=\n',
    'REPLY_INTENT_SECRET_PREVIOUS=' + 'x'.repeat(64) + '\n',
  ]) {
    const result = deploy('', approved, initial);
    assert.notEqual(result.status, 0);
    assert.ok(result.settings === initial);
    assert.doesNotMatch(result.log, /generated|^server$/m);
  }
  const failure = deploy('verify');
  assert.notEqual(failure.status, 0);
  assert.doesNotMatch(failure.log, /^web$|0{32}/m);
  const recovered = deploy('', approved, failure.settings);
  assert.equal(recovered.status, 0);
  assert.ok(recovered.settings === failure.settings);
  assert.doesNotMatch(recovered.log, /generated/);
});
