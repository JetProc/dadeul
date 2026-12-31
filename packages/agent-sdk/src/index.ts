/**
 * Client SDK for dadeul. Empty for now: it will wrap the room server's WebSocket and MCP
 * APIs using the types from `@dadeul/room-protocol`.
 */
export type { DelegationCard, RoomEvent, ToolName } from '@dadeul/room-protocol';

export interface DadeulClientOptions {
  /** Base URL of the room server, e.g. `https://dadeul.example`. */
  serverUrl: string;
}

export function createClient(options: DadeulClientOptions): { readonly serverUrl: string } {
  // TODO: connect to the room server. Tracked in the M1 milestone.
  return { serverUrl: options.serverUrl };
}
export { personalReply } from './personal-reply.js';
