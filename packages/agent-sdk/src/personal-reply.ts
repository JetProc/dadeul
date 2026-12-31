import { PreparedReply, PrepareReplyInput, type RoomPostOutput } from '@dadeul/room-protocol';

type Target = Readonly<PrepareReplyInput & { room_id: string }>;
interface ReplyTransport {
  /** True only while this caller owns the decision, the original context still
   * applies and every hop supports preparation and the per-request header. */
  canSend: () => boolean;
  prepare: (target: Target) => Promise<unknown>;
  post: (
    target: Target,
    headers: Readonly<{ 'Dadeul-Reply-Id': string }>,
  ) => Promise<RoomPostOutput>;
}

/**
 * Create once for one explicit decision. Calling the returned function is manual:
 * it never falls back to an unmarked post, schedules work or repeats preparation.
 * Undefined means stop and check the owner's records. A lost post can be checked
 * by invoking the same function again while the caller can still attest to scope.
 */
export function personalReply(input: Target, transport: ReplyTransport) {
  const { room_id, ...body } = input;
  const target = Object.freeze({ room_id, ...PrepareReplyInput.parse(body) });
  let prepared: PreparedReply | undefined;
  let stopped = false;
  let active: Promise<RoomPostOutput | undefined> | undefined;
  async function attempt() {
    if (stopped || !transport.canSend()) {
      stopped = true;
      return;
    }
    if (!prepared) {
      stopped = true;
      prepared = PreparedReply.parse(await transport.prepare(target));
      stopped = false;
    }
    if (!transport.canSend() || Date.parse(prepared.expires_at) <= Date.now()) {
      stopped = true;
      return;
    }
    const result = await transport.post(target, { 'Dadeul-Reply-Id': prepared.reply_id });
    stopped = true;
    return transport.canSend() ? result : undefined;
  }
  return () => {
    active ??= attempt().finally(() => {
      active = undefined;
    });
    return active;
  };
}
