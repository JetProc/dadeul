import { createContext, useContext } from 'react';

/**
 * After the chat connection stopped, the layout asks the server whether the session is still
 * valid. `ok`: still signed in, the user may reconnect. `failed`: could not tell; conversations
 * stay hidden until a retry succeeds. A 401 ends the session and returns to sign-in.
 */
export type SessionCheck = 'idle' | 'checking' | 'ok' | 'failed';

export interface SessionCheckValue {
  check: SessionCheck;
  retry: () => void;
}

export const SessionCheckContext = createContext<SessionCheckValue>({
  check: 'idle',
  retry: () => {},
});

export function useSessionCheck(): SessionCheckValue {
  return useContext(SessionCheckContext);
}
