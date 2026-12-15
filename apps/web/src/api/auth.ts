import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { bridge } from '../lib/bridge';
import { closeChatSocket } from './chat-socket';
import { ApiError, apiFetch, setSessionToken } from './http';

/** The signed-in user (`GET /auth/me`). */
export interface Me {
  id: string;
  /** Null until the user picks a name after their first sign-in. */
  displayName: string | null;
  email: string | null;
}

interface SignInResponse {
  user: Me;
  created: boolean;
  token?: string;
}

export const meQueryKey = ['auth', 'me'] as const;

/** Current user, or null when signed out. */
export async function fetchMe(): Promise<Me | null> {
  try {
    return await apiFetch<Me>('/auth/me');
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export function startEmailSignIn(email: string): Promise<void> {
  return apiFetch('/auth/email/start', { method: 'POST', body: { email } });
}

/**
 * Check the emailed code. Browsers get an HttpOnly cookie; the native shell asks for a bearer
 * token and keeps it in secure storage.
 */
export async function verifyEmailCode(email: string, code: string): Promise<SignInResponse> {
  const delivery = bridge.isNative ? 'token' : 'cookie';
  const res = await apiFetch<SignInResponse>('/auth/email/verify', {
    method: 'POST',
    body: { email, code, delivery },
  });
  if (res.token) await setSessionToken(res.token);
  return res;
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

export function useStartEmailSignIn() {
  return useMutation({ mutationFn: startEmailSignIn });
}

export function useVerifyEmailCode() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ email, code }: { email: string; code: string }) => verifyEmailCode(email, code),
    onSuccess: (res) => queryClient.setQueryData(meQueryKey, res.user),
  });
}

export function useUpdateDisplayName() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateDisplayName,
    onSuccess: (me) => queryClient.setQueryData(meQueryKey, me),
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
