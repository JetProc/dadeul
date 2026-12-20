/** Accept only same-origin absolute paths for post-connect/post-login return targets. */
export function safeNextPath(raw: string | null | undefined): string | null {
  if (!raw?.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return null;
  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

export function invitePath(code: string, options: { resume?: boolean } = {}): string {
  return `/invite/${encodeURIComponent(code)}${options.resume ? '?resume=1' : ''}`;
}

export function connectPathWithNext(next: string): string {
  return `/settings/agents/connect?next=${encodeURIComponent(next)}`;
}
