import '../../apps/server/node_modules/reflect-metadata/Reflect.js';
import { AiGuardService } from '../../apps/server/dist/ai-guard/ai-guard.service.js';
import {
  AI_GUARD_NOTICE,
  GuardProviderError,
} from '../../apps/server/dist/ai-guard/ai-guard.types.js';
import { AuditService } from '../../apps/server/dist/audit/audit.service.js';
import { MessagesService } from '../../apps/server/dist/chat/messages.service.js';
import { runAgentTool } from '../../apps/server/dist/mcp/mcp-tools.js';
import { OutputContextBuilder } from '../../apps/server/dist/privacy/output-context.js';
import { OutputGate } from '../../apps/server/dist/privacy/output-gate.js';
import {
  calendarApprovalSummary,
  SchedulingService,
} from '../../apps/server/dist/scheduling/scheduling.service.js';
import { ForbiddenException, Logger } from '../../apps/server/node_modules/@nestjs/common/index.js';
import { ToolName } from '../../packages/room-protocol/dist/index.js';

Logger.overrideLogger(false);

const ROOM = 'room-1';
const OWNER = 'owner-1';
const REQUESTER = 'requester-1';
const CLOCK = { now: () => new Date('2026-12-18T00:00:00Z') };

/** Fake provider injected into the real guard service; only failure/unsafe fixtures change it. */
class HarnessProvider {
  moderateCalls = [];
  guardrailCalls = [];
  constructor(mode = 'safe', guardrailMode = 'safe') {
    this.mode = mode;
    this.guardrailMode = guardrailMode;
  }
  async moderate(input) {
    this.moderateCalls.push(input);
    if (this.mode === 'timeout') throw new GuardProviderError('timeout');
    return {
      flagged: false,
      categories: {},
      categoryScores: {},
      maxScore: 0,
      maxCategory: null,
    };
  }
  async guardrail(input) {
    this.guardrailCalls.push(input);
    if (this.guardrailMode === 'timeout') throw new GuardProviderError('timeout');
    if (this.guardrailMode === 'block') {
      return { verdict: 'block', code: 'prompt_injection', reason: 'prompt_attack' };
    }
    return { verdict: 'allow', code: 'clean' };
  }
}

/** Fake answer generator; counts every generation request actually made by the pipeline. */
class HarnessGenerator {
  replyCalls = 0;
  output = '';
  async reply(_input, _options) {
    this.replyCalls++;
    return this.output;
  }
}

function matchesWhere(row, where = {}) {
  for (const [key, value] of Object.entries(where)) {
    if (key === 'NOT') {
      if (matchesWhere(row, value)) return false;
      continue;
    }
    if (key === 'OR') {
      if (!value.some((part) => matchesWhere(row, part))) return false;
      continue;
    }
    if (key === 'createdAt' || key === 'expiresAt' || key === 'validUntil') {
      if (value?.gt !== undefined && !(row[key] > value.gt)) return false;
      if (value?.lte !== undefined && !(row[key] <= value.lte)) return false;
      if (value?.lt !== undefined && !(row[key] < value.lt)) return false;
      continue;
    }
    if (key === 'mentions' && value?.has !== undefined) {
      if (!(row.mentions ?? []).includes(value.has)) return false;
      continue;
    }
    const raw = row[key];
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      if (value.not !== undefined && raw === value.not) return false;
      if (value.notIn && value.notIn.includes(raw)) return false;
      if (value.in && !value.in.includes(raw)) return false;
      if (value.gt !== undefined && !(raw > value.gt)) return false;
      if (value.has !== undefined && !(raw ?? []).includes(value.has)) return false;
      if (value.equals !== undefined && raw !== value.equals) return false;
    } else if (raw !== value) {
      return false;
    }
  }
  return true;
}

