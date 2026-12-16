-- AlterTable
ALTER TABLE "rooms" ADD COLUMN     "forbidden_by_id" TEXT,
ADD COLUMN     "full_room_forbidden" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "owner_id" TEXT;

-- CreateTable
CREATE TABLE "room_privacy_settings" (
    "room_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "levels" JSONB NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'schedule_signals',
    "full_room_consent_at" TIMESTAMP(3),

    CONSTRAINT "room_privacy_settings_pkey" PRIMARY KEY ("room_id","user_id")
);

-- AddForeignKey
ALTER TABLE "room_privacy_settings" ADD CONSTRAINT "room_privacy_settings_room_id_user_id_fkey" FOREIGN KEY ("room_id", "user_id") REFERENCES "room_members"("room_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;
