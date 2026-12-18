-- Spec 017 US3.3: preserve the referenced voting request on a held proxy answer.
ALTER TABLE "held_messages" ADD COLUMN "request_id" TEXT;
