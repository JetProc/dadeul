import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  checkChangedFiles,
  checkNewlyCheckedTasks,
  checkNewSpecs,
  loadRepository,
} from './check-pr-files.mjs';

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

export function stripHtmlComments(body) {
  return String(body ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '');
}

function englishSummary(body) {
  const match = /^##\s+English\s+summary\s*$/m.exec(body);
  if (!match) return '';
  const rest = body.slice(match.index + match[0].length);
  const next = /^##\s+/m.exec(rest);
  return (next ? rest.slice(0, next.index) : rest).trim();
}

/** Metadata exemption is decided by the pull_request author type, never by login or branch. */
function isBot(input) {
  return String(input.authorType ?? '').toLowerCase() === 'bot';
}

/**
 * Return the list of rule violations for one PR; empty means the PR passes.
 * File rules run when `input.repo` (see loadRepository) is given.
 * Non-blocking findings are pushed to `input.warnings` when it is an array.
 */
export function checkPullRequest(input) {
  if (isBot(input)) return [];
  const title = String(input.title ?? '').trim();
  // Remove HTML comments before every body check so template examples cannot satisfy rules.
  const body = stripHtmlComments(input.body);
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

  if (input.repo) {
    const context = {
      title,
      body,
      labels: input.labels ?? [],
      repo: input.repo,
      warnings: input.warnings,
    };
    errors.push(
      ...checkChangedFiles(context),
      ...checkNewSpecs(context),
      ...checkNewlyCheckedTasks(context),
    );
  }

  return errors;
}

// Workflow commands are line based; keep file names from starting a new command.
export function escapeAnnotation(message) {
  return message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

function main() {
  const env = process.env;
  const warnings = [];
  const errors = checkPullRequest({
    warnings,
    title: env['PR_TITLE'],
    body: env['PR_BODY'],
    branch: env['PR_HEAD_REF'],
    author: env['PR_AUTHOR'],
    authorType: env['PR_AUTHOR_TYPE'],
    labels: JSON.parse(env['PR_LABELS'] || '[]'),
    // Bots are exempt from every rule, so their history is never read.
    repo: isBot({ authorType: env['PR_AUTHOR_TYPE'] })
      ? undefined
      : loadRepository({ base: env['PR_BASE_SHA'], head: env['PR_HEAD_SHA'] }),
  });
  for (const warning of warnings) console.log(`::warning::${escapeAnnotation(warning)}`);
  if (errors.length === 0) {
    console.log('PR rules passed.');
    return;
  }
  for (const error of errors) console.error(`::error::${escapeAnnotation(error)}`);
  process.exitCode = 1;
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) main();
