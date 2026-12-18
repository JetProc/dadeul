import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkPullRequest } from './check-pr-rules.mjs';

const body = `## 명세 (Spec)
Closes #12. 병합한 명세를 연결했습니다.

## 변경 내용과 이유
- 동작을 고쳤습니다.

## 확인 방법
- \`pnpm test\`

## 체크리스트
- [x] 확인했습니다.

## English summary
Fix the room privacy rule and add a regression test.
`;

const valid = {
  title: 'fix(privacy): respect stored room scope',
  branch: 'fix/output-context-privacy-scope',
  body,
  author: 'JetProc',
  authorType: 'User',
};

test('accepts a PR that follows the contribution rules', () => {
  assert.deepEqual(checkPullRequest(valid), []);
});

test('accepts Part of and Related to issue links', () => {
  for (const link of ['Part of #3', 'Related to #4', 'Fixes #5', 'Resolves #6']) {
    const result = checkPullRequest({ ...valid, body: body.replace('Closes #12', link) });
    assert.deepEqual(result, [], link);
  }
});

test('rejects Korean, non-conventional or malformed titles', () => {
  assert.match(checkPullRequest({ ...valid, title: 'fix(web): 한글 제목' }).join('\n'), /English/);
  assert.match(
    checkPullRequest({ ...valid, title: 'update privacy page' }).join('\n'),
    /Conventional Commits/,
  );
});

test('rejects bad branch names', () => {
  for (const branch of ['JetProc/feature', 'spec/privacy', 'fix/Privacy_Page', 'feature/x']) {
    assert.match(checkPullRequest({ ...valid, branch }).join('\n'), /Branch must be/, branch);
  }
});

test('rejects missing template sections and empty or Korean English summary', () => {
  const missing = body.replace('## 확인 방법\n', '');
  assert.match(checkPullRequest({ ...valid, body: missing }).join('\n'), /확인 방법/);
  const noSummary = body.replace('Fix the room privacy rule and add a regression test.', '');
  assert.match(checkPullRequest({ ...valid, body: noSummary }).join('\n'), /English summary/);
  const koreanSummary = body.replace(
    'Fix the room privacy rule and add a regression test.',
    '방 개인정보 규칙을 고칩니다.',
  );
  assert.match(
    checkPullRequest({ ...valid, body: koreanSummary }).join('\n'),
    /English summary must be written in English/,
  );
});

test('rejects a PR with no linked issue', () => {
  const unlinked = body.replace('Closes #12. ', '');
  assert.match(checkPullRequest({ ...valid, body: unlinked }).join('\n'), /link an issue/);
});

test('ignores HTML comments in the real template so comment examples do not pass', () => {
  const template = readFileSync(
    new URL('../.github/PULL_REQUEST_TEMPLATE.md', import.meta.url),
    'utf8',
  );
  const filledOnlySummary = template.replace(
    '## English summary\n',
    '## English summary\nFix the privacy copy and add a regression test.\n',
  );
  const errors = checkPullRequest({ ...valid, body: filledOnlySummary });
  assert.match(errors.join('\n'), /link an issue/);
});

test('allows bot authors by event author type, but not humans using bot branches or logins', () => {
  assert.deepEqual(
    checkPullRequest({
      title: 'Bump react',
      branch: 'dependabot/npm/react',
      body: '',
      author: 'dependabot[bot]',
      authorType: 'Bot',
    }),
    [],
  );
  assert.deepEqual(
    checkPullRequest({
      title: 'fix(privacy): update rule',
      branch: 'fix/privacy-rule',
      body: '',
      author: 'renovate[bot]',
      authorType: 'Bot',
    }),
    [],
  );
  for (const branch of ['dependabot/npm/react', 'renovate/react', 'release/v1.2.3']) {
    assert.match(
      checkPullRequest({ ...valid, branch, author: 'dependabot[bot]', authorType: 'User' }).join(
        '\n',
      ),
      /Branch must be/,
      branch,
    );
  }
});

test('does not exempt human release branches, but accepts a human chore/release with a real issue', () => {
  assert.match(
    checkPullRequest({ ...valid, branch: 'release/v1.2.3' }).join('\n'),
    /Branch must be/,
  );
  assert.deepEqual(checkPullRequest({ ...valid, branch: 'chore/release' }), []);
  const templateOnly = body.replace('Closes #12. ', '<!-- Closes #123 -->');
  assert.match(
    checkPullRequest({ ...valid, branch: 'chore/release', body: templateOnly }).join('\n'),
    /link an issue/,
  );
  // Automated release bots are exempted only by the event author type.
  assert.deepEqual(
    checkPullRequest({
      title: 'chore(release): v1.2.3',
      branch: 'release/v1.2.3',
      body: '',
      author: 'github-actions[bot]',
      authorType: 'Bot',
    }),
    [],
  );
});
