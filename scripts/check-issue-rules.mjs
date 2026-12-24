import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { escapeAnnotation, stripHtmlComments } from './check-pr-rules.mjs';

const KIND_LABELS = ['bug', 'enhancement', 'documentation'];
// Required fields of .github/ISSUE_TEMPLATE/*.yml, keyed by the label the template adds.
export const REQUIRED_SECTIONS = {
  bug: ['어떤 문제가 생겼나요?', '재현 순서', '수용 조건'],
  enhancement: ['해결하려는 문제', '제안하는 해결 방법', '수용 조건'],
};

// Forms render "### label"; hand written issues commonly use "## label".
function sections(body) {
  const found = new Map();
  for (const part of body.split(/^#{2,3}[ \t]+/m).slice(1)) {
    const [heading, ...rest] = part.split('\n');
    found.set(heading.replace(/\s/g, ''), rest.join('\n').replace('_No response_', '').trim());
  }
  return found;
}

/** Return the list of rule violations for one issue; empty means the issue passes. */
export function checkIssue({ body, labels = [], authorType }) {
  if (String(authorType ?? '').toLowerCase() === 'bot') return [];
  const kinds = KIND_LABELS.filter((kind) => labels.includes(kind));
  if (kinds.length === 0) {
    return [`종류 라벨이 없습니다. ${KIND_LABELS.join(', ')} 중 하나를 붙여 주세요.`];
  }
  const found = sections(stripHtmlComments(body));
  return kinds
    .flatMap((kind) => REQUIRED_SECTIONS[kind] ?? [])
    .filter((label) => !found.get(label.replace(/\s/g, '')))
    .map((label) => `이슈 본문에 "### ${label}" 절을 만들고 내용을 채워 주세요.`);
}

function main() {
  const env = process.env;
  const errors = checkIssue({
    body: env['ISSUE_BODY'],
    labels: JSON.parse(env['ISSUE_LABELS'] || '[]'),
    authorType: env['ISSUE_AUTHOR_TYPE'],
  });
  if (errors.length === 0) {
    console.log('Issue rules passed.');
    return;
  }
  for (const error of errors) console.error(`::error::${escapeAnnotation(error)}`);
  process.exitCode = 1;
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) main();
