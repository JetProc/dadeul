-- Spec 035: link prompt connection, read-only summary keys and reply confirmations.
ALTER TYPE "AgentTransport" ADD VALUE IF NOT EXISTS 'connection_link';

ALTER TABLE "agent_grants" ADD COLUMN IF NOT EXISTS "room_id" TEXT;
ALTER TABLE "agent_grants" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "agent_connection_events" ADD COLUMN IF NOT EXISTS "request_id" TEXT;
ALTER TABLE "agent_connection_events" ADD COLUMN IF NOT EXISTS "room_id" TEXT;
ALTER TABLE "agent_connection_events" ADD COLUMN IF NOT EXISTS "message_id" TEXT;

CREATE TABLE IF NOT EXISTS "connection_links" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "room_id" TEXT NOT NULL,
    "secret_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'issued',
    "approval_version" INTEGER NOT NULL DEFAULT 1,
    "tier" TEXT,
    "link_code_nonce" TEXT NOT NULL,
    "request_code_nonce" TEXT,
    "code_attempts" INTEGER NOT NULL DEFAULT 0,
    "claim_key_hash" TEXT,
    "provider" TEXT,
    "provider_verified" BOOLEAN NOT NULL DEFAULT false,
    "existing_grant_id" TEXT,
    "existing_grant_version" INTEGER,
    "grant_id" TEXT,
    "approved_at" TIMESTAMP(3),
    "claimed_at" TIMESTAMP(3),
    "include" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "read_only_approved_at" TIMESTAMP(3),
    "read_only_expires_at" TIMESTAMP(3),
    "view_pass_hash" TEXT,
    "reply_ref_hash" TEXT,
    "reply_expires_at" TIMESTAMP(3),
    "reply_consumed_at" TIMESTAMP(3),
    "locked_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "connection_links_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "connection_links_secret_hash_key" ON "connection_links"("secret_hash");
CREATE UNIQUE INDEX IF NOT EXISTS "connection_links_claim_key_hash_key" ON "connection_links"("claim_key_hash");
CREATE UNIQUE INDEX IF NOT EXISTS "connection_links_view_pass_hash_key" ON "connection_links"("view_pass_hash");
CREATE UNIQUE INDEX IF NOT EXISTS "connection_links_reply_ref_hash_key" ON "connection_links"("reply_ref_hash");
CREATE INDEX IF NOT EXISTS "connection_links_user_id_status_idx" ON "connection_links"("user_id", "status");
CREATE INDEX IF NOT EXISTS "connection_links_room_id_idx" ON "connection_links"("room_id");
CREATE INDEX IF NOT EXISTS "connection_links_expires_at_idx" ON "connection_links"("expires_at");
ALTER TABLE "connection_links" ADD CONSTRAINT "connection_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "reply_prepares" (
    "id" TEXT NOT NULL,
    "link_id" TEXT NOT NULL,
    "reply_ref_hash" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "room_id" TEXT NOT NULL,
    "approval_version" INTEGER NOT NULL,
    "display_hash" TEXT NOT NULL,
    "nonce_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "invalidated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "reply_prepares_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "reply_prepares_nonce_hash_key" ON "reply_prepares"("nonce_hash");
CREATE INDEX IF NOT EXISTS "reply_prepares_link_id_idx" ON "reply_prepares"("link_id");
CREATE INDEX IF NOT EXISTS "reply_prepares_reply_ref_hash_idx" ON "reply_prepares"("reply_ref_hash");
CREATE INDEX IF NOT EXISTS "reply_prepares_expires_at_idx" ON "reply_prepares"("expires_at");

CREATE TABLE IF NOT EXISTS "reply_consumptions" (
    "reply_ref_hash" TEXT NOT NULL,
    "draft_hash" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "consumed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "reply_consumptions_pkey" PRIMARY KEY ("reply_ref_hash")
);
CREATE INDEX IF NOT EXISTS "reply_consumptions_consumed_at_idx" ON "reply_consumptions"("consumed_at");
