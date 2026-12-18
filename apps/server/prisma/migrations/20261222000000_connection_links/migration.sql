-- Spec 035: one-time connection links and link request audit.
ALTER TABLE "agent_grants" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "agent_connection_events" ADD COLUMN "request_id" TEXT;

CREATE TABLE "connection_links" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "secret_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "claim_key_hash" TEXT,
    "phrase" TEXT,
    "provider" TEXT,
    "provider_verified" BOOLEAN NOT NULL DEFAULT false,
    "client_name" TEXT,
    "existing_grant_id" TEXT,
    "existing_grant_version" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'issued',
    "approved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "connection_links_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "connection_links_secret_hash_key" ON "connection_links"("secret_hash");
CREATE UNIQUE INDEX "connection_links_claim_key_hash_key" ON "connection_links"("claim_key_hash");
CREATE INDEX "connection_links_user_id_status_idx" ON "connection_links"("user_id", "status");
CREATE INDEX "connection_links_expires_at_idx" ON "connection_links"("expires_at");
ALTER TABLE "connection_links" ADD CONSTRAINT "connection_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
