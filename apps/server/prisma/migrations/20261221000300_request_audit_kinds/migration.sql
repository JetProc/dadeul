-- Spec 018 FR-001: audit the agent request.list and request.respond paths.
ALTER TYPE "AgentAuditKind" ADD VALUE 'request_list';
ALTER TYPE "AgentAuditKind" ADD VALUE 'request_respond';
