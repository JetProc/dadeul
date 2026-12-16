-- Spec 024: AI proxy votes.
ALTER TYPE "AgentAuditKind" ADD VALUE 'vote';

CREATE TYPE "VoteSource" AS ENUM ('member', 'agent');

ALTER TABLE "request_votes"
  ADD COLUMN "voted_by" "VoteSource" NOT NULL DEFAULT 'member',
  ADD COLUMN "agent_provider" TEXT;

CREATE TABLE "request_vote_opt_outs" (
    "request_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "request_vote_opt_outs_pkey" PRIMARY KEY ("request_id","user_id")
);

CREATE TABLE "agent_vote_notices" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "candidate_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "agent_vote_notices_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "agent_vote_notices_owner_id_created_at_idx" ON "agent_vote_notices"("owner_id", "created_at");

ALTER TABLE "request_vote_opt_outs" ADD CONSTRAINT "request_vote_opt_outs_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "scheduling_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_vote_notices" ADD CONSTRAINT "agent_vote_notices_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "scheduling_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "request_vote_opt_outs" ADD CONSTRAINT "request_vote_opt_outs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_vote_notices" ADD CONSTRAINT "agent_vote_notices_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
