import type { Message, Prisma } from '../generated/prisma/client.js';
import { toChatMessage } from './chat-room.js';
import type { RealtimeService } from './realtime.service.js';

/** Notice ids made by the SQL function `cancel_unconfirmable_requests` (#335). */
const PREFIX = 'request-cancelled-';

export const cancelledNoticeId = (requestId: string) => `${PREFIX}${requestId}`;

/** Cancel polls nobody may confirm any more. Deliver the result after the commit. */
export async function cancelUnconfirmableRequests(tx: Prisma.TransactionClient) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT cancel_unconfirmable_requests() AS id`;
  return tx.message.findMany({ where: { id: { in: rows.map((row) => row.id) } } });
}

export function deliverCancelledRequests(
  realtime: RealtimeService,
  notices: Message[],
  now: Date,
): void {
  for (const notice of notices) {
    realtime.broadcast(toChatMessage(notice));
    realtime.emitEvent(notice.roomId, {
      type: 'request.updated',
      room_id: notice.roomId,
      occurred_at: now.toISOString(),
      request_id: notice.id.slice(PREFIX.length),
      status: 'cancelled',
    });
  }
}
