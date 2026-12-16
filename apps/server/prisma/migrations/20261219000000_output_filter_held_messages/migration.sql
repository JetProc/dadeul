-- CreateEnum
CREATE TYPE "HeldMessageStatus" AS ENUM ('pending', 'approved', 'rejected', 'expired');

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "protection_labels" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "held_messages" (
    "id" TEXT NOT NULL,
    "room_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "author_kind" "MessageAuthorKind" NOT NULL,
    "kind" "MessageKind" NOT NULL DEFAULT 'chat',
    "mentions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "text" TEXT,
    "findings" JSONB,
    "status" "HeldMessageStatus" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "held_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "held_messages_owner_id_room_id_status_idx" ON "held_messages"("owner_id", "room_id", "status");

-- CreateIndex
CREATE INDEX "held_messages_status_expires_at_idx" ON "held_messages"("status", "expires_at");

-- AddForeignKey
ALTER TABLE "held_messages" ADD CONSTRAINT "held_messages_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "held_messages" ADD CONSTRAINT "held_messages_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
