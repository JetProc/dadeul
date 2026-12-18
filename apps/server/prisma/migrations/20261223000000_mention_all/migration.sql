-- Spec 036: @모두 requests, target snapshots, bundle references and held-message refs.
ALTER TABLE "messages" ADD COLUMN "mention_all" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "messages" ADD COLUMN "bundle_id" TEXT;
CREATE INDEX "messages_room_id_bundle_id_idx" ON "messages"("room_id", "bundle_id");

ALTER TABLE "held_messages" ADD COLUMN "bundle_id" TEXT, ADD COLUMN "agent_provider" TEXT;

CREATE TABLE "mention_all_requests" (
    "id" TEXT NOT NULL,
    "room_id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "requester_id" TEXT NOT NULL,
    "representative_target_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "mention_all_requests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "mention_all_requests_message_id_key" ON "mention_all_requests"("message_id");
CREATE INDEX "mention_all_requests_room_id_created_at_idx" ON "mention_all_requests"("room_id", "created_at");
CREATE INDEX "mention_all_requests_expires_at_idx" ON "mention_all_requests"("expires_at");

CREATE TABLE "mention_all_targets" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "grant_id" TEXT,
    "connection_version" INTEGER,
    "provider" TEXT,
    "can_view" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'handoff',
    "answered_message_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mention_all_targets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "mention_all_targets_request_id_owner_id_key" ON "mention_all_targets"("request_id", "owner_id");
CREATE INDEX "mention_all_targets_request_id_status_idx" ON "mention_all_targets"("request_id", "status");

ALTER TABLE "mention_all_requests" ADD CONSTRAINT "mention_all_requests_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mention_all_requests" ADD CONSTRAINT "mention_all_requests_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mention_all_targets" ADD CONSTRAINT "mention_all_targets_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "mention_all_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mention_all_targets" ADD CONSTRAINT "mention_all_targets_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "messages" ADD COLUMN "client_id" TEXT;
CREATE INDEX "messages_room_id_user_id_client_id_idx" ON "messages"("room_id", "user_id", "client_id");
ALTER TYPE "AgentAuditKind" ADD VALUE 'mention_all_delivery';
