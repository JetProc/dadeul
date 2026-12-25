-- AlterTable
ALTER TABLE "memory_items" ADD COLUMN     "visibility_room_id" TEXT;

-- AlterTable
ALTER TABLE "room_privacy_settings" ADD COLUMN     "ai_confirmed_items" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateIndex
CREATE INDEX "memory_items_visibility_room_id_idx" ON "memory_items"("visibility_room_id");

-- AddForeignKey
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_visibility_room_id_fkey" FOREIGN KEY ("visibility_room_id") REFERENCES "rooms"("id") ON DELETE SET NULL ON UPDATE CASCADE;

