import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';

/**
 * Rules that look at the files a PR changes. They only read git objects, never the
 * working tree, and pass every path to git as an argument (no shell).
 */

export const CONSTITUTION_FILES = [
  '.specify/memory/constitution.md',
  '.specify/memory/constitution.en.md',
];

const PRIVACY_PATHS = ['apps/server/prisma/migrations/', 'packages/privacy-guard/src/'];
const SECURITY_PATHS = [
  'apps/server/src/auth/',
  'apps/server/src/oauth/',
  'packages/privacy-guard/src/',
];
const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];
const TEST_FILE = /(\.(test|spec|e2e-spec)\.[cm]?[jt]sx?)$/;
const PRODUCT_CODE = /^(apps|packages)\/[^/]+\/(src|prisma)\//;
const SCREEN_FILE = /^apps\/web\/src\/.+\.(tsx|css)$/;
const MANUAL_TASK = /수동\s*(확인|검증|점검)/;
// Guessing what a sentence means only ever produces a warning, never a failure.
const REPLACED = /또는|대신|대체|삭제|제거|옮|이동|통합|합쳤|합침/;
const NOT_DONE = /미실행|미수행|미확인|(확인|실행|점검|검증)하지\s*(않|못)|안\s*(했|함)|TODO/;

function isTestPath(path) {
  return TEST_FILE.test(path) || /(^|\/)(test|tests|__tests__)\//.test(path);
}

function under(path, prefixes) {
  return prefixes.some((prefix) => path.startsWith(prefix));
}

function list(paths) {
  const shown = paths.slice(0, 3).join(', ');
  return paths.length > 3 ? `${shown} 외 ${paths.length - 3}개` : shown;
}

function section(body, heading) {
  const match = heading.exec(body);
  if (!match) return null;
  const rest = body.slice(match.index + match[0].length);
  const next = /^##\s+/m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

function dependencyNames(text) {
  if (!text) return new Set();
  const manifest = JSON.parse(text);
  const names = new Set();
  for (const field of DEPENDENCY_FIELDS) {
    for (const [name, version] of Object.entries(manifest[field] ?? {})) {
      if (!String(version).startsWith('workspace:')) names.add(name);
    }
  }
  return names;
}

function addedDependencies(repo, changed) {
  const added = [];
  for (const { path } of changed) {
    if (posix.basename(path) !== 'package.json' || !repo.headFiles.has(path)) continue;
    const before = dependencyNames(repo.readMergeBase(path));
    for (const name of dependencyNames(repo.readHead(path))) {
      if (!before.has(name)) added.push(name);
    }
  }
  return added;
}

function linksMergedSpec(body, repo) {
  const matches = body.matchAll(/specs\/([A-Za-z0-9][A-Za-z0-9_-]*)/g);
  return [...matches].some(([, folder]) => repo.baseFiles.has(`specs/${folder}/spec.md`));
}

function hasScreenshot(body) {
  return (
    /!\[[^\]]*\]\([^)\s]+[^)]*\)/.test(body) ||
    /<(img|video)\s[^>]*src=/i.test(body) ||
    /https:\/\/github\.com\/user-attachments\/\S+/.test(body) ||
    /https?:\/\/\S+\.(png|jpe?g|gif|webp|mp4|webm)\b/i.test(body) ||
    /캡처\s*생략\s*[:：]\s*[^\s)]/.test(body)
  );
}

function constitutionVersion(text) {
  return /^\*\*Version\*\*:\s*(\d+)\.(\d+)\.(\d+)/m
    .exec(text ?? '')
    ?.slice(1)
    .map(Number);
}

function isNewer(after, before) {
  for (let index = 0; index < 3; index += 1) {
    if (after[index] !== before[index]) return after[index] > before[index];
  }
  return false;
}

