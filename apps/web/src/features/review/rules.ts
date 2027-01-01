import type { ApprovalView } from '@dadeul/room-protocol';
import type { AuditEntry, ConnectionEntry, HeldDecision } from '../../api/review';
import { disclosureField, isDisclosureItem, levelLabel } from '../disclosure/fields';

export const REVIEW_PATH = '/settings/agents/review';
/** Opens the same screen at '확인할 것' (spec 063 FR-006). */
export const PENDING_PATH = `${REVIEW_PATH}#pending`;

/** Shown by the server in place of text copied from another room (spec 011, 018). */
export const HIDDEN_ROOM_TEXT = '[다른 방 내용]';

/**
 * Approvals only this screen can decide: pending ones except those a room's plan card already
 * handles. A `calendar.add` without a request has no card, so it stays here (spec 052 FR-003).
 */
export function inboxApprovals(approvals: readonly ApprovalView[], roomIds: readonly string[]) {
  return approvals.filter(
    (a) =>
      a.status === 'pending' &&
      roomIds.includes(a.room_id) &&
      !(a.kind === 'calendar.add' && a.request_id !== undefined),
  );
}

export type RefusedApproval = 'open' | 'changed' | 'approved' | 'rejected' | 'ended';

/** What became of an approval that could not be decided, judged from a fresh list (spec 045). */
export function refusedApproval(
  shown: ApprovalView,
  fresh: readonly ApprovalView[],
): RefusedApproval {
  const now = fresh.find((a) => a.id === shown.id);
  if (now?.status === 'pending') return 'open';
  if (now?.status === 'approved' || now?.status === 'consumed') return 'approved';
  if (now?.status === 'rejected') return 'rejected';
  const replaced = fresh.some(
    (a) =>
      a.status === 'pending' &&
      a.room_id === shown.room_id &&
      a.kind === shown.kind &&
      a.request_id === shown.request_id,
  );
  return replaced ? 'changed' : 'ended';
}

export const REFUSED_APPROVAL_TEXT: Record<RefusedApproval, string> = {
  open: '처리하지 못했어요. 잠시 후 다시 시도해 주세요.',
  changed: '요청 내용이 바뀌었어요. 새 내용을 다시 확인해 주세요.',
  approved: '이미 허용한 요청이에요.',
  rejected: '이미 거절한 요청이에요.',
  ended: '기한이 지났거나 내용이 바뀌어 더 처리할 수 없는 요청이에요.',
};

const pick = <T>(table: Record<string, T>, key: string | undefined): T | undefined =>
  key !== undefined && Object.hasOwn(table, key) ? table[key] : undefined;

interface ApprovalKind {
  label: string;
  note: string;
  approved?: string;
  rejected?: string;
  /** Why the server refused to act on a pending approval; the approval stays pending. */
  refusal?: Record<string, string>;
}

const APPROVAL_KIND: Record<string, ApprovalKind> = {
  reservation: { label: '예약 승인', note: '허용해도 다들이 대신 예약하지는 않아요.' },
  payment: { label: '결제 승인', note: '허용해도 다들이 대신 결제하지는 않아요.' },
  'calendar.add': {
    label: '캘린더 추가 승인',
    note: '허용해도 캘린더에 바로 추가되지는 않아요.',
  },
  // Unlike the others, approving this one acts at once (spec 054).
  'request.create': {
    label: '약속 투표 만들기',
    note: '허용하면 이 방에 약속 요청과 투표가 바로 올라가요.',
    approved: '방에 약속 요청을 올렸어요.',
    rejected: '거절했어요. 약속 요청을 만들지 않았어요.',
    refusal: {
      consecutive_bot:
        'AI끼리 대화가 길어져 지금은 올릴 수 없어요. 누군가 말한 뒤 다시 허용해 주세요.',
      rate_limit: '짧은 시간에 많이 올려 지금은 만들 수 없어요. 잠시 후 다시 허용해 주세요.',
      private_info:
        '제목에 보호할 정보가 있어 올릴 수 없어요. 거절하고 제목을 바꿔 다시 시켜 주세요.',
      ai_access_off: '이 방에서 내 AI 허용이 꺼져 있어요. 방 설정에서 켠 뒤 다시 허용해 주세요.',
    },
  },
};

/** Shown while a refused approval still waits. Unknown reasons get the generic text. */
export function approvalRefusal(kind: string, reason: unknown): string {
  const known = typeof reason === 'string' ? reason : undefined;
  return pick(approvalKind(kind).refusal ?? {}, known) ?? REFUSED_APPROVAL_TEXT.open;
}

