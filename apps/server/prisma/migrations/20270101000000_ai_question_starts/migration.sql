-- CreateTable
CREATE TABLE "ai_question_starts" (
    "room_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "questions_from" TIMESTAMP(3) NOT NULL,
    "turned_off" BOOLEAN NOT NULL,

    CONSTRAINT "ai_question_starts_pkey" PRIMARY KEY ("room_id","user_id")
);

-- CreateIndex
CREATE INDEX "ai_question_starts_user_id_idx" ON "ai_question_starts"("user_id");

-- AddForeignKey
ALTER TABLE "ai_question_starts" ADD CONSTRAINT "ai_question_starts_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_question_starts" ADD CONSTRAINT "ai_question_starts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
