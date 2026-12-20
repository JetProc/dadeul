-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "memory_items" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "public_field" TEXT NOT NULL,
    "field_level" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "source_ref" JSONB,
    "visibility" TEXT NOT NULL DEFAULT 'owner_only',
    "owner_edited" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "memory_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memory_candidates" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "room_id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "source_message_id" TEXT NOT NULL,
    "source_message_version" INTEGER NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "memory_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memory_candidate_suppressions" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "room_id" TEXT NOT NULL,
    "source_message_id" TEXT NOT NULL,
    "source_message_version" INTEGER NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "memory_candidate_suppressions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memory_audit_entries" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "room_id" TEXT,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "memory_audit_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "memory_items_owner_id_category_updated_at_idx" ON "memory_items"("owner_id", "category", "updated_at");

-- CreateIndex
CREATE INDEX "memory_candidates_source_message_id_idx" ON "memory_candidates"("source_message_id");

-- CreateIndex
CREATE INDEX "memory_candidates_owner_id_expires_at_idx" ON "memory_candidates"("owner_id", "expires_at");

-- CreateIndex
CREATE INDEX "memory_candidates_expires_at_idx" ON "memory_candidates"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "memory_candidates_owner_id_source_message_id_source_message_key" ON "memory_candidates"("owner_id", "source_message_id", "source_message_version");

-- CreateIndex
CREATE INDEX "memory_candidate_suppressions_expires_at_idx" ON "memory_candidate_suppressions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "memory_candidate_suppressions_owner_id_source_message_id_so_key" ON "memory_candidate_suppressions"("owner_id", "source_message_id", "source_message_version");

-- CreateIndex
CREATE INDEX "memory_audit_entries_owner_id_created_at_idx" ON "memory_audit_entries"("owner_id", "created_at");

-- CreateIndex
CREATE INDEX "memory_audit_entries_created_at_idx" ON "memory_audit_entries"("created_at");

-- AddForeignKey
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memory_candidates" ADD CONSTRAINT "memory_candidates_room_id_owner_id_fkey" FOREIGN KEY ("room_id", "owner_id") REFERENCES "room_members"("room_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memory_candidates" ADD CONSTRAINT "memory_candidates_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memory_candidates" ADD CONSTRAINT "memory_candidates_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memory_candidates" ADD CONSTRAINT "memory_candidates_source_message_id_fkey" FOREIGN KEY ("source_message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memory_candidate_suppressions" ADD CONSTRAINT "memory_candidate_suppressions_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memory_candidate_suppressions" ADD CONSTRAINT "memory_candidate_suppressions_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memory_candidate_suppressions" ADD CONSTRAINT "memory_candidate_suppressions_source_message_id_fkey" FOREIGN KEY ("source_message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memory_audit_entries" ADD CONSTRAINT "memory_audit_entries_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
