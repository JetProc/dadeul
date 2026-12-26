import {
  type AgentVoteNoticeView,
  type ApprovalView,
  ChatEvent,
  type ChatMessage,
  EventName,
  MentionAllHandoff,
  MentionAllHandoffEvent,
  MentionAllNotice,
  MentionAllNoticeEvent,
  MentionAllProgress,
  MentionAllProgressEvent,
  OneTimeShareChanged,
  OneTimeShareChangedEvent,
  ReplyProgress,
  type RequestView,
  type RoomDetail,
  RoomMembersChanged,
  RoomMembersChangedEvent,
  type RoomSummary as WireRoomSummary,
} from '@dadeul/room-protocol';
import type { Socket } from 'socket.io-client';
import { notifyAiConnectionChanged } from './ai-events';
import { acquireChatSocket, closeChatSocket } from './chat-socket';
import { ApiError, apiFetch, apiFetchBlob } from './http';
import { fetchHeld } from './review';
import {
  AiConnectionRequiredError,
  errorBody,
  InviteCodeNotFoundError,
  NotConnectedError,
  RoomAccessError,
  type RoomApi,
  SendRefusedError,
  SendUncertainError,
  SessionEndedError,
} from './room-api';
import { ChatError, createRoomServerClient, type RoomServerClient } from './room-server';
import type {
  ConnectionState,
  CurrentUser,
  Member,
  Message,
  PersonTone,
  Room,
  RoomSummary,
} from './types';

/** Shown for members without a display name and for authors who left the room. */
export const UNKNOWN_NAME = '알 수 없음';

/**
 * The color the user picked, or a stable default per user id, so the same person keeps the
 * same color everywhere.
 */
export function toneFor(userId: string, picked?: number): PersonTone {
  if (picked && picked >= 1 && picked <= 8) return picked as PersonTone;
  let hash = 0;
  for (let i = 0; i < userId.length; i++) hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  return ((hash % 8) + 1) as PersonTone;
}

/** Server room list entry → view model. AI counts are not provided, so they stay unset. */
export function toRoomSummary(room: WireRoomSummary): RoomSummary {
  return {
    id: room.id,
    name: room.name,
    memberCount: room.member_count,
    previewMembers: room.preview_members?.map((m) => ({
      id: m.user_id,
      name: m.display_name ?? UNKNOWN_NAME,
      tone: toneFor(m.user_id, m.avatar_color),
      photoId: m.photo_id,
    })),
    lastMessage: room.last_message?.text,
    lastMessageAt: room.last_message?.created_at,
  };
}

/** Server room detail → view model. Drops the invite code; only ids and display names are kept. */
export function toRoom(room: RoomDetail): Room {
  return {
    id: room.id,
    name: room.name,
    ...(room.members.some((m) => m.ai_profile !== undefined)
      ? { agentCount: room.members.filter((m) => m.ai_profile !== undefined).length }
      : {}),
    members: room.members.map(
      (m): Member => ({
        id: m.user_id,
        name: m.display_name ?? UNKNOWN_NAME,
        tone: toneFor(m.user_id, m.avatar_color),
        photoId: m.photo_id,
        ...(m.ai_profile !== undefined ? { profile: m.ai_profile } : {}),
      }),
    ),
  };
}

/**
 * Stored message → view model. Keeps who actually answered (`author_kind`) and shows the text
 * only: the server sends no service, chips or card data, so none are made up.
 */
export function toMessage(message: ChatMessage): Message {
  if (message.request_id && (message.kind === 'vote' || message.kind === 'confirmation')) {
    return {
      kind: 'request-card',
      id: message.id,
      requestId: message.request_id,
      card: message.kind,
      text: message.text,
      sentAt: message.created_at,
    };
  }
  // A scheduling request is announced as a room notice, not as the requester's chat bubble.
  if (message.author_kind === 'system' || message.kind === 'request') {
    return { kind: 'system', id: message.id, text: message.text, sentAt: message.created_at };
  }
  return {
    kind: 'text',
    ...(message.reply_to ? { replyTo: message.reply_to } : {}),
    ...(message.author_kind === 'agent' && message.evidence ? { evidence: message.evidence } : {}),
    id: message.id,
    senderId: message.user_id ?? '탈퇴한 이용자',
    text: message.text,
    sentAt: message.created_at,
    ...(message.author_kind === 'human' ? {} : { answeredBy: message.author_kind }),
    ...(message.author_kind === 'human' && message.mentions.length
      ? { mentions: message.mentions }
      : {}),
    ...(message.mention_all ? { mentionAll: true } : {}),
    ...(message.bundle_id ? { bundleId: message.bundle_id } : {}),
    ...(message.author_kind === 'agent' && message.provider_name
      ? { providerName: message.provider_name }
      : {}),
    ...(message.author_kind === 'proxy' && message.owner_confirmed
      ? { ownerConfirmed: true as const }
      : {}),
  };
}

