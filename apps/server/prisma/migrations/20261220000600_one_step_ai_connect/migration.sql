-- Spec 023: one-time connection codes (pairing), connections without an OAuth client, whether the
-- provider was verified, and connection-level audit entries. Safe to apply twice.

ALTER TYPE "AgentTransport" ADD VALUE IF NOT EXISTS 'pairing_code';

-- FR-016: OAuth connections were told apart by the client (022 FR-002), so they are verified.
ALTER TABLE "agent_grants"
  ADD COLUMN IF NOT EXISTS "provider_verified" BOOLEAN NOT NULL DEFAULT true,
  ALTER COLUMN "client_id" DROP NOT NULL;

-- FR-010: only the code's hash is stored.
CREATE TABLE IF NOT EXISTS "pairing_codes" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "consumed_at" TIMESTAMP(3),
    CONSTRAINT "pairing_codes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pairing_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id")
      ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "pairing_codes_code_hash_key" ON "pairing_codes"("code_hash");
CREATE INDEX IF NOT EXISTS "pairing_codes_user_id_idx" ON "pairing_codes"("user_id");
CREATE INDEX IF NOT EXISTS "pairing_codes_expires_at_idx" ON "pairing_codes"("expires_at");

-- FR-018: reason codes and provider only, never codes or tokens.
CREATE TABLE IF NOT EXISTS "agent_connection_events" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "provider" TEXT,
    "transport" TEXT,
    "reason" TEXT,
    "client_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "agent_connection_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agent_connection_events_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id")
      ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "agent_connection_events_owner_id_created_at_idx"
  ON "agent_connection_events"("owner_id", "created_at");
CREATE INDEX IF NOT EXISTS "agent_connection_events_created_at_idx"
  ON "agent_connection_events"("created_at");