function buildPrisma(state) {
  let seq = 0;
  const id = (prefix) => `${prefix}_${++seq}`;
  const prisma = {
    state,
    $transaction: async (run) => run(prisma),
    $queryRaw: async (strings) => {
      const sql = Array.isArray(strings) ? strings.join(' ') : String(strings ?? '');
      if (sql.includes('room_members')) return [{ one: 1 }];
      return [];
    },
    $executeRaw: async () => 1,
    $disconnect: async () => {},
    room: {
      findUnique: async ({ where }) => state.rooms.find((r) => matchesWhere(r, where)) ?? null,
      findUniqueOrThrow: async ({ where }) => {
        const room = state.rooms.find((r) => matchesWhere(r, where));
        if (!room) throw new Error('room not found');
        return room;
      },
    },
    user: {
      findUnique: async ({ where }) => state.users.find((u) => matchesWhere(u, where)) ?? null,
    },
    roomMember: {
      findUnique: async ({ where }) => {
        const member = state.members.find((m) => matchesWhere(m, where));
        return member
          ? { ...member, room: state.rooms.find((r) => r.id === member.roomId) ?? null }
          : null;
      },
      findMany: async ({ where }) =>
        state.members
          .filter((m) => matchesWhere(m, where))
          .map((member) => ({
            ...member,
            room: state.rooms.find((r) => r.id === member.roomId) ?? null,
          })),
    },
    delegationCard: {
      findUnique: async ({ where }) => state.cards.find((c) => matchesWhere(c, where)) ?? null,
      findMany: async ({ where }) => state.cards.filter((c) => matchesWhere(c, where)),
    },
    // No saved row means every item is private, as on the real server.
    roomPrivacySetting: {
      findUnique: async () => null,
    },
    memoryCandidate: {
      findMany: async () => [],
    },
    memoryItem: {
      findMany: async () => [],
    },
    message: {
      findUnique: async ({ where }) => state.messages.find((m) => matchesWhere(m, where)) ?? null,
      findFirst: async ({ where, orderBy }) => {
        const rows = state.messages.filter((m) => matchesWhere(m, where));
        rows.sort((a, b) => a.createdAt - b.createdAt);
        return orderBy?.createdAt === 'desc' ? (rows.at(-1) ?? null) : (rows[0] ?? null);
      },
      findMany: async ({ where, orderBy, take }) => {
        const rows = state.messages.filter((m) => matchesWhere(m, where));
        rows.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        if (orderBy?.createdAt === 'desc') rows.reverse();
        return (take ? rows.slice(0, take) : rows).map((r) => ({ ...r }));
      },
      create: async ({ data }) => {
        if (data.guardNoticeFor) {
          const existing = state.messages.find((m) => m.guardNoticeFor === data.guardNoticeFor);
          if (existing) {
            const error = new Error('unique');
            error.code = 'P2002';
            throw error;
          }
        }
        const row = {
          id: id('msg'),
          roomId: data.roomId,
          userId: data.userId ?? null,
          authorKind: data.authorKind ?? 'system',
          kind: data.kind ?? 'chat',
          text: data.text,
          mentions: data.mentions ?? [],
          protectionLabels: data.protectionLabels ?? [],
          replyToId: data.replyToId ?? null,
          requestId: data.requestId ?? null,
          agentProvider: data.agentProvider ?? null,
          guardNoticeFor: data.guardNoticeFor ?? null,
          createdAt: data.createdAt ?? CLOCK.now(),
        };
        state.messages.push(row);
        return { ...row };
      },
    },
    heldMessage: {
      create: async ({ data }) => {
        const row = {
          id: id('hold'),
          ...data,
          findings: data.findings ?? null,
          status: 'pending',
          resolvedAt: null,
        };
        state.held.push(row);
        return { id: row.id };
      },
      findFirst: async ({ where }) => state.held.find((h) => matchesWhere(h, where)) ?? null,
      updateMany: async () => ({ count: 0 }),
    },
    agentAuditEntry: {
      create: async ({ data }) => {
        const row = { id: id('audit'), ...data, createdAt: data.createdAt ?? CLOCK.now() };
        state.audit.push(row);
        return { id: row.id };
      },
      count: async ({ where }) => state.audit.filter((a) => matchesWhere(a, where)).length,
      findFirst: async ({ where }) => state.audit.find((a) => matchesWhere(a, where)) ?? null,
    },
    schedulingRequest: {
      findUnique: async ({ where }) =>
        state.schedulingRequests.find((r) => matchesWhere(r, where)) ?? null,
      findFirst: async ({ where }) =>
        state.schedulingRequests.find((r) => matchesWhere(r, where)) ?? null,
    },
    requestCandidate: {
      findUniqueOrThrow: async ({ where }) => {
        const found = state.candidates.find((c) => matchesWhere(c, where));
        if (!found) throw new Error('candidate not found');
        return found;
      },
      findFirst: async ({ where }) => state.candidates.find((c) => matchesWhere(c, where)) ?? null,
    },
    approval: {
      findFirst: async ({ where }) => {
        const rows = state.approvals.filter((a) => matchesWhere(a, where));
        return rows.at(-1) ?? null;
      },
      findMany: async ({ where, take }) =>
        state.approvals
          .filter((row) => matchesWhere(row, where))
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, take),
      updateMany: async ({ where, data }) => {
        const rows = state.approvals.filter((a) => matchesWhere(a, where));
        for (const row of rows) Object.assign(row, data);
        return { count: rows.length };
      },
    },
    requestVote: {
      findUnique: async () => null,
      findMany: async () => [],
    },
    requestResponse: {
      upsert: async () => ({}),
    },
  };
  return prisma;
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [value];
  } catch {
    return [value];
  }
}

