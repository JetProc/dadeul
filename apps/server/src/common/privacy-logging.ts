import type { NextFunction, Request, Response } from 'express';

const SENSITIVE_PATHS = [
  '/join',
  '/join/',
  '/r/',
  '/r',
  '/llms.txt',
  '/sign-in',
  '/auth/reply-intent',
  '/invite',
  '/api/invite',
];

export function isSensitiveLinkPath(path: string): boolean {
  return SENSITIVE_PATHS.some(
    (prefix) => path === prefix || path.startsWith(prefix) || path.startsWith(`${prefix}/`),
  );
}

/**
 * Spec 035 FR-015: strip query strings, path secrets and Referer for `/join`, `/join/summary`
 * and `/r/*` before any logging/error collection sees them. The handler still receives the real
 * request; only `logPath` and headers visible to logging are sanitized.
 */
export function redactSensitiveUrl(raw: string): string {
  const withoutQuery = raw.split('?')[0] ?? '';
  const pathOnly = withoutQuery.split('#')[0] ?? '';
  if (pathOnly === '/join' || pathOnly.startsWith('/join/')) return pathOnly;
  if (pathOnly === '/r' || pathOnly.startsWith('/r/')) {
    const rest = pathOnly.slice(3);
    return rest
      ? `/r/[redacted]${rest.includes('/') ? `/${rest.split('/').slice(1).join('/')}` : ''}`
      : '/r';
  }
  if (pathOnly === '/llms.txt') return '/llms.txt';
  if (pathOnly === '/sign-in' || pathOnly.startsWith('/sign-in/')) return pathOnly;
  if (pathOnly === '/auth/reply-intent') return pathOnly;
  if (pathOnly === '/invite' || pathOnly.startsWith('/invite/')) return '/invite/[redacted]';
  if (pathOnly === '/api/invite' || pathOnly.startsWith('/api/invite/'))
    return '/api/invite/[redacted]';
  if (pathOnly.startsWith('/pair/links/')) return '/pair/links/[redacted]';
  return pathOnly;
}

/** Keep query strings and Referer out of request logs and error collection. */
export function installPrivacyLogging(req: Request, _res: Response, next: NextFunction): void {
  const rawUrl = req.originalUrl ?? req.url ?? '';
  const pathOnly = rawUrl.split('?')[0] ?? rawUrl;
  if (isSensitiveLinkPath(pathOnly) || pathOnly.startsWith('/pair/links')) {
    delete req.headers.referer;
    delete req.headers.referrer;
  }
  (req as Request & { logPath?: string }).logPath = redactSensitiveUrl(rawUrl);
  next();
}
