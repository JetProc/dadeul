ALTER TABLE "oauth_clients" ADD COLUMN "jwks_uri" TEXT;
CREATE TABLE "oauth_assertions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "expires_at" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "oauth_assertions_expires_at_idx" ON "oauth_assertions"("expires_at");
