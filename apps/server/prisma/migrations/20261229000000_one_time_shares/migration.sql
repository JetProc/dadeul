-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "owner_confirmed" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "one_time_shares" (
    "id" TEXT NOT NULL,
    "room_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "source_message_id" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "withheld" TEXT[],
    "card_version" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "one_time_shares_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "one_time_shares_source_message_id_key" ON "one_time_shares"("source_message_id");

-- CreateIndex
CREATE INDEX "one_time_shares_owner_id_room_id_idx" ON "one_time_shares"("owner_id", "room_id");

-- CreateIndex
CREATE INDEX "one_time_shares_expires_at_idx" ON "one_time_shares"("expires_at");

-- AddForeignKey
ALTER TABLE "one_time_shares" ADD CONSTRAINT "one_time_shares_room_id_owner_id_fkey" FOREIGN KEY ("room_id", "owner_id") REFERENCES "room_members"("room_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "one_time_shares" ADD CONSTRAINT "one_time_shares_source_message_id_fkey" FOREIGN KEY ("source_message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

