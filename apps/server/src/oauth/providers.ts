import { z } from 'zod';
import type { OAuthClient } from '../generated/prisma/client.js';
import { isCimdClientId } from './cimd-fetcher.js';

/**
 * AI assistant providers (spec 022 FR-001, FR-002, FR-006). A provider is the user's assistant
 * account (`claude`, `chatgpt`, `gemini`, ...), not the product or client used to reach it: Claude
 * on the web, the desktop and mobile apps and Claude Code are all `claude`. Users only ever see
 * the provider's display name (FR-011); client names stay on the server.
 */

/** Display names the server owns (FR-006). Unknown ids are shown as configured or as the id. */
export const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  gemini: 'Gemini',
  // Spec 023 FR-001 and spec 035: assistants connected by prompt/link.
  pickle: '피클',
  keyring: '키링',
  dots: '닷츠',
  muse: '뮤즈',
  duet: '듀엣',
  spark: '스파크',
  other: '다른 AI 비서',
};

const ProviderRule = z.object({
  display_name: z.string().min(1).max(40).optional(),
  /** Hosts of a CIMD client id URL, e.g. `claude.ai`. */
  client_id_hosts: z.array(z.string().min(1)).default([]),
  /** Hosts every non-loopback redirect URI of the client must use, e.g. `claude.ai`. */
  redirect_hosts: z.array(z.string().min(1)).default([]),
  /** Case-insensitive prefixes of the registered client name, e.g. `Claude`. */
  client_name_prefixes: z.array(z.string().min(1)).default([]),
});

/** `AGENT_PROVIDERS`: provider id (lowercase) → rule. Replaces the default allow list. */
const ProviderConfig = z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/), ProviderRule);
export type ProviderConfig = z.infer<typeof ProviderConfig>;

/** Only Claude is allowed unless the server is configured otherwise (FR-002). */
export const DEFAULT_PROVIDERS: ProviderConfig = {
  claude: {
    client_id_hosts: ['claude.ai', 'claude.com'],
    redirect_hosts: ['claude.ai', 'claude.com'],
    client_name_prefixes: ['Claude', 'Duet'],
  },
};

/** The allow list from `AGENT_PROVIDERS`, read on each call; the default when unset. */
export function providerConfig(): ProviderConfig {
  const raw = process.env.AGENT_PROVIDERS;
  if (!raw?.trim()) return DEFAULT_PROVIDERS;
  // A broken setting must not silently allow every client: fail at use.
  return ProviderConfig.parse(JSON.parse(raw));
}

export function providerDisplayName(provider: string): string {
  return providerConfig()[provider]?.display_name ?? PROVIDER_DISPLAY_NAMES[provider] ?? provider;
}

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

function matches(
  client: Pick<OAuthClient, 'clientId' | 'name' | 'redirectUris'>,
  rule: ProviderRule,
) {
  const host = (url: string) => {
    try {
      return new URL(url).hostname;
    } catch {
      return null;
    }
  };
  if (isCimdClientId(client.clientId)) {
    const h = host(client.clientId);
    if (h && rule.client_id_hosts.includes(h)) return true;
  }
  const remote = client.redirectUris.map(host).filter((h) => h === null || !isLoopback(h));
  if (
    remote.length > 0 &&
    rule.redirect_hosts.length > 0 &&
    remote.every((h) => h !== null && rule.redirect_hosts.includes(h))
  )
    return true;
  const name = client.name.toLowerCase();
  return rule.client_name_prefixes.some((p) => name.startsWith(p.toLowerCase()));
}
type ProviderRule = z.infer<typeof ProviderRule>;

/**
 * The provider of an OAuth client from its registration (CIMD URL or DCR metadata) and the allow
 * list, or null when no provider or more than one matches (FR-002: such approvals are refused).
 */
export function detectProvider(
  client: Pick<OAuthClient, 'clientId' | 'name' | 'redirectUris'>,
  config: ProviderConfig = providerConfig(),
): string | null {
  const found = Object.entries(config)
    .filter(([, rule]) => matches(client, rule))
    .map(([id]) => id);
  return found.length === 1 ? (found[0] as string) : null;
}

/** Only the operator-configured callback can omit the MCP resource (013 FR-004a/b). */
export function isChatGptDirectoryCallback(client: OAuthClient, redirectUri: string): boolean {
  return (
    client.kind === 'dcr' &&
    redirectUri === process.env.CHATGPT_DIRECTORY_CALLBACK &&
    /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(redirectUri) &&
    client.redirectUris.includes(redirectUri) &&
    detectProvider(client) === 'chatgpt'
  );
}
