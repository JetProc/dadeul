import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../../../..');
const caddy = readFileSync(join(ROOT, 'deploy/Caddyfile'), 'utf8');
const dockerfile = readFileSync(join(ROOT, 'deploy/Dockerfile'), 'utf8');
const agents = readFileSync(join(ROOT, 'apps/web/src/api/agents.ts'), 'utf8');
const staging = readFileSync(join(ROOT, 'deploy/staging-ssm.sh'), 'utf8');
const check = readFileSync(join(ROOT, 'deploy/check.sh'), 'utf8');
const hello = readFileSync(join(ROOT, 'apps/hello/public/index.html'), 'utf8');
const anomaly = readFileSync(join(ROOT, 'apps/server/src/pairing/anomaly.ts'), 'utf8');

function lineStarting(text: string, prefix: string): string {
  const line = text.split('\n').find((l) => l.trim().startsWith(prefix));
  if (!line) throw new Error(`missing ${prefix}`);
  return line;
}

describe('deploy path for link onboarding, reply screen and log redaction (spec 035)', () => {
  it('serves the public /r confirmation screen as SPA while /api/r goes to the API', () => {
    const root = lineStarting(caddy, '@root_server path');
    expect(root).not.toMatch(/(?:^|\s)\/r(?:\s|$)/);
    expect(root).not.toContain('/r/*');
    expect(root).toContain('/join');
    expect(root).toContain('/llms.txt');
    // SPA fallback serves the public reply screen after login return.
    expect(caddy).toMatch(/try_files \{path\} \/index\.html/);
    // The web build uses /api so the same route maps to the server API under /api/r/*.
    expect(dockerfile).toContain('ARG VITE_API_URL=/api');
    expect(agents).toContain(
      "apiFetch<ReplyView>(replyRef ? `/r/${encodeURIComponent(replyRef)}` : '/r')",
    );
    expect(agents).toContain(
      "replyRef ? `/r/${encodeURIComponent(replyRef)}/prepare` : '/r/prepare'",
    );
    expect(agents).toContain(
      "replyRef ? `/r/${encodeURIComponent(replyRef)}/confirm` : '/r/confirm'",
    );
  });

  it('redacts logs and Referer before and after /api prefix stripping', () => {
    const matcher = lineStarting(caddy, '@sensitive_links path');
    for (const path of [
      '/join',
      '/join/*',
      '/llms.txt',
      '/r',
      '/r/*',
      '/api/join',
      '/api/join/*',
      '/api/llms.txt',
      '/api/r',
      '/api/r/*',
      '/sign-in',
      '/sign-in/*',
      '/api/auth/reply-intent',
    ]) {
      expect(matcher).toContain(path);
    }
    expect(caddy).toContain('log_skip @sensitive_links');
    expect(caddy).toContain('header @sensitive_links Referrer-Policy "no-referrer"');
    // The global header block must not overwrite the sensitive-path Referrer-Policy.
    const globalHeader = caddy.slice(caddy.lastIndexOf('\theader {'));
    expect(globalHeader).not.toContain('Referrer-Policy');
  });

  it('060 protects both entry points independently of the web image version', () => {
    const compose = readFileSync(join(ROOT, 'deploy/compose.yaml'), 'utf8');
    expect(compose).toContain('./Caddyfile:/etc/caddy/Caddyfile:ro');
    const guard = caddy.slice(caddy.indexOf('@legacy_cancel {'), caddy.indexOf('@api {'));
    expect(guard).toContain('method DELETE');
    expect(guard).toContain('/pair/links/current ');
    expect(guard).toContain('/api/pair/links/current ');
    expect(guard).toContain('rewrite * /pair/links/current/retired');
    expect(guard).toContain('handle_response @unsupported');
    expect(guard).toContain('410');
    expect(lineStarting(caddy, '@sensitive_links path')).toContain(
      '/pair/links/* /api/pair/links/*',
    );
  });

  it('strips client-supplied coarse network headers at the first hop', () => {
    for (const header of [
      '-X-Join-Asn',
      '-X-Join-Country',
      '-X-Join-Region',
      '-CF-IPCountry',
      '-CF-ASN',
      '-X-Asn',
      '-X-Country',
      '-X-Region',
    ]) {
      expect(caddy).toContain(`request_header ${header}`);
    }
    // API prefix is stripped only for /api/*, including /api/r and /api/join.
    expect(caddy).toMatch(
      /@api \{[\s\S]*path \/api\/\*[\s\S]*uri strip_prefix \/api[\s\S]*reverse_proxy server:3000/,
    );
  });
});

describe('staging deploy script resilience', () => {
  it('validates shell syntax and keeps check.sh portable to bash 3', () => {
    for (const script of ['deploy/staging-ssm.sh', 'deploy/check.sh', 'deploy/setup-logs.sh']) {
      execFileSync('bash', ['-n', join(ROOT, script)], { stdio: 'pipe' });
    }
    expect(check).not.toContain('${ref,,}');
  });

  it('identifies the /hello document by its own script and signup form, not its headline', () => {
    const probe = lineStarting(check, '[[ "$hello"');
    const inspect = (html: string) =>
      execFileSync('bash', ['-c', `ok() { echo ok; }; bad() { echo bad; }; ${probe}`], {
        env: { ...process.env, hello: html },
        encoding: 'utf8',
      }).trim();

    expect(inspect(hello)).toBe('ok');
    expect(inspect(hello.replace(/<h1[^>]*>[\s\S]*?<\/h1>/, '<h1>새 제목</h1>'))).toBe('ok');
    expect(inspect(readFileSync(join(ROOT, 'apps/web/index.html'), 'utf8'))).toBe('bad');
    expect(inspect('')).toBe('bad');
    expect(inspect('<script src="/hello/assets/hello.js"></script><div id="root"></div>')).toBe(
      'bad',
    );
    expect(inspect(hello.replace('/hello/assets/hello.js', '/assets/app.js'))).toBe('bad');
    expect(inspect(hello.replace(/<form[^>]*>[\s\S]*?<\/form>/, '<form id="signup"></form>'))).toBe(
      'bad',
    );
    expect(check).not.toContain('각자 쓰던 AI와');
    expect(check).not.toContain('각자의 AI 비서를 데려오세요');
  });

  it('starts or verifies the journald socket before recreating containers', () => {
    expect(staging).toContain('/run/systemd/journal.dadeul/dev-log');
    expect(staging).toContain('systemctl start systemd-journald@dadeul.socket');
    expect(staging).toContain('deploy/setup-logs.sh');
    expect(staging.indexOf('systemd-journald@dadeul.socket')).toBeLessThan(
      staging.indexOf('docker compose build server hello web'),
    );
  });

  it('prunes Docker build cache and dangling images without pruning containers or volumes', () => {
    expect(staging).toContain('docker builder prune -af');
    expect(staging).toContain('docker image prune -f');
    expect(staging).not.toMatch(/docker\s+container\s+prune/);
    expect(staging).not.toContain('volume prune');
    expect(staging).toContain('trap cleanup_build_cache EXIT');
    expect(staging.indexOf('cleanup_build_cache')).toBeLessThan(
      staging.indexOf('docker compose build server hello web'),
    );
    expect(dockerfile).toContain(
      'pnpm turbo run build --filter=@dadeul/server --filter=@dadeul/web --concurrency=1',
    );
  });
});

describe('home screen launch (spec 048 US1)', () => {
  it('opens the installed web app in standalone mode', () => {
    const manifest = JSON.parse(
      readFileSync(join(ROOT, 'apps/web/public/manifest.webmanifest'), 'utf8'),
    );
    expect(manifest.display).toBe('standalone');
  });

  it('revalidates SPA HTML and the manifest while retaining immutable assets', () => {
    const spa = caddy.slice(caddy.indexOf('try_files {path} /index.html'));
    expect(spa).toMatch(
      /header \{\s+Cache-Control "no-cache"\s+match header Content-Type text\/html\*\s+\}/,
    );
    expect(spa).toContain('header /manifest.webmanifest Cache-Control "no-cache"');
    expect(spa).toContain('header @assets Cache-Control "public, max-age=31536000, immutable"');
  });
});
