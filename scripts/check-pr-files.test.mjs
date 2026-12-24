import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  checkChangedFiles,
  checkNewlyCheckedTasks,
  checkNewSpecs,
  loadRepository,
  referencedTests,
} from './check-pr-files.mjs';
import { checkPullRequest, escapeAnnotation } from './check-pr-rules.mjs';

const MERGED_SPEC = 'specs/001-sample/spec.md';

/** `before` and `after` map path to content; `after` value null deletes the file. */
function repository(before = {}, after = {}) {
  const base = { [MERGED_SPEC]: '# spec', ...before };
  const head = { ...base, ...after };
  for (const [path, content] of Object.entries(head)) if (content === null) delete head[path];
  return {
    changed: Object.keys(after).map((path) => ({
      status: after[path] === null ? 'D' : path in base ? 'M' : 'A',
      path,
    })),
    baseFiles: new Set(Object.keys(base)),
    mergeBaseFiles: new Set(Object.keys(base)),
    headFiles: new Set(Object.keys(head)),
    readMergeBase: (path) => base[path] ?? null,
    readHead: (path) => head[path] ?? null,
  };
}

function files(repo, { title = 'fix(server): sample', body = '', labels = [] } = {}) {
  return checkChangedFiles({ title, body, labels, repo }).join('\n');
}

test('privacy label: required for migrations and privacy-guard', () => {
  for (const path of [
    'apps/server/prisma/migrations/1_sample/migration.sql',
    'packages/privacy-guard/src/policy.ts',
  ]) {
    const repo = repository({}, { [path]: 'x' });
    assert.match(files(repo), /`privacy` 라벨/, path);
    assert.doesNotMatch(files(repo, { labels: ['privacy'] }), /`privacy` 라벨/, path);
  }
});

test('security review: required section with a checked or explained item', () => {
  const repo = repository({}, { 'apps/server/src/oauth/sample.ts': 'x' });
  assert.match(files(repo), /보안 검토 절/);
  const unfilled = '## 보안 검토 (Security review)\n- [ ] 확인\n## English summary\n- [x] 다른 절';
  assert.match(files(repo, { body: unfilled }), /보안 검토 절/);
  for (const line of ['- [x] 확인', '- [ ] TLS (해당 없음: 새 통신 구간이 없음)']) {
    assert.equal(files(repo, { body: `## 보안 검토 (Security review)\n${line}\n` }), '');
  }
});

test('merged spec: required for feat product code, new dependencies and migrations', () => {
  const link = `## 명세 (Spec)\n${MERGED_SPEC}\n`;
  const feature = repository({}, { 'apps/server/src/chat/sample.ts': 'x' });
  const title = 'feat(server): sample';
  assert.match(files(feature, { title }), /명세 경로/);
  assert.match(files(feature, { title, body: 'specs/999-absent/spec.md' }), /명세 경로/);
  assert.equal(files(feature, { title, body: link }), '');
  assert.equal(files(feature), '', 'a fix needs no spec here');
  assert.equal(files(repository({}, { 'apps/web/src/sample.test.ts': 'x' }), { title }), '');

  const manifest = (dependencies) => JSON.stringify({ dependencies });
  const added = repository(
    { 'apps/web/package.json': manifest({ react: '1' }) },
    { 'apps/web/package.json': manifest({ react: '2', leftpad: '1' }) },
  );
  assert.match(files(added), /새 의존성이 있습니다\(leftpad\)/);
  assert.equal(files(added, { body: link }), '');
  const bumped = repository(
    { 'apps/web/package.json': manifest({ react: '1' }) },
    { 'apps/web/package.json': manifest({ react: '2', '@dadeul/x': 'workspace:*' }) },
  );
  assert.equal(files(bumped), '');

  const migration = repository({}, { 'apps/server/prisma/migrations/1_a/migration.sql': 'x' });
  assert.match(files(migration, { labels: ['privacy'] }), /새 DB 마이그레이션/);
  assert.equal(files(migration, { labels: ['privacy'], body: link }), '');
});

test('screenshot: required for web screen files unless skipped with a reason', () => {
  const repo = repository({}, { 'apps/web/src/pages/SamplePage.tsx': 'x' });
  for (const body of ['', '캡처 생략:', 'docs/sample.png 파일을 지웠습니다']) {
    assert.match(files(repo, { body }), /화면 캡처/, body);
  }
  for (const body of [
    '![화면](https://github.com/o/r/raw/abc/a.png)',
    '<img width="1" src="https://github.com/user-attachments/assets/1">',
    '캡처 생략: 화면에 보이는 변화가 없습니다',
  ]) {
    assert.equal(files(repo, { body }), '', body);
  }
  assert.equal(files(repository({}, { 'apps/web/src/pages/SamplePage.test.tsx': 'x' })), '');
  const deleted = repository({ 'apps/web/src/Old.tsx': 'x' }, { 'apps/web/src/Old.tsx': null });
  assert.equal(files(deleted), '');
});

