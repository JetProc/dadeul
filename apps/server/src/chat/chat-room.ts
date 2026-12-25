import type { ChatMessage } from '@dadeul/room-protocol';
import type { Message } from '../generated/prisma/client.js';
import { providerDisplayName } from '../oauth/providers.js';

/** socket.io room for a chat room's members. */
export const chatRoom = (roomId: string) => `room:${roomId}`;

// Only a server-side verification tied to this particular answer may supply evidence.
// Current MCP posts carry no such record. Never trust a provider label or the answer text.
export interface VerifiedCheck {
  roomId: string;
  ownerId: string;
  messageId: string;
  kind: 'calendar' | 'direct';
}
export function toChatMessage(
  message: Message,
  clientId?: string,
  check?: VerifiedCheck,
): ChatMessage {
  return {
    id: message.id,
    room_id: message.roomId,
    author_kind: message.authorKind,
    kind: message.kind,
    user_id: message.userId,
    text: message.text,
    mentions: message.mentions,
    ...(check &&
    message.authorKind === 'agent' &&
    check.roomId === message.roomId &&
    check.ownerId === message.userId &&
    check.messageId === message.id
      ? { evidence: check.kind }
      : {}),
    ...(message.replyToId ? { reply_to: message.replyToId } : {}),
    created_at: message.createdAt.toISOString(),
    ...(message.protectionLabels.length > 0
      ? { protection_labels: [...message.protectionLabels] }
      : {}),
    ...(clientId ? { client_id: clientId } : {}),
    ...(message.requestId ? { request_id: message.requestId } : {}),
    ...(message.mentionAll ? { mention_all: true } : {}),
    ...(message.bundleId ? { bundle_id: message.bundleId } : {}),
    // Only the provider's display name leaves the server (spec 022 FR-011).
    ...(message.authorKind === 'agent' && message.agentProvider
      ? { provider_name: providerDisplayName(message.agentProvider) }
      : {}),
    ...(message.ownerConfirmed ? { owner_confirmed: true as const } : {}),
  };
}