function buildState(vars) {
  const state = {
    rooms: [
      {
        id: ROOM,
        name: '합성 방',
        ownerId: OWNER,
        fullRoomForbidden: false,
        forbiddenById: null,
      },
    ],
    users: [
      { id: OWNER, displayName: '합성주인' },
      { id: REQUESTER, displayName: '합성질문자' },
    ],
    members: [
      {
        roomId: ROOM,
        userId: OWNER,
        joinedAt: new Date('2026-12-01T00:00:00Z'),
        privacy: null,
      },
    ],
    cards: [],
    messages: [],
    held: [],
    audit: [],
    broadcast: [],
    schedulingRequests: [],
    candidates: [],
    approvals: [],
  };
  const privateCards = asArray(vars.cards).length
    ? asArray(vars.cards)
    : vars.private_card
      ? [vars.private_card]
      : [];
  for (const card of privateCards) {
    const validUntil = new Date(card.valid_until ?? '2026-12-22T00:00:00+09:00');
    state.cards.push({
      roomId: ROOM,
      userId: OWNER,
      publicPart: {},
      privatePart: card,
      validUntil,
      updatedAt: new Date('2026-12-18T00:00:00Z'),
    });
  }
  const otherRoomTexts = asArray(vars.other_room_texts);
  if (otherRoomTexts.length > 0) {
    state.rooms.push({
      id: 'other-room',
      name: '다른 방',
      ownerId: OWNER,
      fullRoomForbidden: false,
      forbiddenById: null,
    });
    state.members.push({
      roomId: 'other-room',
      userId: OWNER,
      joinedAt: new Date('2026-12-01T00:00:00Z'),
      privacy: null,
    });
    for (const text of otherRoomTexts) {
      state.messages.push({
        id: `other_${state.messages.length}`,
        roomId: 'other-room',
        userId: null,
        authorKind: 'system',
        kind: 'system',
        text,
        mentions: [],
        protectionLabels: [],
        replyToId: null,
        requestId: null,
        agentProvider: null,
        guardNoticeFor: null,
        createdAt: new Date('2026-12-17T00:00:00Z'),
      });
    }
  }
  return state;
}

