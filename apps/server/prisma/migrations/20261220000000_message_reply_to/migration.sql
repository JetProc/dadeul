-- Spec 021: mention replies by agents, kept apart from exception-4 posts for the cap.
ALTER TABLE "messages" ADD COLUMN "reply_to_id" TEXT;
