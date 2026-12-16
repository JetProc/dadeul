/**
 * Where tool results handed to an agent are recorded for the owner (constitution VII, spec 013
 * FR-011). Spec 018 (#48) owns the storage, format and 30-day retention; until it is merged this
 * is a placeholder that records nothing. Entries carry references only, never copies of content.
 */
export const AGENT_AUDIT_LOG = Symbol('AGENT_AUDIT_LOG');

export interface AgentToolResultEntry {
  userId: string;
  grantId: string;
  tool: string;
  /** Rooms whose ids the result contained. */
  roomIds: string[];
}

export interface AgentAuditLog {
  recordToolResult(entry: AgentToolResultEntry): Promise<void>;
}

/** TODO(018): replace with the audit log store once spec 018 is merged (tasks T018). */
export class PendingAgentAuditLog implements AgentAuditLog {
  async recordToolResult(_entry: AgentToolResultEntry): Promise<void> {}
}
