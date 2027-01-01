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
  /** Canonical state from the server (spec 046 FR-001/FR-014). */
  active?: boolean;
  status?: 'active' | 'expired' | 'revoked';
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
export const currentLinkKey = ['pair', 'links', 'current'] as const;
export const currentLinkKeyFor = (ownerId?: string) => [...currentLinkKey, ownerId] as const;

export function useConsentDetails(search: string, enabled = true) {
  return useQuery({
    queryKey: ['oauth', 'consent', search],
    queryFn: () => fetchConsentDetails(search),
    enabled,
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
    queryFn: ({ signal }) => apiFetch<AgentConnection[]>('/agent-connections', { signal }),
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
      void queryClient.invalidateQueries({ queryKey: currentLinkKey });
      void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    },
  });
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

/** A fresh link prompt (spec 035 FR-001). */
export interface IssuedLink {
  request_id: string;
  /** Null for an account-level link with no room (spec 046 FR-009). */
  room_id: string | null;
  link: string;
  sentence: string;
  expires_at: string;
}

/** The owner's active link, pending request, read-only approval or finished state. */
export interface CurrentLink {
  request_id: string;
  room_id: string | null;
  room_name: string;
  status: 'issued' | 'full_pending' | 'full_approved' | 'read_only_approved' | 'locked' | 'revoked';
  expires_at: string;
  user_code: string;
  tier?: string;
  provider?: string;
  provider_name?: string;
  provider_verified?: boolean;
  confirmation?: string;
  capabilities?: string;
  include?: string[];
  read_only_expires_at?: string;
  existing_connection: {
    id: string;
    provider: string;
    provider_name: string;
  } | null;
  warning?: string;
  alert?: string;
  alert_kind?: 'link_locked' | 'anomaly_disconnected';
  // Present on some server/test responses so a reload can still show the sentence.
  link?: string;
  sentence?: string;
}

export interface ReadOnlyApproved {
  status: 'approved';
  room_name: string;
  user_code: string;
  summary_link: string;
  expires_at: string;
}

export interface ReplyView {
  room_name: string;
  max_chars: number;
  guide: string;
  expires_at: string;
}

export interface ReplyPrepared {
  preview: string;
  display_hash: string;
  confirm_nonce: string;
  expires_at: string;
}

export interface ReplyConfirmResult {
  status: 'posted' | 'held' | 'denied';
  message_id?: string;
  rule?: string;
  retry_after?: string;
  message?: string;
}

export function issueLink(roomId: string | null): Promise<IssuedLink> {
  return apiFetch<IssuedLink>('/pair/links', { method: 'POST', body: { room_id: roomId } });
}

/** Per-room explicit AI allow toggle (spec 046 FR-012). */
export interface RoomAiAccess {
  room_id: string;
  allowed: boolean;
  /** Questions up to this time stay closed to my AI (spec 063 FR-001). Null when never turned off. */
  questions_from?: string | null;
}

export function fetchRoomAiAccess(roomId: string): Promise<RoomAiAccess> {
  return apiFetch<RoomAiAccess>(`/rooms/${encodeURIComponent(roomId)}/ai-access`);
}

export function setRoomAiAccess(roomId: string, allowed: boolean): Promise<RoomAiAccess> {
  return apiFetch<RoomAiAccess>(`/rooms/${encodeURIComponent(roomId)}/ai-access`, {
    method: 'PUT',
    body: { allowed },
  });
}

export function roomAiAccessKey(roomId: string) {
  return ['room-ai-access', roomId] as const;
}

export function useRoomAiAccess(roomId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: roomAiAccessKey(roomId ?? ''),
    queryFn: () => fetchRoomAiAccess(roomId ?? ''),
    enabled: Boolean(roomId) && enabled,
    retry: false,
  });
}

export function useSetRoomAiAccess(roomId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (allowed: boolean) => setRoomAiAccess(roomId, allowed),
    onSuccess: (next) => {
      queryClient.setQueryData(roomAiAccessKey(roomId), next);
      void queryClient.invalidateQueries({ queryKey: roomAiAccessKey(roomId) });
    },
  });
}

