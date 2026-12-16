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
  scopes: { scope: string; label: string }[];
}

/** One of the owner's connections (spec 013 US3.1, 022 US4.3). */
export interface AgentConnection {
  id: string;
  provider: string;
  provider_name: string;
  scopes: { scope: string; label: string }[];
  created_at: string;
  last_used_at: string | null;
}

export function fetchConsentDetails(search: string): Promise<ConsentDetails> {
  return apiFetch<ConsentDetails>(`/oauth/authorize/request?${search}`);
}

/** Send the owner's answer; resolves with where the browser goes next (back to the agent). */
export async function decideConsent(search: string, approve: boolean): Promise<string> {
  const res = await apiFetch<{ redirect_to: string }>('/oauth/authorize/decision', {
    method: 'POST',
    body: { request: search, approve },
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

export function useAgentConnections() {
  return useQuery({
    queryKey: agentConnectionsKey,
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: agentConnectionsKey }),
  });
}
