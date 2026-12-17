ALTER TABLE "email_challenges" ADD COLUMN "browser_hash" TEXT;

CREATE TABLE "social_auth_flows" (
    "state_hash" TEXT NOT NULL,
    "browser_hash" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "next_path" TEXT NOT NULL,
    "challenge" TEXT,
    "session_id" TEXT,
    "user_id" TEXT,
    "proof_hash" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "social_auth_flows_pkey" PRIMARY KEY ("state_hash")
);
CREATE INDEX "social_auth_flows_expires_at_idx" ON "social_auth_flows"("expires_at");

CREATE TABLE "account_migration_proofs" (
    "proof_hash" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "account_migration_proofs_pkey" PRIMARY KEY ("proof_hash")
);
CREATE INDEX "account_migration_proofs_expires_at_idx" ON "account_migration_proofs"("expires_at");
ALTER TABLE "account_migration_proofs" ADD CONSTRAINT "account_migration_proofs_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
