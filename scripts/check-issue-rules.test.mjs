import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkIssue, REQUIRED_SECTIONS } from './check-issue-rules.mjs';

const feature = `### 해결하려는 문제

가상의 불편

### 제안하는 해결 방법

가상의 해법

### 수용 조건

- [ ] 가상의 조건
`;

test('accepts a filled form and hand written level two headings', () => {
  assert.deepEqual(checkIssue({ body: feature, labels: ['enhancement'] }), []);
  assert.deepEqual(
    checkIssue({ body: feature.replaceAll('###', '##'), labels: ['enhancement', 'privacy'] }),
    [],
  );
  assert.deepEqual(checkIssue({ body: '문서 수정', labels: ['documentation'] }), []);
});

test('rejects an issue without a kind label', () => {
  assert.match(checkIssue({ body: feature, labels: ['area/web'] }).join('\n'), /종류 라벨/);
});

test('rejects missing or empty template sections', () => {
  const empty = feature.replace('가상의 해법', '_No response_');
  assert.match(checkIssue({ body: empty, labels: ['enhancement'] }).join('\n'), /제안하는 해결/);
  const bug = checkIssue({ body: feature, labels: ['bug'] }).join('\n');
  assert.match(bug, /어떤 문제가 생겼나요/);
  assert.match(bug, /재현 순서/);
  assert.equal(checkIssue({ body: null, labels: ['enhancement'] }).length, 3);
  const noCriteria = feature.split('### 수용 조건')[0];
  assert.match(checkIssue({ body: noCriteria, labels: ['enhancement'] }).join('\n'), /수용 조건/);
});

test('exempts bot authors', () => {
  assert.deepEqual(checkIssue({ body: '', labels: [], authorType: 'Bot' }), []);
});

test('required sections stay in step with the issue forms', () => {
  for (const [file, kind] of [
    ['bug_report', 'bug'],
    ['feature_request', 'enhancement'],
  ]) {
    const form = readFileSync(
      new URL(`../.github/ISSUE_TEMPLATE/${file}.yml`, import.meta.url),
      'utf8',
    );
    for (const label of REQUIRED_SECTIONS[kind]) assert.ok(form.includes(`label: ${label}`), label);
  }
});
