/** Paths that stay reachable even while the personal AI onboarding gate is closed (FR-016). */
export const AI_GATE_ALLOWLIST = [
  '/hello',
  '/privacy',
  '/terms',
  '/support',
  '/sign-in',
  '/account-migration',
  '/sign-out',
  '/settings/account',
  '/settings/agents',
  '/connect-agent',
  '/mcp',
  '/join',
  '/pair',
  '/r',
  '/invite',
  '/connect.md',
  '/llms.txt',
] as const;

export const AI_GATE_ALLOWLIST_PREFIXES = [
  '/hello/',
  '/api/auth/',
  '/settings/agents/',
  '/api/agent-connections/',
  '/oauth/',
  '/.well-known/',
  '/agent/',
  '/join/',
  '/pair/',
  '/api/pair/',
  '/r/',
  '/api/r/',
  '/api/socket.io',
  '/invite/',
  '/api/invite/',
] as const;

/** The onboarding destination (FR-015). */
export const AI_GATE_ONBOARDING_PATH = '/settings/agents/connect';

export function isAiGateAllowedPath(pathname: string): boolean {
  if ((AI_GATE_ALLOWLIST as readonly string[]).includes(pathname)) return true;
  return AI_GATE_ALLOWLIST_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix),
  );
}

export const isAiGateAllowed = isAiGateAllowedPath;
