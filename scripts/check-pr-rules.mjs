import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const CONVENTIONAL_TITLE =
  /^(build|chore|ci|docs|feat|fix|perf|refactor|test)(\([a-z0-9][a-z0-9-]*\))?!?: .+$/;
export const BRANCH_NAME =
  /^(feat|fix|docs|test|refactor|perf|chore|ci|build)\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

const TEMPLATE_SECTIONS = [
  ['## 명세 (Spec)', /^##\s+명세\s*\(Spec\)\s*$/m],
  ['## 변경 내용과 이유', /^##\s+변경\s+내용과\s+이유\s*$/m],
  ['## 확인 방법', /^##\s+확인\s+방법\s*$/m],
  ['## 체크리스트', /^##\s+체크리스트\s*$/m],
  ['## English summary', /^##\s+English\s+summary\s*$/m],
];

const NON_ENGLISH_LETTERS = /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f\u4e00-\u9fff\u3040-\u30ff]/u;
const ISSUE_LINK = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|part of|related to)\s+#\d+\b/i;
const BOT_AUTHORS = new Set(['dependabot[bot]', 'renovate[bot]', 'github-actions[bot]']);

function englishSummary(body) {
  const normalized = body.replace(/\r\n/g, '\n');
  const match = /^##\s+English\s+summary\s*$/m.exec(normalized);
  if (!match) return '';
  const rest = normalized.slice(match.index + match[0].length);
  const next = /^##\s+/m.exec(rest);
  return (next ? rest.slice(0, next.index) : rest).replace(/<!--[\s\S]*?-->/g, '').trim();
}

function isBot(input) {
  const author = String(input.author ?? '').toLowerCase();
  const branch = String(input.branch ?? '');
  return (
    BOT_AUTHORS.has(author) ||
    author.endsWith('[bot]') ||
    branch.startsWith('dependabot/') ||
    branch.startsWith('renovate/')
  );
}

/** Return the list of rule violations for one PR; empty means the PR passes. */
export function checkPullRequest(input) {
  if (isBot(input)) return [];
  const title = String(input.title ?? '').trim();
  const body = String(input.body ?? '').replace(/\r\n/g, '\n');
  const branch = String(input.branch ?? '').trim();
  const errors = [];

  if (!CONVENTIONAL_TITLE.test(title)) {
    errors.push(
      'PR title must be an English Conventional Commits title, e.g. "fix(server): add rule".',
    );
  } else if (NON_ENGLISH_LETTERS.test(title)) {
    errors.push('PR title must be written in English.');
  }

  if (!BRANCH_NAME.test(branch)) {
    errors.push(
      'Branch must be lowercase "<type>/<short-description>" with type feat, fix, docs, test, refactor, perf, chore, ci or build.',
    );
  }

  for (const [label, pattern] of TEMPLATE_SECTIONS) {
    if (!pattern.test(body)) errors.push(`PR body is missing the template section "${label}".`);
  }

  const summary = englishSummary(body);
  if (summary.length === 0) {
    errors.push('PR body is missing a non-empty English summary.');
  } else if (NON_ENGLISH_LETTERS.test(summary)) {
    errors.push('The English summary must be written in English.');
  } else if (!/[A-Za-z]{3,}/.test(summary)) {
    errors.push('The English summary must contain English text.');
  }

  if (!ISSUE_LINK.test(body)) {
    errors.push(
      'PR body must link an issue with "Closes #N", "Fixes #N", "Resolves #N" or "Part of #N".',
    );
  }

  return errors;
}

function main() {
  const env = process.env;
  const errors = checkPullRequest({
    title: env['PR_TITLE'],
    body: env['PR_BODY'],
    branch: env['PR_HEAD_REF'],
    author: env['PR_AUTHOR'],
  });
  if (errors.length === 0) {
    console.log('PR rules passed.');
    return;
  }
  for (const error of errors) console.error(`::error::${error}`);
  process.exitCode = 1;
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) main();
