import {
  DEFAULT_PROVIDERS,
  detectProvider,
  providerConfig,
  providerDisplayName,
} from './providers.js';

const client = (clientId: string, name: string, redirectUris: string[]) => ({
  clientId,
  name,
  redirectUris,
});

describe('provider detection (spec 022 FR-001, FR-002)', () => {
  const saved = process.env.AGENT_PROVIDERS;
  afterEach(() => {
    if (saved === undefined) delete process.env.AGENT_PROVIDERS;
    else process.env.AGENT_PROVIDERS = saved;
  });

  it('groups Claude on the web, the apps, Duet and Claude Code under claude by default', () => {
    const cases = [
      client('https://claude.ai/oauth/mcp-oauth-client-metadata', 'Claude', [
        'https://claude.ai/api/mcp/auth_callback',
      ]),
      client('dcr_1', 'Connector', ['https://claude.com/api/mcp/auth_callback']),
      client('dcr_2', 'Duet', ['http://localhost:1234/cb']),
      client('dcr_3', 'claude code (dadeul)', ['http://127.0.0.1:5555/callback']),
    ];
    for (const c of cases) expect(detectProvider(c, DEFAULT_PROVIDERS), c.name).toBe('claude');
  });

  it('refuses clients it cannot tell, including loopback-only clients with other names', () => {
    expect(
      detectProvider(
        client('dcr_x', 'Some agent', ['https://agent.example/cb']),
        DEFAULT_PROVIDERS,
      ),
    ).toBeNull();
    expect(
      detectProvider(client('dcr_y', 'tool', ['http://localhost:1/cb']), DEFAULT_PROVIDERS),
    ).toBeNull();
    // A redirect outside the allow list next to a Claude one does not count as Claude.
    expect(
      detectProvider(
        client('dcr_z', 'tool', ['https://claude.ai/cb', 'https://evil.example/cb']),
        DEFAULT_PROVIDERS,
      ),
    ).toBeNull();
  });

  it('refuses a client that matches two providers', () => {
    const config = {
      claude: { client_id_hosts: [], redirect_hosts: [], client_name_prefixes: ['Claude'] },
      chatgpt: { client_id_hosts: [], redirect_hosts: [], client_name_prefixes: ['Claude GPT'] },
    };
    expect(detectProvider(client('dcr', 'Claude GPT', []), config)).toBeNull();
  });

  it('reads the allow list from AGENT_PROVIDERS and rejects a malformed one', () => {
    process.env.AGENT_PROVIDERS = JSON.stringify({
      chatgpt: { redirect_hosts: ['chatgpt.com'] },
    });
    expect(providerConfig()).toEqual({
      chatgpt: { client_id_hosts: [], redirect_hosts: ['chatgpt.com'], client_name_prefixes: [] },
    });
    expect(detectProvider(client('dcr', 'x', ['https://chatgpt.com/cb']))).toBe('chatgpt');
    expect(detectProvider(client('dcr', 'Claude', ['https://claude.ai/cb']))).toBeNull();
    process.env.AGENT_PROVIDERS = JSON.stringify({ ChatGPT: {} });
    expect(() => providerConfig()).toThrow();
    delete process.env.AGENT_PROVIDERS;
    expect(providerConfig()).toBe(DEFAULT_PROVIDERS);
  });

  it('names providers by display name only (FR-006)', () => {
    delete process.env.AGENT_PROVIDERS;
    expect(providerDisplayName('claude')).toBe('Claude');
    expect(providerDisplayName('chatgpt')).toBe('ChatGPT');
    expect(providerDisplayName('gemini')).toBe('Gemini');
  });
});