/** Privacy label, security review, merged spec, screenshot and constitution rules. */
export function checkChangedFiles({ title, body, labels, repo }) {
  const errors = [];
  const paths = repo.changed.map((file) => file.path);

  const privacy = paths.filter((path) => under(path, PRIVACY_PATHS));
  if (privacy.length > 0 && !labels.includes('privacy')) {
    errors.push(
      `\`privacy\` 라벨이 필요합니다. DB 마이그레이션이나 privacy-guard를 바꿨습니다(${list(privacy)}). PR에 \`privacy\` 라벨을 붙이면 다시 검사합니다.`,
    );
  }

  const security = paths.filter((path) => under(path, SECURITY_PATHS));
  if (security.length > 0) {
    const review = section(body, /^##\s+보안\s*검토.*$/m);
    if (review === null || !/-\s*\[[xX]\]|해당\s*없음\s*[:：]/.test(review)) {
      errors.push(
        `보안 검토 절이 필요합니다. 인증 또는 privacy-guard 코드를 바꿨습니다(${list(security)}). PR 템플릿의 "## 보안 검토 (Security review)" 절을 넣고, 확인한 항목은 체크하고 해당 없는 항목은 "(해당 없음: 사유)"를 적어 주세요.`,
      );
    }
  }

  const reasons = [];
  if (
    /^feat[(!:]/.test(title) &&
    paths.some((path) => PRODUCT_CODE.test(path) && !isTestPath(path))
  ) {
    reasons.push('제품 코드를 바꾼 feat입니다');
  }
  const dependencies = addedDependencies(repo, repo.changed);
  if (dependencies.length > 0) reasons.push(`새 의존성이 있습니다(${list(dependencies)})`);
  if (
    repo.changed.some(
      (file) => file.status === 'A' && file.path.startsWith('apps/server/prisma/migrations/'),
    )
  ) {
    reasons.push('새 DB 마이그레이션이 있습니다');
  }
  if (reasons.length > 0 && !linksMergedSpec(body, repo)) {
    errors.push(
      `main에 병합한 명세 경로가 필요합니다. ${reasons.join(', ')}. PR 본문 "## 명세 (Spec)"에 \`specs/NNN-short-name/spec.md\`를 적어 주세요. 명세가 아직 없으면 명세 PR을 먼저 병합해야 합니다.`,
    );
  }

  const screens = repo.changed
    .filter((file) => file.status !== 'D')
    .map((file) => file.path)
    .filter((path) => SCREEN_FILE.test(path) && !isTestPath(path));
  if (screens.length > 0 && !hasScreenshot(body)) {
    errors.push(
      `화면 캡처가 필요합니다(${list(screens)}). PR 본문에 커밋 SHA 주소로 이미지를 붙이거나, 화면이 달라지지 않으면 "캡처 생략: 사유"를 적어 주세요.`,
    );
  }

  const constitution = paths.filter((path) => CONSTITUTION_FILES.includes(path));
  if (constitution.length > 0) {
    const others = paths.filter((path) => !CONSTITUTION_FILES.includes(path));
    if (others.length > 0) {
      errors.push(
        `헌법은 전용 PR로만 고칩니다. 다른 파일(${list(others)})은 별도 PR로 옮겨 주세요.`,
      );
    }
    const main = CONSTITUTION_FILES[0];
    const before = constitutionVersion(repo.readMergeBase(main));
    const after = constitutionVersion(repo.readHead(main));
    if (!after || (before && !isNewer(after, before))) {
      errors.push(
        `헌법 버전을 올려야 합니다. \`${main}\` 끝의 **Version**을 올려 주세요(의미 변경 MAJOR, 원칙 추가 MINOR, 문구 수정 PATCH).`,
      );
    }
  }

  return errors;
}

function specFolders(files) {
  const folders = new Set();
  for (const path of files) {
    const match = /^specs\/([^/]+)\//.exec(path);
    if (match) folders.add(match[1]);
  }
  return folders;
}

/** Only spec folders that this PR creates are checked; older specs are left alone. */
export function checkNewSpecs({ repo }) {
  const errors = [];
  const before = specFolders(repo.mergeBaseFiles);
  const after = specFolders(repo.headFiles);
  const removed = new Set([...before].filter((folder) => !after.has(folder)));
  const existing = new Set(
    [...specFolders(repo.baseFiles), ...after].filter((folder) => !removed.has(folder)),
  );

  for (const folder of after) {
    if (before.has(folder)) continue;
    const root = `specs/${folder}`;
    const number = /^(\d+)-/.exec(folder)?.[1];
    const twins = [...existing].filter(
      (other) => other !== folder && number && other.startsWith(`${number}-`),
    );
    if (twins.length > 0) {
      errors.push(
        `명세 번호가 겹칩니다. \`${root}\`와 \`specs/${twins[0]}\`가 같은 번호입니다. 비어 있는 다음 번호로 바꿔 주세요.`,
      );
    }
    const missing = ['spec.md', 'plan.md', 'tasks.md'].filter(
      (name) => !repo.headFiles.has(`${root}/${name}`),
    );
    if (missing.length > 0) {
      errors.push(`새 명세 \`${root}\`에 ${missing.join(', ')} 파일이 필요합니다.`);
    }
    if (!repo.headFiles.has(`${root}/spec.md`)) continue;
    const spec = repo.readHead(`${root}/spec.md`);
    if (!/^##\s+.*(개인정보\s*영향|Privacy Impact)/m.test(spec)) {
      errors.push(`\`${root}/spec.md\`에 "## 개인정보 영향 (Privacy Impact)" 절을 넣어 주세요.`);
    }
    if (!/^\*\*Issue\*\*:\s*.*#\d+/m.test(spec)) {
      errors.push(`\`${root}/spec.md\` 상단에 "**Issue**: #번호" 줄을 넣어 주세요.`);
    }
  }
  return errors;
}

function tasksOf(text) {
  const tasks = new Map();
  for (const match of (text ?? '').matchAll(/^\s*-\s*\[([ xX])\]\s+(T\d+[a-z]?)\b(.*)$/gm)) {
    tasks.set(match[2], { checked: match[1] !== ' ', text: match[3] });
  }
  return tasks;
}

function expandBraces(path) {
  const match = /\{([^{}]+)\}/.exec(path);
  if (!match) return [path];
  return match[1]
    .split(',')
    .flatMap((part) =>
      expandBraces(
        path.slice(0, match.index) + part.trim() + path.slice(match.index + match[0].length),
      ),
    );
}

/** Backticked test file names in a task line. Bare and partial paths match by suffix. */
export function referencedTests(text) {
  return [...text.matchAll(/`([^`]+)`/g)]
    .flatMap(([, code]) => expandBraces(code))
    .map((code) => code.replace(/^\.\//, '').replace(/(:\d+)+$/, ''))
    .filter((code) => TEST_FILE.test(code) && !/[\s*<>…]/.test(code));
}

/** Manual results by task ID, from lines such as "T067~T069: …" or "T004, T005: …". */
function reportedResults(body) {
  const results = new Map();
  const id = String.raw`T\d+[a-z]?(?:\s*[~–-]\s*T\d+)?`;
  const line = new RegExp(
    String.raw`^[\s>|-]*(?:\[[ xX]\]\s*)?(${id}(?:\s*,\s*${id})*)\s*[:：|]\s*(.+)$`,
    'gm',
  );
  for (const [, ids, result] of body.replace(/[*`]/g, '').matchAll(line)) {
    if (!/[\p{L}\p{N}]/u.test(result)) continue;
    for (const part of ids.split(',')) {
      const [first, last] = part.trim().split(/\s*[~–-]\s*/);
      results.set(first, result);
      if (!last) continue;
      const width = first.length - 1;
      const start = Number(first.slice(1));
      const end = Number(last.slice(1));
      for (let number = start; number <= end && number - start < 100; number += 1) {
        results.set(`T${String(number).padStart(width, '0')}`, result);
      }
    }
  }
  return results;
}

