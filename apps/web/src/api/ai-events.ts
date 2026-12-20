/**
 * Small app-wide signal for `ai.connection.changed` and socket reconnects. The live room
 * session owns the socket; the auth/query layer listens here to re-read the personal AI gate.
 */
type Listener = (payload?: unknown) => void;

const listeners = new Set<Listener>();

export function notifyAiConnectionChanged(payload?: unknown): void {
  for (const listener of [...listeners]) listener(payload);
}

export function subscribeAiConnectionChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
