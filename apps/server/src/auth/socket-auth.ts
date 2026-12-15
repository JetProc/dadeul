import type { Server, Socket } from 'socket.io';
import type { AuthUser } from './auth.types.js';
import { extractCredential } from './credentials.js';
import type { SessionService } from './session.service.js';

/** Data the auth middleware attaches to every connected socket. */
export interface SocketData {
  user: AuthUser;
}

/** socket.io room every socket of a session joins, so revoking the session can drop them. */
export const sessionRoom = (sessionId: string) => `session:${sessionId}`;

/**
 * Authenticate the socket.io handshake with the same session as HTTP: `auth.token` (native shell)
 * or the session cookie (web, `withCredentials`). Rejected handshakes get a `connect_error` with
 * message "unauthorized". Signing out disconnects that session's sockets.
 */
export function installSocketAuth(server: Server, sessions: SessionService): void {
  server.use((socket: Socket, next) => {
    const credential = extractCredential(socket.handshake.headers, socket.handshake.auth?.token);
    if (!credential) return next(new Error('unauthorized'));
    sessions
      .resolve(credential.token)
      .then((user) => {
        if (!user) return next(new Error('unauthorized'));
        (socket.data as SocketData).user = user;
        void socket.join(sessionRoom(user.sessionId));
        next();
      })
      .catch(() => next(new Error('unauthorized')));
  });
  sessions.onRevoked((sessionId) => {
    server.in(sessionRoom(sessionId)).disconnectSockets(true);
  });
}
