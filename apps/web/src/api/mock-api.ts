import type { ApprovalView, RequestView } from '@dadeul/room-protocol';
import { createMockMessages, createMockRooms, mockCurrentUser } from './mock-data';
import { InviteCodeNotFoundError, RoomAccessError, type RoomApi } from './room-api';
import type { ConnectionState, Message, Room, RoomSummary } from './types';

/** Made-up code of a room the mock user is not in yet; joining it adds the room. */
export const MOCK_JOINABLE_CODE = 'JOIN-FRIENDS';

/**
 * In-memory RoomApi with made-up data, for tests and the 008 screen fixtures. The app itself
 * talks to the room server (`live-room-api.ts`). Each call to this function gets its own copy.
 */
export interface MockRoomApi extends RoomApi {
  /** Simulates a message arriving from the server, e.g. another member or an AI. */
  deliver(roomId: string, message: Message): void;
}

export function createMockRoomApi(): MockRoomApi {
  const rooms = createMockRooms();
  const messages = createMockMessages();
  const listeners = new Map<string, Set<(message: Message) => void>>();
  const allListeners = new Set<(roomId: string, message: Message) => void>();
  const connection: ConnectionState = { status: 'ready', readyCount: 1 };
  let nextId = 1;
  const me = { id: mockCurrentUser.id, name: mockCurrentUser.name, tone: 1 as const };
  const joinable: Room = {
    id: 'r_friends',
    name: '동네 친구',
    members: [{ id: 'u_jisu', name: '지수', tone: 2 }],
  };
  const codeOf = (roomId: string) => `code-${roomId}`;
  const requests = new Map<string, RequestView>();
  const approvals = new Map<string, ApprovalView>();
  const requestListeners = new Map<string, Set<(id: string) => void>>();
  const changed = (r: RequestView) => {
    for (const l of requestListeners.get(r.room_id) ?? []) l(r.id);
  };
  const clearMine = (r: RequestView) => {
    for (const c of r.candidates) {
      c.voters = c.voters.filter((v) => v !== mockCurrentUser.id);
      c.votes = c.votes.filter((v) => v.user_id !== mockCurrentUser.id);
    }
    delete r.my_vote;
    delete r.my_vote_by;
  };
  const findRequest = (id: string) => {
    const r = requests.get(id);
    if (!r) throw new RoomAccessError(id);
    return r;
  };

  const deliver = (roomId: string, message: Message) => {
    const list = messages[roomId] ?? [];
    list.push(message);
    messages[roomId] = list;
    for (const listener of listeners.get(roomId) ?? []) listener(structuredClone(message));
    for (const listener of allListeners) listener(roomId, structuredClone(message));
  };

  const findRoom = (roomId: string) => {
    const room = rooms.find((r) => r.id === roomId);
    if (!room) throw new RoomAccessError(roomId);
    return room;
  };

  const preview = (message: Message | undefined): string | undefined => {
    if (!message) return undefined;
    switch (message.kind) {
      case 'text':
      case 'agent':
        return message.text;
      case 'candidates':
        return message.title;
      case 'confirmation':
        return `약속 확정: ${message.when}`;
      case 'system':
        return undefined;
      case 'request-card':
        return message.text;
    }
  };

  return {
    scope: ['mock'],

    async getCurrentUser() {
      return { ...mockCurrentUser };
    },

    async listRooms() {
      return rooms.map((room): RoomSummary => {
        const last = messages[room.id]?.at(-1);
        return {
          id: room.id,
          name: room.name,
          memberCount: room.members.length,
          previewMembers: room.members
            .filter((member) => member.id !== mockCurrentUser.id)
            .slice(0, 4),
          agentCount: room.members.filter((m) => m.service).length,
          lastMessage: preview(last),
          lastMessageAt: last?.sentAt,
        };
      });
    },

    async getRoom(roomId) {
      const room = findRoom(roomId);
      return structuredClone({
        ...room,
        agentCount: room.members.filter((m) => m.service).length,
      });
    },

    async listMentionAllHandoffs(roomId) {
      findRoom(roomId);
      return { handoffs: [] };
    },

    async listMessages(roomId, page = {}) {
      findRoom(roomId);
      const all = messages[roomId] ?? [];
      const end = page.before ? all.findIndex((m) => m.id === page.before) : all.length;
      const stop = end < 0 ? all.length : end;
      const start = Math.max(0, stop - (page.limit ?? 50));
      return { messages: structuredClone(all.slice(start, stop)), hasMore: start > 0 };
    },

    async sendMessage({ roomId, text, aiTargets }) {
      findRoom(roomId);
      const message: Message = {
        kind: 'text',
        id: `local_${nextId++}`,
        senderId: mockCurrentUser.id,
        text,
        ...(aiTargets === 'all' ? { mentionAll: true } : {}),
        sentAt: new Date().toISOString(),
      };
      deliver(roomId, message);
      return structuredClone(message);
    },

    async createRoom(name) {
      const room: Room = { id: `r_new${nextId++}`, name, members: [me] };
      rooms.unshift(room);
      return structuredClone(room);
    },

    async joinRoom(inviteCode) {
      const existing = rooms.find((r) => codeOf(r.id) === inviteCode);
      if (existing) return structuredClone(existing);
      if (inviteCode !== MOCK_JOINABLE_CODE) throw new InviteCodeNotFoundError();
      const joined = rooms.find((r) => r.id === joinable.id);
      if (joined) return structuredClone(joined);
      const room: Room = { ...joinable, members: [...joinable.members, me] };
      rooms.unshift(room);
      return structuredClone(room);
    },

    async getInviteCode(roomId) {
      return codeOf(findRoom(roomId).id);
    },

    async createRequest(roomId, input) {
      findRoom(roomId);
      const id = `q_${nextId++}`;
      const at = (h: number) => `${input.date_from}T${h}:00:00+09:00`;
      const request: RequestView = {
        id,
        room_id: roomId,
        requester_id: mockCurrentUser.id,
        title: input.title,
        date_from: input.date_from,
        date_to: input.date_to,
        duration_minutes: input.duration_minutes,
        ...(input.window ? { window: input.window } : {}),
        time_zone: input.time_zone,
        status: 'voting',
        candidates: [18, 20].map((h, i) => ({
          id: `${id}_c${i}`,
          start: at(h),
          end: at(h + 2),
          statuses: [{ user_id: mockCurrentUser.id, status: 'free' as const }],
          voters: [],
          votes: [],
        })),
        can_confirm: true,
        can_cancel: true,
        can_rerequest_approval: false,
        created_at: new Date().toISOString(),
      };
      requests.set(id, request);
      deliver(roomId, {
        kind: 'request-card',
        id: `m_${nextId++}`,
        requestId: id,
        card: 'vote',
        text: `후보 시간 투표: ${input.title}`,
        sentAt: new Date().toISOString(),
      });
      return structuredClone(request);
    },

    async getRequest(id) {
      return structuredClone(findRequest(id));
    },

    async vote(id, candidateId) {
      const r = findRequest(id);
      clearMine(r);
      const c = r.candidates.find((x) => x.id === candidateId);
      c?.voters.push(mockCurrentUser.id);
      c?.votes.push({ user_id: mockCurrentUser.id, by: 'member' });
      r.my_vote = candidateId;
      r.my_vote_by = 'member';
      changed(r);
      return structuredClone(r);
    },

    async clearVote(id) {
      const r = findRequest(id);
      clearMine(r);
      changed(r);
      return structuredClone(r);
    },

    async listVoteNotices() {
      return [];
    },

    async confirmRequest(id, candidateId) {
      const r = findRequest(id);
      r.status = 'confirmed';
      r.confirmed_candidate_id = candidateId;
      r.can_confirm = false;
      r.can_cancel = false;
      const approval: ApprovalView = {
        id: `ap_${nextId++}`,
        room_id: r.room_id,
        kind: 'calendar.add',
        summary: `${r.title} 캘린더에 추가`,
        request_id: id,
        status: 'pending',
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      };
      approvals.set(approval.id, approval);
      deliver(r.room_id, {
        kind: 'request-card',
        id: `m_${nextId++}`,
        requestId: id,
        card: 'confirmation',
        text: `약속 확정: ${r.title}`,
        sentAt: new Date().toISOString(),
      });
      changed(r);
      return structuredClone(r);
    },

    async listApprovals() {
      return [...approvals.values()].map((a) => structuredClone(a));
    },

    async listHeld() {
      return [];
    },

    async cancelRequest(id) {
      const r = findRequest(id);
      r.status = 'cancelled';
      r.can_confirm = false;
      r.can_cancel = false;
      changed(r);
      return structuredClone(r);
    },

    async rerequestApproval(id) {
      const r = findRequest(id);
      const approval: ApprovalView = {
        id: `ap_${nextId++}`,
        room_id: r.room_id,
        kind: 'calendar.add',
        summary: `${r.title} 캘린더에 추가`,
        request_id: id,
        status: 'pending',
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      };
      approvals.set(approval.id, approval);
      r.can_rerequest_approval = false;
      changed(r);
      return structuredClone(approval);
    },

    async decideApproval(id, approve) {
      const a = approvals.get(id);
      if (a?.status !== 'pending' || !a) throw new Error('not pending');
      a.status = approve ? 'approved' : 'rejected';
      return structuredClone(a);
    },

    async downloadIcs(id) {
      const r = findRequest(id);
      const ok = [...approvals.values()].some(
        (a) => a.request_id === id && (a.status === 'approved' || a.status === 'consumed'),
      );
      if (!ok) throw new Error('not approved');
      return new Blob([`BEGIN:VCALENDAR\r\nSUMMARY:${r.title}\r\nEND:VCALENDAR\r\n`], {
        type: 'text/calendar',
      });
    },

    subscribeToRequests(roomId, onChange) {
      const set = requestListeners.get(roomId) ?? new Set();
      set.add(onChange);
      requestListeners.set(roomId, set);
      return () => {
        set.delete(onChange);
      };
    },

    async leaveRoom(roomId) {
      findRoom(roomId);
      rooms.splice(
        rooms.findIndex((r) => r.id === roomId),
        1,
      );
    },

    deliver,

    subscribeToRoom(roomId, onMessage) {
      const set = listeners.get(roomId) ?? new Set();
      set.add(onMessage);
      listeners.set(roomId, set);
      return () => {
        set.delete(onMessage);
      };
    },

    subscribeToAll(onMessage) {
      allListeners.add(onMessage);
      return () => {
        allListeners.delete(onMessage);
      };
    },

    connection: {
      getState: () => connection,
      subscribe: () => () => {},
      reconnect: () => {},
    },
  };
}
