const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * A redirect URI agents may register: HTTPS, or plain HTTP only on a loopback host (native and
 * CLI clients). No fragments, no credentials. Compared exactly at authorization time.
 */
export function isAllowedRedirectUri(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
}

/** Poppy §4.1 allows same-domain HTTPS and the native-app IP loopback form. */
export function isPoppyRedirectUri(value: string, clientId: string): boolean {
  if (!isAllowedRedirectUri(value) || /[#\\\s]/.test(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:'
    ? /^https:\/\/[^/?]/i.test(value) && url.hostname === new URL(clientId).hostname
    : isIpLoopbackRedirect(value);
}

function isIpLoopbackRedirect(value: string): boolean {
  return /^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::[0-9]+)?\//.test(value);
}

/** RFC 8252 changes only the port, preserving exact path and query comparison. */
export function matchesPoppyRedirect(requested: string, registered: string): boolean {
  if (requested === registered) return true;
  if (!isIpLoopbackRedirect(requested) || !isIpLoopbackRedirect(registered)) return false;
  const withoutPort = (uri: string) => uri.replace(/^(http:\/\/[^/]+?):[0-9]+\//, '$1/');
  return withoutPort(requested) === withoutPort(registered);
}
