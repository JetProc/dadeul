import type { Server, Socket } from 'socket.io';
import type { ResolvedSession } from './auth.types.js';
import { extractCredential } from './credentials.js';
import type { SessionService } from './session.service.js';

/** Data the auth middleware attaches to every connected socket. */
export interface SocketData {
  user: ResolvedSession;
}

/** socket.io room every socket of a session joins, so revoking the session can drop them. */
export const sessionRoom = (sessionId: string) => `session:${sessionId}`;

/** socket.io room every socket of a user joins, so room membership changes reach all devices. */
export const userRoom = (userId: string) => `user:${userId}`;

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
        void socket.join([sessionRoom(user.sessionId), userRoom(user.userId)]);
        next();
      })
      .catch(() => next(new Error('unauthorized')));
  });
  server.on('connection', (socket) => {
    const { expiresAt } = (socket.data as SocketData).user;
    // A 30-day session exceeds Node's maximum timeout. Recheck the deadline on each wake.
    let timer: NodeJS.Timeout;
    const schedule = () => {
      const remaining = expiresAt.getTime() - Date.now();
      if (remaining <= 0) {
        socket.disconnect(true);
        return;
      }
      timer = setTimeout(schedule, Math.min(remaining, 2_147_483_647));
    };
    socket.once('disconnect', () => clearTimeout(timer));
    schedule();
  });
  sessions.onRevoked((sessionId) => {
    server.in(sessionRoom(sessionId)).disconnectSockets(true);
  });
}
