import { io, type Socket } from 'socket.io-client';
import { notifyAiConnectionChanged } from './ai-events';
import { API_URL, getSessionToken } from './http';

let socket: Socket | null = null;

interface SharedChatSocketState {
  socket: Socket;
  refs: number;
  readyCount: number;
  readyListeners: Set<(readyCount: number) => void>;
}

let sharedSocket: SharedChatSocketState | null = null;

/**
 * socket.io reads a URL path as a namespace, so a same-origin path prefix such as `/api` (the
 * staging reverse proxy) becomes the transport `path` instead: `/api/socket.io`.
 */
export function socketTarget(apiUrl: string): { url: string | undefined; path?: string } {
  if (apiUrl.startsWith('/'))
    return { url: undefined, path: `${apiUrl.replace(/\/$/, '')}/socket.io` };
  return { url: apiUrl };
}

function createSocket(autoConnect: boolean): Socket {
  const { url, path } = socketTarget(API_URL);
  return io(url, {
    ...(path ? { path } : {}),
    autoConnect,
    transports: ['websocket'],
    withCredentials: true,
    auth: (cb) => {
      getSessionToken().then(
        (token) => cb(token ? { token } : {}),
        () => cb({}),
      );
    },
  });
}

/**
 * The app's single chat connection, opened on first use. Browsers authenticate with the session
 * cookie (`withCredentials`); the native shell sends its bearer token as `auth.token`.
 * socket.io reconnects on its own; the token is read again on every attempt.
 */
export function getChatSocket(): Socket {
  const shared = ensureSharedSocket();
  shared.socket.connect();
  return shared.socket;
}

function ensureSharedSocket(): SharedChatSocketState {
  if (sharedSocket) return sharedSocket;
  const next = createSocket(false);
  const state: SharedChatSocketState = {
    socket: next,
    refs: 0,
    readyCount: 0,
    readyListeners: new Set(),
  };
  next.on('ready', () => {
    state.readyCount += 1;
    if (state.readyCount > 1) notifyAiConnectionChanged({ reconnect: true });
    for (const listener of [...state.readyListeners]) listener(state.readyCount);
  });
  next.on('ai.connection.changed', (payload: unknown) => {
    notifyAiConnectionChanged(payload);
  });
  sharedSocket = state;
  return state;
}

export interface AcquiredChatSocket {
  readonly socket: Socket;
  getReadyCount(): number;
  subscribeReady(listener: (readyCount: number) => void): () => void;
  release(): void;
}

/**
 * One shared authenticated chat socket for the app shell, the onboarding/connection screens and
 * the room layout. Reference-counted so leaving a room keeps the account-level subscription and
 * signing out closes it. The shared socket forwards `ai.connection.changed` and reconnect-ready
 * notices through the module event bus.
 */
export function acquireChatSocket(): AcquiredChatSocket {
  const state = ensureSharedSocket();
  state.refs += 1;
  let released = false;
  return {
    socket: state.socket,
    getReadyCount: () => state.readyCount,
    subscribeReady(listener) {
      state.readyListeners.add(listener);
      return () => state.readyListeners.delete(listener);
    },
    release() {
      if (released) return;
      released = true;
      state.refs = Math.max(0, state.refs - 1);
      if (state.refs === 0 && sharedSocket === state) {
        sharedSocket = null;
        state.readyListeners.clear();
        state.socket.close();
      }
    },
  };
}

/**
 * A fresh, not yet connected chat connection for a new session, replacing any earlier one.
 * Register listeners first, then call `connect()`, so the server's one-time `ready` is not missed.
 */
export function openChatSocket(): Socket {
  closeChatSocket();
  socket = createSocket(false);
  return socket;
}

/** Close the connection, e.g. after signing out. The next `getChatSocket()` opens a new one. */
export function closeChatSocket(target?: Socket): void {
  if (target) {
    if (sharedSocket?.socket === target) {
      const state = sharedSocket;
      sharedSocket = null;
      state.refs = 0;
      state.readyListeners.clear();
      target.close();
      return;
    }
    if (target !== socket) {
      target.close();
      return;
    }
    target.close();
    socket = null;
    return;
  }
  if (sharedSocket) {
    const state = sharedSocket;
    sharedSocket = null;
    state.refs = 0;
    state.readyListeners.clear();
    state.socket.close();
  }
  socket?.close();
  socket = null;
}
