CREATE TYPE "PairingTokenState" AS ENUM ('pending', 'superseded');

ALTER TABLE "oauth_tokens" ADD COLUMN "pairing_state" "PairingTokenState";
ALTER TABLE "agent_grants" ADD COLUMN "pairing_refresh_expires_at" TIMESTAMP(3);

-- Existing code connections have no pending pair. Preserve their token hashes,
-- expiry times and revoked refresh tokens, including interrupted rotations.
UPDATE "agent_grants" AS grant_row
SET "pairing_refresh_expires_at" = COALESCE(
    (SELECT MAX("expires_at") FROM "oauth_tokens"
     WHERE "grant_id" = grant_row."id" AND "kind" = 'refresh' AND "revoked_at" IS NULL),
    (SELECT MAX("expires_at") FROM "oauth_tokens" WHERE "grant_id" = grant_row."id"),
    grant_row."created_at"
)
WHERE grant_row."transport" = 'pairing_code';
