import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './http';

/** What the consent page shows for an agent's authorization request (spec 013 US1.3). */
export interface ConsentDetails {
  client_name: string;
  registration: 'cimd' | 'dcr';
  redirect_host: string;
  scopes: { scope: string; label: string }[];
}

/** One of the owner's agent connections (spec 013 US3.1). */
export interface AgentConnection {
  id: string;
  client_name: string;
  registration: 'cimd' | 'dcr';
  redirect_hosts: string[];
  scopes: { scope: string; label: string }[];
  created_at: string;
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
