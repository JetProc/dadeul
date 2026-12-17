ALTER TABLE "oauth_clients" ADD COLUMN "signing_algorithm" TEXT, ADD COLUMN "poppy_metadata" BOOLEAN;
ALTER TABLE "agent_grants" ADD COLUMN "poppy" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "poppy_resources" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "oauth_tokens" ADD COLUMN "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "pending_oauth_codes" (
    "code_hash" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "replace_id" TEXT,
    "scopes" TEXT[],
    "strict_scope" BOOLEAN NOT NULL,
    "poppy_required" BOOLEAN NOT NULL,
    "resources" TEXT[],
    "code_challenge" TEXT NOT NULL,
    "redirect_uri" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pending_oauth_codes_pkey" PRIMARY KEY ("code_hash")
);

CREATE INDEX "pending_oauth_codes_client_id_idx" ON "pending_oauth_codes"("client_id");
CREATE INDEX "pending_oauth_codes_expires_at_idx" ON "pending_oauth_codes"("expires_at");

ALTER TABLE "pending_oauth_codes" ADD CONSTRAINT "pending_oauth_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pending_oauth_codes" ADD CONSTRAINT "pending_oauth_codes_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "oauth_clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;
