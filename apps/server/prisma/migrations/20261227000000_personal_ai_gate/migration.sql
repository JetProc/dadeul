-- Spec 046: personal AI gate, explicit room bindings and invite intents.
ALTER TABLE "connection_links" ALTER COLUMN "room_id" DROP NOT NULL;
-- A link whose room no longer exists cannot gain a valid reference; drop the orphan tombstone.
DELETE FROM "connection_links" c
WHERE c."room_id" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "rooms" r WHERE r."id" = c."room_id");
ALTER TABLE "connection_links"
  ADD CONSTRAINT "connection_links_room_id_fkey"
  FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "agent_room_bindings" (
  "id" TEXT NOT NULL,
  "grant_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "room_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMP(3),
  CONSTRAINT "agent_room_bindings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "agent_room_bindings_grant_id_room_id_key" ON "agent_room_bindings"("grant_id", "room_id");
CREATE INDEX "agent_room_bindings_user_id_room_id_idx" ON "agent_room_bindings"("user_id", "room_id");
CREATE INDEX "agent_room_bindings_room_id_idx" ON "agent_room_bindings"("room_id");
ALTER TABLE "agent_room_bindings"
  ADD CONSTRAINT "agent_room_bindings_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "agent_grants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "agent_room_bindings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "agent_room_bindings_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "invite_intents" (
  "id" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "invite_code_hash" TEXT NOT NULL,
  "user_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "consumed_at" TIMESTAMP(3),
  CONSTRAINT "invite_intents_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "invite_intents_token_hash_key" ON "invite_intents"("token_hash");
CREATE INDEX "invite_intents_user_id_expires_at_idx" ON "invite_intents"("user_id", "expires_at");
CREATE INDEX "invite_intents_expires_at_idx" ON "invite_intents"("expires_at");
ALTER TABLE "invite_intents"
  ADD CONSTRAINT "invite_intents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Only legacy room-bound grants carry an explicit room consent. Migrate exactly that one room,
-- then clear the legacy pointer in the same transaction. Null-room grants start with zero bindings.
INSERT INTO "agent_room_bindings" ("id", "grant_id", "user_id", "room_id", "created_at")
SELECT 'arb_' || g."id", g."id", g."user_id", g."room_id", CURRENT_TIMESTAMP
FROM "agent_grants" g
JOIN "rooms" r ON r."id" = g."room_id"
WHERE g."room_id" IS NOT NULL
ON CONFLICT ("grant_id", "room_id") DO NOTHING;

UPDATE "agent_grants" SET "room_id" = NULL WHERE "room_id" IS NOT NULL;
