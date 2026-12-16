-- Spec 014/018: card.update entries in the owner's audit log.
ALTER TYPE "AgentAuditKind" ADD VALUE 'card_update';
