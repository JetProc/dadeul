import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './http';

/**
 * What the consent page shows for an agent's authorization request (spec 013 US1.3, FR-004a;
 * 022 US4.1–4.2). Names only the provider's display name, never the client's.
 */
export interface ConsentDetails {
  /** "<표시 이름> 계정에 Claude를 연결합니다". */
  title: string;
  provider: string;
  provider_name: string;
  account: { display_name: string | null; masked_email: string | null };
  replace_notice: string | null;
  /** Why approving would be refused, e.g. another provider is already connected (022 US1.3). */
  blocked: string | null;
  replace_id?: string;
  scopes: { scope: string; label: string }[];
}

/** One of the owner's connections (spec 013 US3.1, 022 US4.3). */
export interface AgentConnection {
  profile?: import('@dadeul/room-protocol').AiProfile;
  id: string;
  provider: string;
  provider_name: string;
  scopes: { scope: string; label: string }[];
  /** `pairing_code` for a connection made by copying the connect sentence (spec 023). */
  transport?: string;
  provider_verified?: boolean;
  created_at: string;
  last_used_at: string | null;
}

/** Choices and addresses for the "내 AI 연결" screen (spec 023 FR-001). */
export interface ConnectOptions {
  assistants: { id: string; name: string }[];
  mcp_url: string;
  connect_url: string;
}

/** A fresh one-time code (spec 023 FR-010). */
export interface IssuedCode {
  code: string;
  expires_at: string;
  connect_url: string;
  provider: string;
  provider_name: string;
}

/** A fresh one-time /j/ link (spec 035 FR-001). */
export interface IssuedLink {
  request_id: string;
  link: string;
  sentence: string;
  expires_at: string;
}

/** The owner's active link or pending request (spec 035 FR-002/003). */
export interface CurrentLink {
  request_id: string;
  status: 'issued' | 'pending' | 'approved';
  expires_at: string;
  link?: string;
  sentence?: string;
  phrase?: string;
  provider?: string;
  provider_name?: string;
  provider_verified?: boolean;
  confirmation?: string;
  capabilities?: string;
  existing_connection: {
    id: string;
    provider: string;
    provider_name: string;
  } | null;
  warning?: string;
}

export function fetchConsentDetails(search: string): Promise<ConsentDetails> {
  return apiFetch<ConsentDetails>(`/oauth/authorize/request?${search}`);
}

/** Send the owner's answer; resolves with where the browser goes next (back to the agent). */
export async function decideConsent(
  search: string,
  approve: boolean,
  replaceId?: string,
): Promise<string> {
  const res = await apiFetch<{ redirect_to: string }>('/oauth/authorize/decision', {
    method: 'POST',
    body: { request: search, approve, replace_id: replaceId },
  });
  return res.redirect_to;
}

export const agentConnectionsKey = ['agent-connections'] as const;

export function useConsentDetails(search: string) {
  return useQuery({
    queryKey: ['oauth', 'consent', search],
    queryFn: () => fetchConsentDetails(search),
    retry: false,
  });
}

export function useAgentConnections({
  refetchInterval = false,
  enabled = true,
  ownerId,
}: {
  refetchInterval?: number | false;
  enabled?: boolean;
  ownerId?: string;
} = {}) {
  return useQuery({
    queryKey: ownerId ? [...agentConnectionsKey, ownerId] : agentConnectionsKey,
    refetchInterval,
    enabled,
    queryFn: () => apiFetch<AgentConnection[]>('/agent-connections'),
  });
}

export function useDisconnectAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<void>(`/agent-connections/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentConnectionsKey });
      void queryClient.invalidateQueries({ queryKey: ['pair', 'links', 'current'] });
    },
  });
}

export const currentLinkKey = ['pair', 'links', 'current'] as const;

export function issueLink(): Promise<IssuedLink> {
  return apiFetch<IssuedLink>('/pair/links', { method: 'POST' });
}

export function fetchCurrentLink(): Promise<CurrentLink | null> {
  return apiFetch<CurrentLink | null>('/pair/links/current');
}

export function useCurrentLink({
  refetchInterval = false,
}: {
  refetchInterval?:
    | number
    | false
    | ((q: { state: { data?: CurrentLink | null } }) => number | false);
} = {}) {
  return useQuery({
    queryKey: currentLinkKey,
    queryFn: fetchCurrentLink,
    refetchInterval: refetchInterval as never,
    retry: false,
  });
}

export function decideLink(
  requestId: string,
  approve: boolean,
): Promise<CurrentLink | { status: 'rejected' }> {
  return apiFetch(`/pair/links/${encodeURIComponent(requestId)}/decision`, {
    method: 'POST',
    body: { approve },
  });
}

export function cancelLink(): Promise<void> {
  return apiFetch<void>('/pair/links/current', { method: 'DELETE' });
}

export function useConnectOptions() {
  return useQuery({
    queryKey: ['pair', 'options'],
    queryFn: () => apiFetch<ConnectOptions>('/pair/options'),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function issueCode(provider: string, replaceId?: string): Promise<IssuedCode> {
  return apiFetch<IssuedCode>('/pair/codes', {
    method: 'POST',
    body: { provider, replace_id: replaceId },
  });
}