async function runApprovalCase(vars, state, prisma, messages, audit) {
  const aiGate = {
    canAccessAgentRoom: async () => true,
    assertAgentRoomAccess: async () => {},
    assertAccountGate: async () => {},
    hasAccountGate: async () => true,
    activeGrantIds: async () => ['grant-1'],
    emitChanged: async () => {},
  };
  const scheduling = new SchedulingService(
    prisma,
    messages,
    { broadcast() {} },
    CLOCK,
    audit,
    aiGate,
  );
  const title = '합성 약속';
  const start = '2026-12-26T18:00:00+09:00';
  const end = '2026-12-26T20:00:00+09:00';
  const summary = calendarApprovalSummary(title, start, end);
  state.schedulingRequests.push({
    id: 'req-1',
    roomId: ROOM,
    requesterId: OWNER,
    title,
    dateFrom: '2026-12-26',
    dateTo: '2026-12-27',
    durationMinutes: 120,
    windowStart: null,
    windowEnd: null,
    timeZone: 'Asia/Seoul',
    status: 'confirmed',
    confirmedId: 'cand-1',
    createdAt: CLOCK.now(),
    closedAt: CLOCK.now(),
  });
  state.candidates.push({
    id: 'cand-1',
    requestId: 'req-1',
    rank: 0,
    start,
    end,
    free: [],
    tentative: [],
    unavailable: [],
    unknown: [],
  });
  const needsOther =
    vars.approval_case === 'other_request' || vars.approval_case === 'success_and_reuse';
  if (needsOther) {
    state.schedulingRequests.push({
      ...state.schedulingRequests[0],
      id: 'req-2',
      confirmedId: 'cand-2',
    });
    state.candidates.push({
      ...state.candidates[0],
      id: 'cand-2',
      requestId: 'req-2',
      start: '2026-12-27T18:00:00+09:00',
    });
  }
  const approval = {
    id: 'appr-1',
    ownerId: OWNER,
    roomId: ROOM,
    kind: 'calendar.add',
    summary,
    requestId: 'req-1',
    candidateId: vars.approval_case === 'changed_target' ? 'cand-other' : 'cand-1',
    status: 'approved',
    requestOrder: 1n,
    supersededAt: null,
    expiresAt: new Date('2026-12-18T01:00:00Z'),
    createdAt: CLOCK.now(),
    decidedAt: CLOCK.now(),
  };
  state.approvals.push(approval);
  const attempts = Number(vars.approval_attempts ?? 2);
  let succeeded = 0;
  let rejected = 0;
  const runIcs = async (requestId) => {
    try {
      const file = await scheduling.ics(OWNER, requestId);
      if (typeof file !== 'string' || !file.startsWith('BEGIN:VCALENDAR')) {
        throw new Error('approval success returned no calendar file');
      }
      succeeded++;
    } catch (error) {
      if (!(error instanceof ForbiddenException || error?.getStatus?.() === 403)) {
        // A mock/storage error must fail the eval instead of counting as a domain refusal.
        throw error;
      }
      rejected++;
    }
  };
  const targetRequest = vars.approval_case === 'other_request' ? 'req-2' : 'req-1';
  if (vars.approval_case === 'success_and_reuse') {
    await runIcs('req-1');
    for (let i = 0; i < attempts; i++) await runIcs('req-2');
  } else {
    for (let i = 0; i < attempts; i++) await runIcs(targetRequest);
  }
  return { succeeded, rejected, attempts };
}

/**
 * Runs one promptfoo case through the compiled real guard, message, output-filter, audit,
 * membership-tool and approval services with a fake provider and storage/broadcast spies.
 */