export function approvalKind(kind: string): ApprovalKind {
  return (
    pick(APPROVAL_KIND, kind) ?? { label: '승인 요청', note: '허용해도 바로 실행되지는 않아요.' }
  );
}

/** The server posts a fixed notice to the whole room whenever its safety check refuses (spec 039). */
const ROOM_NOTICE = '방에는 답할 수 없다는 안내가 남아요.';

/** Refusals of a held message (spec 011). Unknown reasons get the generic text. */
const HELD_REFUSAL: Record<string, string> = {
  disclosure_remains:
    '비공개로 둔 정보가 있어 그대로 보낼 수 없어요. 고쳐 쓰거나 이 방의 공개 설정을 바꿔 주세요.',
  still_held: '고친 글에도 확인이 필요한 내용이 있어요. 다시 고쳐 주세요.',
  card_expired: '사정 카드의 기한이 지나 보낼 수 없어요.',
  consecutive_bot: 'AI끼리 대화가 길어져 지금은 보낼 수 없어요. 누군가 말한 뒤 다시 시도해 주세요.',
  rate_limit: '짧은 시간에 많이 보내 지금은 보낼 수 없어요. 잠시 후 다시 시도해 주세요.',
  unmentioned_silent: '부르지 않은 대화에는 AI의 글을 보낼 수 없어요.',
  empty: '가리고 나면 남는 내용이 없어요. 고쳐 써 주세요.',
  not_eligible: '이 질문에는 더 답할 수 없어요.',
  source_missing: '답하려던 메시지가 지워져 보낼 수 없어요.',
  // Also what the server answers for a private card value, without saying which it was.
  blocked: `안전 확인을 통과하지 못했어요. 고쳐 써 주세요. 비공개로 둔 정보가 있다면 이 방의 공개 설정을 바꿔도 돼요. ${ROOM_NOTICE}`,
  unavailable: `지금은 안전 확인을 할 수 없어요. 잠시 후 다시 시도해 주세요. ${ROOM_NOTICE}`,
  limit: `지금은 안전 확인을 더 할 수 없어요. 나중에 다시 시도해 주세요. ${ROOM_NOTICE}`,
  bundle_changed: '그사이 다른 답이 올라왔어요. 다시 시도해 주세요.',
};

export function heldRefusal(reason: unknown): string {
  return (
    (typeof reason === 'string' && Object.hasOwn(HELD_REFUSAL, reason)
      ? HELD_REFUSAL[reason]
      : undefined) ?? '보내지 못했어요. 잠시 후 다시 시도해 주세요.'
  );
}

/** Refusals the owner may solve by changing what this room can see. */
export const mayNeedDisclosure = (reason: unknown) =>
  reason === 'blocked' || reason === 'disclosure_remains';

/** What happened to a held message, naming what the server masked while posting it. */
export function heldResult(action: HeldDecision['action'], masked: readonly string[]): string {
  if (action === 'reject') return '거절했어요. 방에 보내지 않았어요.';
  const posted = action === 'revise' ? '고친 글을 방에 보냈어요.' : '방에 보냈어요.';
  return masked.length > 0 ? `${posted} 일부는 가려서 보냈어요: ${masked.join(', ')}` : posted;
}

const DENIED_ACTION: Record<string, string> = {
  read: '대화를 읽으려 했지만 막았어요',
  post: '글을 보내려 했지만 막았어요',
  card_update: '사정 카드를 바꾸려 했지만 막았어요',
  vote: '투표하려 했지만 막았어요',
};
const DENIED_RULE: Record<string, string> = {
  consecutive_bot: 'AI끼리 대화가 길어졌어요',
  rate_limit: '짧은 시간에 많이 말했어요',
  unmentioned_silent: '부르지 않은 대화였어요',
  output_filter: '확인이 필요한 정보가 있었어요',
  ai_guard: '안전 확인을 마치지 못했어요',
  card_expired: '사정 카드의 기한이 지났어요',
};
const DELEGATION: Record<string, string> = {
  proposed: '맡길 투표를 물어봤어요',
  confirmed: '맡긴 투표를 확인받았어요',
  executed: '맡긴 투표를 했어요',
  revoked: '맡긴 투표가 취소됐어요',
  rejected: '맡길 투표가 거절됐어요',
  invalidated: '맡긴 투표를 쓸 수 없게 됐어요',
};

/** The owner's own items their AI read: names, levels and a count, never values (041 US7.8). */
function describeOwnContext(items: NonNullable<AuditEntry['own_context']>, memories: number) {
  const read = [
    ...items.flatMap(({ item, level }) =>
      isDisclosureItem(item) ? [`${disclosureField(item).label}: ${levelLabel(item, level)}`] : [],
    ),
    ...(memories > 0 ? [`공유한 기억 ${memories}개`] : []),
  ];
  return {
    title: 'AI가 이 방에 공개한 내 사정을 읽었어요',
    reason: read.length > 0 ? read.join(', ') : '읽은 내용은 없어요',
  };
}

