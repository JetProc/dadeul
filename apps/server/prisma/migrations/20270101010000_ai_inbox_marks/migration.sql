-- CreateTable
CREATE TABLE "ai_inbox_marks" (
    "owner_id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "handed_off_at" TIMESTAMP(3),
    "dismissed_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_inbox_marks_pkey" PRIMARY KEY ("owner_id","message_id")
);

-- CreateIndex
CREATE INDEX "ai_inbox_marks_message_id_idx" ON "ai_inbox_marks"("message_id");

-- CreateIndex
CREATE INDEX "ai_inbox_marks_expires_at_idx" ON "ai_inbox_marks"("expires_at");

-- AddForeignKey
ALTER TABLE "ai_inbox_marks" ADD CONSTRAINT "ai_inbox_marks_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_inbox_marks" ADD CONSTRAINT "ai_inbox_marks_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
