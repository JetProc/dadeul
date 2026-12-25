import { ToolName } from '@dadeul/room-protocol';
import { ownerContextEnabled } from '../common/owner-context-flag.js';
import { requestCreateEnabled } from '../common/request-create-flag.js';

/** Smallest permission per tool group (spec 013 D5). */
export const Scope = {
  RoomsRead: 'rooms:read',
  RoomsWrite: 'rooms:write',
  CardsWrite: 'cards:write',
  RequestsWrite: 'requests:write',
  ApprovalsWrite: 'approvals:write',
} as const;
export type Scope = (typeof Scope)[keyof typeof Scope];

export const SUPPORTED_SCOPES: readonly Scope[] = Object.values(Scope);

/** The scope a token needs to call each tool. `whoami` needs only a valid token (spec 022 US3.2). */
export const TOOL_SCOPES: Record<ToolName, Scope | null> = {
  [ToolName.Whoami]: null,
  [ToolName.RoomsList]: Scope.RoomsRead,
  [ToolName.RoomRead]: Scope.RoomsRead,
  [ToolName.RequestList]: Scope.RoomsRead,
  [ToolName.ContextRead]: Scope.RoomsRead,
  [ToolName.RoomPost]: Scope.RoomsWrite,
  [ToolName.CardUpdate]: Scope.CardsWrite,
  [ToolName.RequestRespond]: Scope.RequestsWrite,
  [ToolName.RequestVote]: Scope.RequestsWrite,
  // Also needs `rooms:write`, checked by `runAgentTool`: it leaves messages (spec 054 FR-007).
  [ToolName.RequestCreate]: Scope.RequestsWrite,
  [ToolName.ApprovalAsk]: Scope.ApprovalsWrite,
};

const SCOPE_LABELS: Record<Scope, string> = {
  [Scope.RoomsRead]: '내가 속한 방 목록과 방 내용 읽기',
  [Scope.RoomsWrite]: '방에 메시지 쓰기',
  [Scope.CardsWrite]: '위임 카드 보내기',
  [Scope.RequestsWrite]: '약속 요청에 답하고 대신 투표하기',
  [Scope.ApprovalsWrite]: '외부 행동 승인 요청하기',
};

/** Korean description of each scope for the consent screen. */
export function scopeLabels(): Record<Scope, string> {
  return {
    ...SCOPE_LABELS,
    ...(ownerContextEnabled()
      ? { [Scope.RoomsRead]: '내가 속한 방 목록과 방 내용, 그 방에 공개한 내 사정 읽기' }
      : {}),
    ...(requestCreateEnabled()
      ? { [Scope.RequestsWrite]: '약속과 투표를 만들고, 답하고, 대신 투표하기' }
      : {}),
  };
}

/**
 * Parse a space-separated `scope` parameter. Missing means every supported scope; any unknown
 * value makes the whole request invalid (returns null).
 */
export function parseScopes(raw: string | undefined): Scope[] | null {
  if (raw === undefined || raw.trim() === '') return [...SUPPORTED_SCOPES];
  const requested = [...new Set(raw.trim().split(/\s+/))];
  if (!requested.every((s): s is Scope => (SUPPORTED_SCOPES as string[]).includes(s))) return null;
  return requested;
}

/** Poppy §4.7 requires an explicit OAuth scope string. */
export function parsePoppyScopes(raw: string | undefined): Scope[] | null {
  return raw && /^[^\s]+(?: [^\s]+)*$/.test(raw) ? parseScopes(raw) : null;
}
