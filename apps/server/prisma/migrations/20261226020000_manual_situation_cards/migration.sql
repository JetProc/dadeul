ALTER TABLE "delegation_cards"
  ALTER COLUMN "valid_until" DROP NOT NULL,
  ADD COLUMN "manual_public_part" JSONB,
  ADD COLUMN "manual_private_part" JSONB,
  ADD COLUMN "manual_owner_id" TEXT,
  ADD COLUMN "manual_version" TEXT;

ALTER TABLE "delegation_cards"
  ADD CONSTRAINT "delegation_cards_manual_owner_id_fkey"
  FOREIGN KEY ("manual_owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "delegation_cards_manual_owner_id_idx" ON "delegation_cards"("manual_owner_id");
