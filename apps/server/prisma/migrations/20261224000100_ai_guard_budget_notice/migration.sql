-- AI response guard (spec 039): one fixed refusal notice per source question and a shared
-- cost/check budget window across restarts and replicas. No user content is stored here.
ALTER TABLE "messages" ADD COLUMN "guard_notice_for" TEXT;
CREATE UNIQUE INDEX "messages_guard_notice_for_key" ON "messages"("guard_notice_for");

CREATE TABLE "ai_guard_budgets" (
    "key" TEXT NOT NULL,
    "window_start" TIMESTAMP(3) NOT NULL,
    "spent_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "checks" INTEGER NOT NULL DEFAULT 0,
    "reservations" JSONB NOT NULL DEFAULT '[]',
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ai_guard_budgets_pkey" PRIMARY KEY ("key")
);