export function fetchCurrentLink(signal?: AbortSignal): Promise<CurrentLink | null> {
  return apiFetch<CurrentLink | null>('/pair/links/current', { signal });
}

export function useCurrentLink({
  ownerId,
  verifyOwner,
  refetchInterval = false,
}: {
  ownerId?: string;
  verifyOwner: (signal: AbortSignal) => Promise<boolean>;
  refetchInterval?:
    | number
    | false
    | ((q: { state: { data?: CurrentLink | null } }) => number | false);
}) {
  return useQuery({
    queryKey: currentLinkKeyFor(ownerId),
    enabled: Boolean(ownerId),
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal, client, queryKey }) => {
      const previous = client.getQueryData<CurrentLink | null>(queryKey);
      const link = await fetchCurrentLink(signal).catch(async (error) => {
        if (previous) await verifyOwner(signal);
        throw error;
      });
      // Each scope starts with a verified account. Recheck when a later poll changes targets.
      if (
        previous !== undefined &&
        link?.request_id !== previous?.request_id &&
        !(await verifyOwner(signal))
      )
        return null;
      return link;
    },
    refetchInterval: refetchInterval as never,
    retry: false,
  });
}

export function decideLink(
  requestId: string,
  approve: boolean,
  userCode?: string,
): Promise<unknown> {
  return apiFetch(`/pair/links/${encodeURIComponent(requestId)}/decision`, {
    method: 'POST',
    body: { approve, ...(userCode !== undefined ? { user_code: userCode } : {}) },
  });
}

export function cancelLink(requestId: string, ownerId: string, csrfToken: string): Promise<void> {
  return apiFetch<void>(`/pair/links/${encodeURIComponent(requestId)}/cancel`, {
    method: 'POST',
    body: { expected_owner_id: ownerId },
    csrfToken,
  });
}

export function readOnlyDecision(
  requestId: string,
  approve: boolean,
  include?: string[],
  userCode?: string,
): Promise<ReadOnlyApproved | { status: 'rejected' }> {
  return apiFetch(`/pair/links/${encodeURIComponent(requestId)}/read-only`, {
    method: 'POST',
    body: {
      approve,
      ...(include !== undefined ? { include } : {}),
      ...(userCode !== undefined ? { user_code: userCode } : {}),
    },
  });
}

export function revokeReadOnly(requestId: string, csrfToken?: string): Promise<void> {
  return apiFetch<void>(`/pair/links/${encodeURIComponent(requestId)}/read-only`, {
    method: 'DELETE',
    csrfToken,
  });
}

/** Keep a signed-out reply reference server-side behind a short-lived opaque HttpOnly cookie. */
export function rememberReplyIntent(replyRef: string): Promise<void> {
  return apiFetch<void>('/auth/reply-intent', {
    method: 'POST',
    body: { reply_ref: replyRef },
  });
}

export function fetchReplyView(replyRef?: string): Promise<ReplyView> {
  return apiFetch<ReplyView>(replyRef ? `/r/${encodeURIComponent(replyRef)}` : '/r');
}

export function prepareReply(replyRef: string | undefined, draft: string): Promise<ReplyPrepared> {
  return apiFetch<ReplyPrepared>(
    replyRef ? `/r/${encodeURIComponent(replyRef)}/prepare` : '/r/prepare',
    {
      method: 'POST',
      body: { draft },
    },
  );
}

export function confirmReply(
  replyRef: string | undefined,
  draft: string,
  displayHash: string,
  confirmNonce: string,
): Promise<ReplyConfirmResult> {
  return apiFetch<ReplyConfirmResult>(
    replyRef ? `/r/${encodeURIComponent(replyRef)}/confirm` : '/r/confirm',
    {
      method: 'POST',
      body: { draft, display_hash: displayHash, confirm_nonce: confirmNonce },
    },
  );
}

/** The owner's rooms for picking the link room when opened from settings. */
export function useRoomsForConnect(ownerId?: string) {
  return useQuery({
    queryKey: ['rooms', 'connect', ownerId],
    enabled: Boolean(ownerId),
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => apiFetch<{ id: string; name: string }[]>('/rooms', { signal }),
  });
}
