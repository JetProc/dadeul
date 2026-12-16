-- Spec 013 FR-003a: keep DCR clients that were ever connected for 90 days after last use.
-- Existing clients with a connection count as used now. Safe to apply twice.

ALTER TABLE "oauth_clients" ADD COLUMN IF NOT EXISTS "last_used_at" TIMESTAMP(3);

UPDATE "oauth_clients" c SET "last_used_at" = CURRENT_TIMESTAMP
WHERE c."last_used_at" IS NULL
  AND EXISTS (SELECT 1 FROM "agent_grants" g WHERE g."client_id" = c."id");
