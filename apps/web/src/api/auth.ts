import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { closeChatSocket } from './chat-socket';
import { ApiError, apiFetch, setCsrfToken, setSessionToken } from './http';

/** The signed-in user (`GET /auth/me`). */
export interface AiGate {
  connected: boolean;
  activeGrantCount: number;
}

export interface Me {
  id: string;
  /** Null until the user picks a name after their first sign-in. */
  displayName: string | null;
  photoId?: string;
  /** Felt avatar color (1–8); absent until the user picks one. */
  avatarColor?: number;
  email: string | null;
  csrf_token?: string;
  /** Canonical personal AI connection state (spec 046 FR-001). */
  aiGate?: AiGate;
  /** Server-verified 044 designated review room IDs; empty for ordinary sessions. */
  reviewExemptRoomIds?: string[];
}

export type SocialProvider = 'kakao' | 'google';
type PublicOptions = { providers: SocialProvider[]; migration: boolean };

export function usePublicAuthOptions(enabled = true) {
  return useQuery({
    queryKey: ['auth', 'public-options'],
    queryFn: () => apiFetch<PublicOptions>('/auth/public-options'),
    enabled,
  });
}

export async function startSocial(
  provider: SocialProvider,
  purpose: 'start' | 'link' | 'migrate',
  body: { next?: string; handoff?: string } = {},
): Promise<void> {
  const { url } = await apiFetch<{ url: string }>(`/auth/${provider}/${purpose}`, {
    method: 'POST',
    body,
  });
  window.location.assign(url);
}

export function startEmailMigration(email: string): Promise<void> {
  return apiFetch('/auth/migration/email/start', { method: 'POST', body: { email } });
}

export function verifyEmailMigration(email: string, code: string): Promise<void> {
  return apiFetch('/auth/migration/email/verify', { method: 'POST', body: { email, code } });
}

export const meQueryKey = ['auth', 'me'] as const;

/** Current user, or null when signed out. */
export async function fetchMe(): Promise<Me | null> {
  try {
    const me = await apiFetch<Me>('/auth/me');
    if (me.csrf_token) setCsrfToken(me.csrf_token);
    return me;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export function updateDisplayName(displayName: string): Promise<Me> {
  return apiFetch<Me>('/auth/me', { method: 'PATCH', body: { displayName } });
}

export async function signOut(): Promise<void> {
  await endSession();
  closeChatSocket();
}

async function endSession(): Promise<void> {
  try {
    await apiFetch('/auth/sign-out', { method: 'POST' });
  } catch (error) {
    // A retry after a lost response may find that the session is already gone.
    if (!(error instanceof ApiError && error.status === 401)) throw error;
  }
  await setSessionToken(null);
}

export function useMe() {
  return useQuery({ queryKey: meQueryKey, queryFn: fetchMe, staleTime: 5 * 60_000 });
}

export function useUpdateDisplayName() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateDisplayName,
    onSuccess: (me) => queryClient.setQueryData(meQueryKey, me),
  });
}

export function updateProfile(body: { displayName?: string; avatarColor?: number }): Promise<Me> {
  return apiFetch<Me>('/auth/me', { method: 'PATCH', body });
}

/** Saves name and/or felt color, then refreshes rooms so members see the new avatar. */
export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateProfile,
    onSuccess: (me) => {
      queryClient.setQueryData(meQueryKey, me);
      void queryClient.invalidateQueries({ queryKey: ['chat'] });
    },
  });
}

export function useSignOut() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: signOut,
    onSuccess: () => {
      queryClient.clear();
      queryClient.setQueryData(meQueryKey, null);
    },
  });
}