test('constitution: dedicated PR with a higher version', () => {
  const path = '.specify/memory/constitution.md';
  const version = (value) => `**Version**: ${value} | **Ratified**: 2026-01-01`;
  const before = { [path]: version('3.0.0') };
  assert.equal(files(repository(before, { [path]: version('3.0.1') })), '');
  assert.match(files(repository(before, { [path]: `${version('3.0.0')}\n수정` })), /버전을 올려야/);
  assert.match(files(repository(before, { [path]: version('2.9.9') })), /버전을 올려야/);
  assert.match(
    files(repository(before, { [path]: version('4.0.0'), 'CONTRIBUTING.md': 'x' })),
    /전용 PR/,
  );
});

test('new spec folders need their files, privacy impact, issue line and a free number', () => {
  const spec = '# 명세\n**Issue**: #1\n## 개인정보 영향 (Privacy Impact)\n없음\n';
  const complete = {
    'specs/002-new/spec.md': spec,
    'specs/002-new/plan.md': 'x',
    'specs/002-new/tasks.md': 'x',
  };
  assert.deepEqual(checkNewSpecs({ repo: repository({}, complete) }), []);

  const bad = checkNewSpecs({
    repo: repository({}, { 'specs/001-again/spec.md': '# 명세' }),
  }).join('\n');
  for (const expected of [/번호가 겹칩니다/, /plan\.md, tasks\.md/, /개인정보 영향/, /Issue/]) {
    assert.match(bad, expected);
  }

  // Older specs with the same gaps are not blocked when a PR edits them.
  const old = repository({}, { [MERGED_SPEC]: '# 수정' });
  assert.deepEqual(checkNewSpecs({ repo: old }), []);
});

test('newly checked tasks need existing tests and reported manual results', () => {
  const path = 'specs/001-sample/tasks.md';
  const tasks = (mark) =>
    [
      `- [${mark}] T001 \`sample.test.ts\` 검증`,
      `- [${mark}] T002 \`apps/server/test/{a,b}.e2e-spec.ts\` 검증`,
      `- [${mark}] T003 \`x.spec.ts\`(또는 기존 \`sample.test.ts\`) 검증`,
      `- [${mark}] T004 수동 확인: 화면 확인`,
      `- [${mark}] T005 수동 확인: 다른 화면`,
    ].join('\n');
  const tests = {
    'apps/web/src/sample.test.ts': 'x',
    'apps/server/test/a.e2e-spec.ts': 'x',
    'apps/server/test/b.e2e-spec.ts': 'x',
  };
  const run = (repo, body) => checkNewlyCheckedTasks({ body, repo }).join('\n');
  const checking = (present) =>
    repository({ [path]: tasks(' '), ...present }, { [path]: tasks('x') });

  assert.equal(run(checking(tests), 'T004~T005: 로컬 화면에서 확인함'), '');
  assert.equal(run(checking(tests), '- T004: 확인함\n| T005 | 확인함 |'), '');

  const missing = run(checking({}), '');
  for (const expected of [/T001: 체크한/, /T002: 체크한/, /T004, T005: 수동/]) {
    assert.match(missing, expected);
  }
  assert.match(run(checking(tests), 'T004~T005 미실행 상태로 남겨 두었습니다'), /T004, T005/);
  for (const body of ['**T004**: 확인함\n`T005`: 확인함', 'T004, T005: 확인함']) {
    assert.equal(run(checking(tests), body), '', body);
  }

  // Tasks that were already checked are not re-examined.
  assert.equal(run(repository({ [path]: tasks('x') }, { [path]: `${tasks('x')}\n` }), ''), '');
});

/** Errors and warnings for a PR that checks one task in the sample tasks.md. */
function checkOne(line, { body = '', before = {}, after = {} } = {}) {
  const path = 'specs/001-sample/tasks.md';
  const repo = repository(
    { [path]: `- [ ] ${line}`, ...before },
    { [path]: `- [x] ${line}`, ...after },
  );
  const warnings = [];
  return { errors: checkNewlyCheckedTasks({ body, repo, warnings }), warnings };
}

