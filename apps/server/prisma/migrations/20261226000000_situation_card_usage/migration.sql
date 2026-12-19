CREATE TABLE "situation_card_attempts" (
    "user_id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    CONSTRAINT "situation_card_attempts_pkey" PRIMARY KEY ("user_id", "request_id")
);

CREATE INDEX "situation_card_attempts_day_user_id_idx"
    ON "situation_card_attempts"("day", "user_id");

ALTER TABLE "situation_card_attempts"
    ADD CONSTRAINT "situation_card_attempts_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
