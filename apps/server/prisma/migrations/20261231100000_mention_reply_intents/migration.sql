-- CreateEnum
CREATE TYPE "ReplyIntentState" AS ENUM ('prepared', 'processing', 'completed');

-- CreateTable
CREATE TABLE "mention_reply_intents" (
    "id_hash" TEXT NOT NULL,
    "binding_id" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "source_version" INTEGER NOT NULL,
    "input_digest" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "state" "ReplyIntentState" NOT NULL DEFAULT 'prepared',
    "result" JSONB,

    CONSTRAINT "mention_reply_intents_pkey" PRIMARY KEY ("id_hash")
);

-- CreateIndex
CREATE INDEX "mention_reply_intents_binding_id_idx" ON "mention_reply_intents"("binding_id");

-- CreateIndex
CREATE INDEX "mention_reply_intents_source_id_idx" ON "mention_reply_intents"("source_id");

-- CreateIndex
CREATE INDEX "mention_reply_intents_expires_at_idx" ON "mention_reply_intents"("expires_at");

-- AddForeignKey
ALTER TABLE "mention_reply_intents" ADD CONSTRAINT "mention_reply_intents_binding_id_fkey" FOREIGN KEY ("binding_id") REFERENCES "agent_room_bindings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mention_reply_intents" ADD CONSTRAINT "mention_reply_intents_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