/**
 * Tasks newly checked by this PR must point at real tests and report manual results.
 * Cases that depend on the meaning of a sentence go to `warnings`.
 */
export function checkNewlyCheckedTasks({ body, repo, warnings = [] }) {
  const errors = [];
  const headPaths = [...repo.headFiles];
  const deletedPaths = [...repo.mergeBaseFiles].filter((path) => !repo.headFiles.has(path));
  const matches = (paths, reference) =>
    paths.some((path) => path === reference || path.endsWith(`/${reference}`));
  const reported = reportedResults(body);

  for (const { path } of repo.changed) {
    if (!/^specs\/[^/]+\/tasks\.md$/.test(path) || !repo.headFiles.has(path)) continue;
    const before = tasksOf(repo.readMergeBase(path));
    const unreported = [];
    for (const [id, task] of tasksOf(repo.readHead(path))) {
      if (!task.checked || before.get(id)?.checked) continue;
      // A test this PR deletes (removed or moved) is expected to be gone.
      const missing = referencedTests(task.text).filter(
        (reference) => !matches(headPaths, reference) && !matches(deletedPaths, reference),
      );
      if (missing.length > 0) {
        const message = `\`${path}\` ${id}: 체크한 작업의 테스트 파일이 없습니다(${list(missing)}).`;
        if (REPLACED.test(task.text)) {
          warnings.push(
            `${message} 대체하거나 삭제한 것으로 적혀 있어 막지 않습니다. 확인해 주세요.`,
          );
        } else {
          errors.push(`${message} 테스트를 추가하거나 경로를 고치거나 체크를 풀어 주세요.`);
        }
      }
      if (!MANUAL_TASK.test(task.text)) continue;
      const result = reported.get(id);
      if (result === undefined) {
        unreported.push(id);
      } else if (NOT_DONE.test(result)) {
        warnings.push(
          `\`${path}\` ${id}: 수동 확인 결과가 실행하지 않았다는 뜻으로 보입니다. 실행하지 않았다면 체크를 풀어 주세요.`,
        );
      }
    }
    if (unreported.length > 0) {
      errors.push(
        `\`${path}\` ${unreported.join(', ')}: 수동 확인 작업을 체크했지만 PR 본문에 결과가 없습니다. "${unreported[0]}: 확인한 내용과 결과" 형식으로 한 줄씩 적거나, 확인하지 않았으면 체크를 풀어 주세요.`,
      );
    }
  }
  return errors;
}

/** Reads the three trees of a PR: base tip, merge base and head. */
export function loadRepository({ base, head, cwd = process.cwd() }) {
  for (const sha of [base, head]) {
    if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error('base and head must be commit SHAs');
  }
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const mergeBase = git('merge-base', base, head).trim();
  const files = (sha) =>
    new Set(git('ls-tree', '-r', '-z', '--name-only', sha).split('\0').filter(Boolean));
  const trees = { base: files(base), mergeBase: files(mergeBase), head: files(head) };
  const fields = git('diff', '--name-status', '--no-renames', '-z', mergeBase, head).split('\0');
  const changed = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    changed.push({ status: fields[index], path: fields[index + 1] });
  }
  const read = (sha, tree) => (path) => (tree.has(path) ? git('show', `${sha}:${path}`) : null);
  return {
    changed,
    baseFiles: trees.base,
    mergeBaseFiles: trees.mergeBase,
    headFiles: trees.head,
    readMergeBase: read(mergeBase, trees.mergeBase),
    readHead: read(head, trees.head),
  };
}
