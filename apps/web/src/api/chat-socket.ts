import { io, type Socket } from 'socket.io-client';
import { API_URL, getSessionToken } from './http';

let socket: Socket | null = null;

function createSocket(autoConnect: boolean): Socket {
  return io(API_URL, {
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
  socket ??= createSocket(true);
  return socket;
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
  if (target && target !== socket) {
    target.close();
    return;
  }
  socket?.close();
  socket = null;
}