test('replaced, deleted and moved tests do not block an honest task', () => {
  // PR #284, specs/012 T005.
  const replaced = checkOne(
    'T005 [P] [US1] US1.2 — packages/privacy-guard/src/approval.test.ts — owner_button 승인 시 approved **(근거: `apps/server/test/scheduling.e2e-spec.ts` US2.1–US2.7. `approval.test.ts` 대신 서버 e2e)**',
    { before: { 'apps/server/test/scheduling.e2e-spec.ts': 'x' } },
  );
  assert.deepEqual(replaced.errors, []);
  assert.match(replaced.warnings.join('\n'), /T005/);

  const deleted = checkOne('T010 `old.test.ts` 삭제', {
    before: { 'apps/web/src/old.test.ts': 'x' },
    after: { 'apps/web/src/old.test.ts': null },
  });
  assert.deepEqual(deleted, { errors: [], warnings: [] });

  const moved = checkOne('T011 `a.test.ts`를 `b.test.ts`로 옮긴다', {
    before: { 'apps/web/src/a.test.ts': 'x' },
    after: { 'apps/web/src/a.test.ts': null, 'apps/web/src/b.test.ts': 'x' },
  });
  assert.deepEqual(moved, { errors: [], warnings: [] });

  // Deleted in an earlier PR: only the sentence tells, so warn.
  assert.deepEqual(checkOne('T010 `old.test.ts` 삭제').errors, []);
  assert.equal(checkOne('T012 `absent.test.ts` 검증').errors.length, 1);
});

test('results that mention not showing or not sending something are accepted', () => {
  for (const result of [
    '비공개 값을 표시하지 않는 것을 확인함',
    '알림을 전송하지 않음을 확인함',
    '감사 기록이 남았음을 확인',
  ]) {
    assert.deepEqual(
      checkOne('T004 수동 확인: 화면', { body: `T004: ${result}` }),
      { errors: [], warnings: [] },
      result,
    );
  }
  for (const result of ['미실행', '확인하지 못했습니다', 'TODO', '안 했음']) {
    const outcome = checkOne('T004 수동 확인: 화면', { body: `T004: ${result}` });
    assert.deepEqual(outcome.errors, [], result);
    assert.equal(outcome.warnings.length, 1, result);
  }
  const suffixed = 'T004a 수동 확인: 화면';
  assert.deepEqual(checkOne(suffixed, { body: 'T004a: 확인함' }).errors, []);
  assert.equal(checkOne(suffixed, { body: 'T004: 확인함' }).errors.length, 1);
});

test('referencedTests ignores commands and globs', () => {
  assert.deepEqual(referencedTests('`pnpm test` `*.test.ts` `src/a.test.tsx:12` `a.ts`'), [
    'src/a.test.tsx',
  ]);
});

test('file rules join the metadata rules and bots stay exempt', () => {
  const repo = repository({}, { 'packages/privacy-guard/src/a.ts': 'x' });
  const input = { title: 'fix(privacy): a', branch: 'fix/a', body: '', repo };
  assert.match(checkPullRequest(input).join('\n'), /`privacy` 라벨/);
  assert.deepEqual(checkPullRequest({ ...input, authorType: 'Bot' }), []);
});

test('annotations stay on one line', () => {
  assert.equal(escapeAnnotation('a\n::warning::b 100%'), 'a%0A::warning::b 100%25');
});

test('loadRepository reads changes from the merge base without touching the work tree', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'pr-rules-'));
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const commit = (entries) => {
    for (const [path, content] of Object.entries(entries)) {
      mkdirSync(join(cwd, dirname(path)), { recursive: true });
      writeFileSync(join(cwd, path), content);
    }
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'c');
    return git('rev-parse', 'HEAD');
  };
  try {
    git('init', '-q', '-b', 'main');
    const start = commit({ 'a.txt': 'one' });
    git('switch', '-qc', 'topic');
    const head = commit({ 'a.txt': 'two', '한글 $(x).txt': 'x' });
    git('switch', '-q', 'main');
    const base = commit({ 'main-only.txt': 'x' });
    const repo = loadRepository({ base, head, cwd });
    assert.deepEqual(repo.changed, [
      { status: 'M', path: 'a.txt' },
      { status: 'A', path: '한글 $(x).txt' },
    ]);
    assert.ok(repo.baseFiles.has('main-only.txt'));
    assert.ok(!repo.mergeBaseFiles.has('main-only.txt'));
    assert.equal(repo.readMergeBase('a.txt'), 'one');
    assert.equal(repo.readHead('a.txt'), 'two');
    assert.throws(() => loadRepository({ base: '--output=x', head: start, cwd }), /SHAs/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