export interface LiveRoomApi extends RoomApi {
  /** Stop listening, close the connection and ignore anything that arrives later. */
  dispose(): void;
}

export interface LiveRoomApiOptions {
  user: CurrentUser;
  /** Distinguishes sessions of the same account in query keys. Not a secret. */
  serial: number;
  /** Defaults to a fresh chat connection. */
  socket?: Socket;
  /** REST side. Defaults to the room server over HTTP. Sending and live messages use `socket`. */
  rest?: Pick<
    RoomServerClient,
    | 'listRooms'
    | 'getRoom'
    | 'listMessages'
    | 'leaveRoom'
    | 'createRoom'
    | 'joinRoom'
    | 'listMentionAllHandoffs'
  >;
  /** How long to wait for `ready` after connecting. */
  readyTimeoutMs?: number;
  /** A request of this (still current) session got 401. */
  onSessionEnded?: () => void;
}

/**
 * The room server for one signed-in session: REST for reads and leaving, one socket for sending
 * and live messages. Create one per account and session and `dispose()` it on sign-out.
 */
export function createLiveRoomApi(options: LiveRoomApiOptions): LiveRoomApi {
  const shared = options.socket ? null : acquireChatSocket();
  const socket = options.socket ?? (shared as NonNullable<typeof shared>).socket;
  const initialReadyCount = shared?.getReadyCount() ?? 0;
  const client = createRoomServerClient(() => socket);
  const rest = options.rest ?? client;
  const readyTimeoutMs = options.readyTimeoutMs ?? 10_000;
  const unsubscribers = new Set<() => void>();
  const stateListeners = new Set<(state: ConnectionState) => void>();
  let state: ConnectionState =
    shared && initialReadyCount > 0 && socket.connected
      ? { status: 'ready', readyCount: initialReadyCount }
      : { status: 'connecting', readyCount: 0 };
  let disposed = false;
  let readyTimer: ReturnType<typeof setTimeout> | undefined;

  const setState = (next: Partial<ConnectionState>) => {
    if (disposed) return;
    state = { ...state, ...next };
    for (const listener of stateListeners) listener(state);
  };
  const stop = () => {
    clearTimeout(readyTimer);
    setState({ status: 'stopped' });
  };
  const lost = () => (state.readyCount > 0 ? 'reconnecting' : 'connecting');

  // biome-ignore lint/suspicious/noExplicitAny: socket.io listener signature
  const on = (event: string, listener: (...args: any[]) => void) => {
    socket.on(event, listener);
    unsubscribers.add(() => socket.off(event, listener));
  };
  on('connect', () => {
    clearTimeout(readyTimer);
    readyTimer = setTimeout(() => {
      stop();
      socket.disconnect();
    }, readyTimeoutMs);
  });
  on(ChatEvent.Ready, () => {
    clearTimeout(readyTimer);
    const reconnected = state.readyCount > 0;
    setState({ status: 'ready', readyCount: state.readyCount + 1 });
    if (reconnected && !shared) notifyAiConnectionChanged({ reconnect: true });
  });
  if (!shared) {
    on('ai.connection.changed', (payload: unknown) => {
      notifyAiConnectionChanged(payload);
    });
  }
  on('disconnect', (reason: string) => {
    clearTimeout(readyTimer);
    if (state.status === 'stopped') return;
    // The server closed it (sign-out elsewhere, expiry): socket.io does not reconnect on its own.
    if (reason === 'io server disconnect' || !socket.active) stop();
    else setState({ status: lost() });
  });
  on('connect_error', () => {
    // A refused handshake ("unauthorized") is not retried by socket.io.
    if (!socket.active) stop();
  });

  /** REST errors → app errors. A 401 of this session ends it; a late one after dispose does not. */
  async function call<T>(run: () => Promise<T>, roomId?: string): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 401) {
          if (!disposed) options.onSessionEnded?.();
          throw new SessionEndedError();
        }
        if (error.status === 403 && errorBody(error).error === 'ai_connection_required') {
          notifyAiConnectionChanged();
          throw new AiConnectionRequiredError();
        }
        if (roomId !== undefined && (error.status === 403 || error.status === 404)) {
          throw new RoomAccessError(roomId);
        }
      }
      throw error;
    }
  }

  socket.connect();
  if (shared && state.status === 'connecting' && socket.connected) {
    readyTimer = setTimeout(() => {
      stop();
      socket.disconnect();
    }, readyTimeoutMs);
  }

  return {
    async retryMention({ roomId, requestId, ownerId }) {
      if (disposed || !socket.connected) return false;
      try {
        const ack = await socket
          .timeout(10000)
          .emitWithAck('mention.retry', { roomId, requestId, ownerId });
        if (ack?.ok !== true && ack?.error?.code === 'ai_connection_required') {
          notifyAiConnectionChanged();
        }
        return ack?.ok === true;
      } catch {
        return false;
      }
    },
    subscribeProgress(listener) {
      const receive = (data: unknown) => {
        const p = ReplyProgress.safeParse(data);
        if (p.success) listener(p.data);
      };
      socket.on('mention.progress', receive);
      return () => {
        socket.off('mention.progress', receive);
      };
    },
    subscribeMentionAll(listener) {
      const receive = (data: unknown) => {
        const parsed = MentionAllNotice.safeParse(data);
        if (parsed.success) listener(parsed.data);
      };
      socket.on(MentionAllNoticeEvent, receive);
      return () => {
        socket.off(MentionAllNoticeEvent, receive);
      };
    },
    subscribeMentionAllProgress(listener) {
      const receive = (data: unknown) => {
        const parsed = MentionAllProgress.safeParse(data);
        if (parsed.success) listener(parsed.data);
      };
      socket.on(MentionAllProgressEvent, receive);
      return () => {
        socket.off(MentionAllProgressEvent, receive);
      };
    },
    subscribeMentionAllHandoff(listener) {
      const receive = (data: unknown) => {
        const parsed = MentionAllHandoff.safeParse(data);
        if (parsed.success) listener(parsed.data);
      };
      socket.on(MentionAllHandoffEvent, receive);
      return () => {
        socket.off(MentionAllHandoffEvent, receive);
      };
    },
    subscribeOneTimeShares(listener) {
      const receive = (data: unknown) => {
        const parsed = OneTimeShareChanged.safeParse(data);
        if (parsed.success) listener(parsed.data);
      };
      socket.on(OneTimeShareChangedEvent, receive);
      return () => {
        socket.off(OneTimeShareChangedEvent, receive);
      };
    },
    subscribeRoomMembers(listener) {
      const receive = (data: unknown) => {
        const parsed = RoomMembersChanged.safeParse(data);
        if (parsed.success) listener(parsed.data);
      };
      socket.on(RoomMembersChangedEvent, receive);
      return () => {
        socket.off(RoomMembersChangedEvent, receive);
      };
    },
    scope: ['chat', options.user.id, options.serial],

    async getCurrentUser() {
      return { ...options.user };
    },

    listRooms: () => call(async () => (await rest.listRooms()).map(toRoomSummary)),

    getRoom: (roomId) =>
      call(async () => {
        const room = toRoom(await rest.getRoom(roomId));
        // Only the local walkthrough account receives the synthetic suggestion.
        if (import.meta.env.DEV && room.id === 'room1' && options.user.id === 'demo1') {
          room.suggestion = {
            id: 'walk-preview-20',
            question: '토요일 준비물, 알림 드릴까요?',
            task: '돗자리와 필름 카메라 챙기기',
          };
        }
        return room;
      }, roomId),

    listMentionAllHandoffs: (roomId) => call(() => rest.listMentionAllHandoffs(roomId), roomId),

    listMessages: (roomId, page) =>
      call(async () => {
        const result = await rest.listMessages(roomId, page);
        return { messages: result.messages.map(toMessage), hasMore: result.has_more };
      }, roomId),

    createRoom: (name) => call(async () => toRoom(await rest.createRoom(name))),

    joinRoom: (inviteCode) =>
      call(async () => {
        try {
          return toRoom(await rest.joinRoom(inviteCode));
        } catch (error) {
          if (error instanceof ApiError && error.status === 404)
            throw new InviteCodeNotFoundError();
          throw error;
        }
      }),

    getInviteCode: (roomId) => call(async () => (await rest.getRoom(roomId)).invite_code, roomId),

    createRequest: (roomId, input) =>
      call(
        () =>
          apiFetch<RequestView>(`/rooms/${encodeURIComponent(roomId)}/requests`, {
            method: 'POST',
            body: input,
          }),
        roomId,
      ),
    getRequest: (id) => call(() => apiFetch<RequestView>(`/requests/${encodeURIComponent(id)}`)),
    vote: (id, candidateId) =>
      call(() =>
        apiFetch<RequestView>(`/requests/${encodeURIComponent(id)}/votes`, {
          method: 'POST',
          body: { candidate_id: candidateId },
        }),
      ),
    clearVote: (id) =>
      call(() =>
        apiFetch<RequestView>(`/requests/${encodeURIComponent(id)}/votes`, { method: 'DELETE' }),
      ),
    listVoteNotices: () => call(() => apiFetch<AgentVoteNoticeView[]>('/vote-notices')),
    confirmRequest: (id, candidateId) =>
      call(() =>
        apiFetch<RequestView>(`/requests/${encodeURIComponent(id)}/confirm`, {
          method: 'POST',
          body: { candidate_id: candidateId },
        }),
      ),
    cancelRequest: (id) =>
      call(() =>
        apiFetch<RequestView>(`/requests/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
      ),
    rerequestApproval: (id) =>
      call(() =>
        apiFetch<ApprovalView>(`/requests/${encodeURIComponent(id)}/approval`, { method: 'POST' }),
      ),
    listApprovals: () => call(() => apiFetch<ApprovalView[]>('/approvals')),
    listHeld: (roomId) => call(() => fetchHeld(roomId)),
    decideApproval: (id, approve) =>
      call(() =>
        apiFetch<ApprovalView>(
          `/approvals/${encodeURIComponent(id)}/${approve ? 'approve' : 'reject'}`,
          { method: 'POST' },
        ),
      ),
    downloadIcs: (id) => call(() => apiFetchBlob(`/requests/${encodeURIComponent(id)}/ics`)),
    subscribeToRequests(roomId, onChange) {
      const listener = (event: { room_id: string; request_id: string }) => {
        if (!disposed && event.room_id === roomId) onChange(event.request_id);
      };
      socket.on(EventName.RequestUpdated, listener);
      socket.on(EventName.RequestCreated, listener);
      const off = () => {
        socket.off(EventName.RequestUpdated, listener);
        socket.off(EventName.RequestCreated, listener);
      };
      unsubscribers.add(off);
      return () => {
        unsubscribers.delete(off);
        off();
      };
    },

    leaveRoom: (roomId, successorId) =>
      call(
        () => (successorId ? rest.leaveRoom(roomId, successorId) : rest.leaveRoom(roomId)),
        roomId,
      ),

    async sendMessage({ roomId, text, mentions, aiTargets }) {
      // socket.io would queue an emit while offline and send it later; never let it.
      if (disposed || state.status !== 'ready' || !socket.connected) throw new NotConnectedError();
      try {
        return toMessage(
          await client.sendMessage({
            roomId,
            text,
            ...(aiTargets ? { aiTargets } : {}),
            ...(mentions?.length ? { mentions } : {}),
          }),
        );
      } catch (error) {
        if (error instanceof ChatError) {
          if (error.code === 'ai_connection_required') {
            notifyAiConnectionChanged();
            throw new AiConnectionRequiredError();
          }
          if (error.code === 'invalid_input') throw new SendRefusedError('invalid');
          if (error.code === 'internal') throw new SendRefusedError('failed');
          throw new SendRefusedError('access');
        }
        throw new SendUncertainError();
      }
    },

    subscribeToRoom(roomId, onMessage) {
      const off = client.subscribeToRoom(roomId, (message) => {
        if (!disposed) onMessage(toMessage(message));
      });
      unsubscribers.add(off);
      return () => {
        unsubscribers.delete(off);
        off();
      };
    },

    subscribeToAll(onMessage) {
      const listener = (message: ChatMessage) => {
        if (!disposed) onMessage(message.room_id, toMessage(message));
      };
      socket.on(ChatEvent.MessageNew, listener);
      const off = () => socket.off(ChatEvent.MessageNew, listener);
      unsubscribers.add(off);
      return () => {
        unsubscribers.delete(off);
        off();
      };
    },

    connection: {
      getState: () => state,
      subscribe(listener) {
        stateListeners.add(listener);
        return () => stateListeners.delete(listener);
      },
      reconnect() {
        if (disposed || state.status === 'ready') return;
        setState({ status: lost() });
        socket.connect();
      },
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(readyTimer);
      for (const off of unsubscribers) off();
      unsubscribers.clear();
      stateListeners.clear();
      if (shared) shared.release();
      else closeChatSocket(socket);
    },
  };
}