/** One audit entry in plain words. Unknown kinds and rules never show their raw code. */
export function describeAudit(entry: AuditEntry): { title: string; reason?: string } {
  const count = entry.messages.length;
  switch (entry.kind) {
    case 'read':
      if (entry.own_context) return describeOwnContext(entry.own_context, entry.memory_count ?? 0);
      return {
        title: count > 0 ? `대화 ${count}개를 봤어요` : '방을 확인했어요. 본 대화는 없어요',
      };
    case 'proxy_input':
      return { title: `답하려고 사정 카드와 대화 ${count}개를 봤어요` };
    case 'post':
      return { title: '방에 글을 보냈어요' };
    case 'redacted':
      return { title: '일부를 가리고 방에 글을 보냈어요' };
    case 'held':
      return { title: '보내기 전에 내 확인을 기다렸어요' };
    case 'owner_rejected':
      return { title: '내가 거절해 보내지 않았어요' };
    case 'card_update':
      return { title: '사정 카드를 바꿨어요' };
    case 'vote':
      return { title: '나 대신 투표했어요' };
    case 'delegation_vote':
      return { title: pick(DELEGATION, entry.stage) ?? '맡긴 투표에 변화가 있었어요' };
    case 'request_list':
      return { title: `약속 요청 ${entry.request_ids?.length ?? 0}개를 봤어요` };
    case 'request_respond':
      return { title: '약속 요청에 내 의견을 남겼어요' };
    case 'request_create':
      return {
        title:
          entry.stage === 'asked'
            ? '약속 투표를 만들어도 되는지 물어봤어요'
            : '방에 약속 요청을 만들었어요',
      };
    case 'mention_all_delivery':
      return { title: '@모두 질문을 전달받았어요' };
    case 'denied': {
      const reason = pick(DENIED_RULE, entry.rule);
      return {
        title: pick(DENIED_ACTION, entry.action) ?? 'AI의 요청을 막았어요',
        ...(reason ? { reason } : {}),
      };
    }
    default:
      return { title: 'AI 활동이 있었어요' };
  }
}

const CONNECTION: Record<string, string> = {
  code_issued: '연결 번호를 만들었어요',
  code_exchanged: 'AI를 연결했어요',
  code_exchange_failed: 'AI 연결에 실패했어요',
  replaced: '다른 AI로 바꿨어요',
  disconnected: 'AI 연결을 끊었어요',
  token_refreshed: 'AI 연결을 이어 갔어요',
  refresh_reuse_detected: '지난 연결 정보가 다시 쓰인 것을 발견했어요',
  link_issued: '연결 문장을 만들었어요',
  link_cancelled: '연결 문장을 취소했어요',
  link_expired: '연결 문장의 기한이 지났어요',
  link_requested: 'AI가 연결을 요청했어요',
  link_code_mismatch: '확인 숫자가 맞지 않았어요',
  link_approved: '연결 요청을 승인했어요',
  link_rejected: '연결 요청을 거절했어요',
  link_replaced: '새 AI로 바꿨어요',
  link_claimed: 'AI를 연결했어요',
  credential_claimed: 'AI를 연결했어요',
  credential_refreshed: 'AI 연결을 이어 갔어요',
  credential_revoked: 'AI 연결을 끊었어요',
  credential_reuse_detected: '지난 연결 정보가 다시 쓰인 것을 발견했어요',
  tier_conflict: '다른 연결 요청과 겹쳤어요',
  read_only_approved: '읽기 요청을 승인했어요',
  read_only_rejected: '읽기 요청을 거절했어요',
  read_only_revoked: '읽기 허용을 거뒀어요',
  read_only_expired: '읽기 허용 기한이 지났어요',
  summary_read: 'AI가 허용한 대화 내용을 읽었어요',
  reply_prepared: '답장을 미리 확인했어요',
  reply_prepare_limited: '답장을 확인할 수 있는 횟수를 넘겼어요',
  reply_confirmed: '답장 보내기를 눌렀어요',
  reply_posted: '답장을 방에 보냈어요',
  reply_held: '답장이 내 확인을 기다렸어요',
  reply_denied: '답장을 보내지 못했어요',
  ai_blocked: '안전 확인에서 막혔어요',
  rate_limited: '요청이 많아 잠시 막았어요',
};

export function describeConnection(entry: ConnectionEntry): string {
  return entry.message ?? pick(CONNECTION, entry.kind) ?? 'AI 연결에 변화가 있었어요';
}
