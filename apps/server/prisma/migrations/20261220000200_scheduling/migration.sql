
-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('open', 'voting', 'confirmed', 'cancelled');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('pending', 'approved', 'rejected', 'expired', 'consumed');

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "request_id" TEXT;

-- CreateTable
CREATE TABLE "scheduling_requests" (
    "id" TEXT NOT NULL,
    "room_id" TEXT NOT NULL,
    "requester_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "date_from" TEXT NOT NULL,
    "date_to" TEXT NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "window_start" TEXT,
    "window_end" TEXT,
    "time_zone" TEXT NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'open',
    "confirmed_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMP(3),

    CONSTRAINT "scheduling_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_candidates" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "start" TEXT NOT NULL,
    "end" TEXT NOT NULL,
    "free" TEXT[],
    "tentative" TEXT[],
    "unavailable" TEXT[],
    "unknown" TEXT[],

    CONSTRAINT "request_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_votes" (
    "request_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "candidate_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "request_votes_pkey" PRIMARY KEY ("request_id","user_id")
);

-- CreateTable
CREATE TABLE "request_responses" (
    "request_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "answer" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "request_responses_pkey" PRIMARY KEY ("request_id","user_id")
);

-- CreateTable
CREATE TABLE "approvals" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "room_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "request_id" TEXT,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "decided_at" TIMESTAMP(3),

    CONSTRAINT "approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scheduling_requests_room_id_created_at_idx" ON "scheduling_requests"("room_id", "created_at");

-- CreateIndex
CREATE INDEX "scheduling_requests_closed_at_idx" ON "scheduling_requests"("closed_at");

-- CreateIndex
CREATE UNIQUE INDEX "request_candidates_request_id_rank_key" ON "request_candidates"("request_id", "rank");

-- CreateIndex
CREATE INDEX "approvals_owner_id_status_idx" ON "approvals"("owner_id", "status");

-- AddForeignKey
ALTER TABLE "scheduling_requests" ADD CONSTRAINT "scheduling_requests_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_candidates" ADD CONSTRAINT "request_candidates_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "scheduling_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_votes" ADD CONSTRAINT "request_votes_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "scheduling_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_responses" ADD CONSTRAINT "request_responses_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "scheduling_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

