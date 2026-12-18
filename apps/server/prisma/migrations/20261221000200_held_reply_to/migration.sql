-- Spec 012/021: preserve the answered question on a held AI reply for approval re-judging.
ALTER TABLE "held_messages" ADD COLUMN "reply_to_id" TEXT;
