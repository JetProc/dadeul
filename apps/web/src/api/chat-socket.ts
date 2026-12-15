import { io, type Socket } from 'socket.io-client';
import { API_URL, getSessionToken } from './http';

let socket: Socket | null = null;

/**
 * The app's single chat connection, opened on first use. Browsers authenticate with the session
 * cookie (`withCredentials`); the native shell sends its bearer token as `auth.token`.
 * socket.io reconnects on its own; the token is read again on every attempt.
 */
export function getChatSocket(): Socket {
  socket ??= io(API_URL, {
    transports: ['websocket'],
    withCredentials: true,
    auth: (cb) => {
      getSessionToken().then(
        (token) => cb(token ? { token } : {}),
        () => cb({}),
      );
    },
  });
  return socket;
}

/** Close the connection, e.g. after signing out. The next `getChatSocket()` opens a new one. */
export function closeChatSocket(): void {
  socket?.close();
  socket = null;
}