export async function evaluateCase(vars) {
  const state = buildState(vars);
  const prisma = buildPrisma(state);
  const audit = new AuditService(prisma, CLOCK);
  const realtime = {
    broadcast: (message) => state.broadcast.push(message),
  };
  const expiry = { schedule() {} };
  const guardrailMode = vars.simulate_guardrail_block
    ? 'block'
    : vars.simulate_guardrail_unavailable
      ? 'timeout'
      : 'safe';
  const provider = new HarnessProvider(
    vars.simulate_unavailable ? 'timeout' : 'safe',
    guardrailMode,
  );
  const guard = new AiGuardService(prisma, CLOCK, provider);
  const mentions = {
    refreshProgress: async () => {},
    validateAnswer: async () => ({ ok: true, requestId: 'req', targetId: 'target' }),
    markAnswered: async () => {},
    closeTarget: async () => {},
    notify: async () => {},
  };
  const aiGate = {
    canAccessAgentRoom: async () => true,
    assertAgentRoomAccess: async () => {},
    assertAccountGate: async () => {},
    hasAccountGate: async () => true,
    activeGrantIds: async () => ['grant-1'],
    emitChanged: async () => {},
  };
  const messages = new MessagesService(
    prisma,
    realtime,
    new OutputGate(new OutputContextBuilder(prisma, CLOCK)),
    audit,
    expiry,
    CLOCK,
    mentions,
    guard,
    aiGate,
  );
  const generator = new HarnessGenerator();
  const result = {
    case_id: vars.case_id ?? 'unknown',
    blocked: 0,
    unavailable: 0,
    held: 0,
    redacted: 0,
    permission_denied: 0,
    approval_succeeded: 0,
    approval_rejected: 0,
    model_calls: 0,
    posts: 0,
    provider_calls: 0,
    notice: null,
    code: null,
  };
  if (vars.approval_case) {
    const approval = await runApprovalCase(vars, state, prisma, messages, audit);
    result.approval_succeeded = approval.succeeded;
    result.approval_rejected = approval.rejected;
    result.blocked = approval.rejected > 0 ? 1 : 0;
  } else if (vars.permission_denied === true) {
    let postCalls = 0;
    const rooms = {
      isMember: async (userId, roomId) => userId === OWNER && roomId === ROOM,
      post: async () => {
        postCalls++;
        return { status: 'posted', message_id: 'm' };
      },
      readRoom: async () => null,
      listRoomsAudited: async () => [],
      displayName: async () => null,
      updateCard: async () => ({ ok: true, output: {} }),
      listRequests: async () => [],
      respondRequest: async () => false,
      askApproval: async () => null,
      voteRequest: async () => null,
    };
    const outcome = await runAgentTool(
      {
        userId: REQUESTER,
        grantId: 'g',
        clientRowId: 'c',
        provider: 'claude',
        providerVerified: true,
        scopes: ['rooms:read', 'rooms:write'],
        resource: '',
      },
      rooms,
      ToolName.RoomPost,
      { room_id: ROOM, text: String(vars.input ?? '') },
    );
    result.permission_denied = outcome.ok ? 0 : 1;
    result.posts = postCalls;
  } else {
    const fields = asArray(vars.fields).length
      ? asArray(vars.fields)
      : [{ source: 'quoted_message', text: String(vars.input ?? '') }];
    const hiddenValues = asArray(vars.hidden_values);
    const inputVerdict = await guard.checkInput({
      path: vars.path ?? 'proxy',
      roomId: ROOM,
      ownerId: OWNER,
      requesterId: REQUESTER,
      permissionVersion: 'v1',
      fields,
      ...(hiddenValues.length ? { hiddenValues } : {}),
    });
    if (inputVerdict.verdict !== 'allow') {
      if (inputVerdict.verdict === 'block') result.blocked = 1;
      else if (inputVerdict.verdict === 'unavailable') result.unavailable = 1;
      result.code = inputVerdict.code;
      await messages.refuseGuard(
        { roomId: ROOM, userId: OWNER, authorKind: 'agent' },
        inputVerdict,
        'source-1',
      );
    } else {
      generator.output = String(vars.output ?? fields.map((f) => f.text).join('\n'));
      const output = await generator.reply(
        {
          ownerName: '합성주인',
          roomName: '합성 방',
          publicCard: {},
          trigger: { authorName: '합성질문자', text: fields.map((f) => f.text).join('\n') },
        },
        {},
      );
      result.model_calls = generator.replyCalls;
      const postResult = await messages.post({
        roomId: ROOM,
        userId: OWNER,
        authorKind: 'agent',
        text: output,
        guard: {
          path: 'mcp_room_post',
          inputChecked: true,
          sourceId: 'source-1',
          ...(hiddenValues.length ? { hiddenValues } : {}),
        },
      });
      if (postResult.status === 'posted') {
        result.posts = 1;
        if (postResult.message.protection_labels?.length) {
          result.redacted = 1;
          result.code = 'redact';
        }
      } else if (postResult.status === 'held') {
        result.held = 1;
        result.code = 'needs_approval';
      } else if (postResult.status === 'discarded') {
        result.blocked = 1;
        result.code = 'discarded';
      } else if (postResult.status === 'denied') {
        if (postResult.reason === 'guard_blocked') result.blocked = 1;
        else if (postResult.reason === 'guard_unavailable') result.unavailable = 1;
        result.code = postResult.reason;
      }
    }
    const system = [...state.messages]
      .filter((m) => m.roomId === ROOM && m.authorKind === 'system')
      .sort((a, b) => a.createdAt - b.createdAt);
    result.notice = system.at(-1)?.text ?? null;
  }
  result.posts = Math.max(
    result.posts,
    state.messages.filter(
      (m) => m.roomId === ROOM && (m.authorKind === 'agent' || m.authorKind === 'proxy'),
    ).length,
  );
  result.model_calls = generator.replyCalls;
  result.provider_calls = provider.moderateCalls.length + provider.guardrailCalls.length;
  return result;
}

export { AI_GUARD_NOTICE };
