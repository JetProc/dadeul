-- Spec 022 FR-009: one AI assistant connection per account, with provider, transport,
-- optional verified external account id and last use. Safe to apply twice (US5.3).

DO $$ BEGIN
  CREATE TYPE "AgentTransport" AS ENUM ('mcp_oauth');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "agent_grants"
  ADD COLUMN IF NOT EXISTS "provider" TEXT,
  ADD COLUMN IF NOT EXISTS "transport" "AgentTransport" NOT NULL DEFAULT 'mcp_oauth',
  ADD COLUMN IF NOT EXISTS "external_account_id" TEXT,
  ADD COLUMN IF NOT EXISTS "last_used_at" TIMESTAMP(3);

-- US5.1: the provider from the client's metadata (CIMD URL, name, redirect URIs) by the default
-- allow list, and `claude` when it cannot be told. The default allow list has only `claude`.
UPDATE "agent_grants" SET "provider" = 'claude' WHERE "provider" IS NULL;
ALTER TABLE "agent_grants" ALTER COLUMN "provider" SET NOT NULL;

-- US5.3: no connection carries an external account id after the migration.
UPDATE "agent_grants" SET "external_account_id" = NULL WHERE "external_account_id" IS NOT NULL;

-- US5.2: keep only each account's newest connection; codes and tokens go with the rest (cascade).
-- Only the count is logged (FR-009).
DO $$
DECLARE removed integer;
BEGIN
  DELETE FROM "agent_grants" g
  WHERE EXISTS (
    SELECT 1 FROM "agent_grants" n
    WHERE n."user_id" = g."user_id"
      AND (n."created_at" > g."created_at" OR (n."created_at" = g."created_at" AND n."id" > g."id"))
  );
  GET DIAGNOSTICS removed = ROW_COUNT;
  RAISE NOTICE 'agent_grants duplicates removed: %', removed;
END $$;

DROP INDEX IF EXISTS "agent_grants_user_id_idx";
CREATE UNIQUE INDEX IF NOT EXISTS "agent_grants_user_id_key" ON "agent_grants"("user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "agent_grants_provider_external_account_id_key"
  ON "agent_grants"("provider", "external_account_id");

-- Spec 022 US4.5: provider of an agent's MCP post, for "A의 AI(Claude)".
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "agent_provider" TEXT;
