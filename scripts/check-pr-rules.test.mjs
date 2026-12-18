import assert from 'node:assert/strict';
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

test('allows bot and dependabot PRs without checking human rules', () => {
  assert.deepEqual(
    checkPullRequest({
      title: 'Bump react',
      branch: 'dependabot/npm/react',
      body: '',
      author: 'dependabot[bot]',
    }),
    [],
  );
  assert.deepEqual(
    checkPullRequest({
      title: 'Bump react',
      branch: 'renovate/react',
      body: '',
      author: 'renovate[bot]',
    }),
    [],
  );
});
