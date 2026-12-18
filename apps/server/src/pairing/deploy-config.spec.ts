import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../../../..');
const caddy = readFileSync(join(ROOT, 'deploy/Caddyfile'), 'utf8');
const dockerfile = readFileSync(join(ROOT, 'deploy/Dockerfile'), 'utf8');
const agents = readFileSync(join(ROOT, 'apps/web/src/api/agents.ts'), 'utf8');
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
